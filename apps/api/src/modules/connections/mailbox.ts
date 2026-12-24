import { Injectable, Logger } from '@nestjs/common';
import { htmlToText } from '@orvyn/money';
import { ImapFlow, type MessageStructureObject } from 'imapflow';

export interface MailboxConfig {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface MailItem {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  at: string | null;
  url: string | null;
}

/**
 * A bank or payment app's alert mail, read in full for Money (spec 0027 §A, ADR-0021). Held in memory only while it is
 * parsed: never stored, logged or sent to the AI.
 */
export interface BankMail {
  /** the provider's message id (Gmail id, IMAP Message-ID or UID) */
  id: string;
  from: string;
  subject: string;
  /** the decoded text part, or the HTML part reduced to text; at most 16 KB */
  text: string;
  /** when it arrived (ISO) */
  at: string;
  /** the Authentication-Results header(s), '' when there are none */
  authResults: string;
}

export interface BankMailQuery {
  /** look back this many days */
  days: number;
  /** sender domains or exact addresses (mailQueryDomains()) */
  from: string[];
  /** or a subject with one of these words */
  subject?: string[];
  /** message ids already read: not downloaded again */
  skip?: (id: string) => boolean;
  max?: number;
}

/** Bank mail bodies are capped: the alert is always near the top. */
export const BANK_MAIL_MAX = 16 * 1024;

/** Ready-made settings for common providers (IMAP over TLS, port 993); `custom` takes a host. */
export const MAIL_PROVIDERS: Record<
  string,
  { name: string; hosts: string[]; webmail: string | null; help: string }
> = {
  zoho: {
    name: 'Zoho Mail',
    // India accounts live on .in; others on .com — both are tried, in this order
    hosts: ['imap.zoho.in', 'imap.zoho.com'],
    webmail: 'https://mail.zoho.in',
    help: 'Zoho Mail → Settings → Mail Accounts → IMAP Access: on. Then accounts.zoho.in → Security → App Passwords → generate one for ORVYN.',
  },
  outlook: {
    name: 'Outlook / Hotmail',
    hosts: ['outlook.office365.com'],
    webmail: 'https://outlook.live.com/mail',
    help: 'Microsoft account → Security → Advanced security options → App passwords (needs two-step verification).',
  },
  yahoo: {
    name: 'Yahoo Mail',
    hosts: ['imap.mail.yahoo.com'],
    webmail: 'https://mail.yahoo.com',
    help: 'Yahoo → Account security → Generate app password.',
  },
  icloud: {
    name: 'iCloud Mail',
    hosts: ['imap.mail.me.com'],
    webmail: 'https://www.icloud.com/mail',
    help: 'appleid.apple.com → Sign-In and Security → App-Specific Passwords.',
  },
  custom: {
    name: 'Other (IMAP)',
    hosts: [],
    webmail: null,
    help: 'Your provider’s IMAP host (port 993, TLS) and an app password.',
  },
};

/** Reads a mailbox; replaced in tests. */
export abstract class Mailbox {
  /** Checks the login; resolves with the host that worked. */
  abstract verify(user: string, password: string, hosts: string[]): Promise<string>;
  /** Unread mail in the inbox from the last 7 days, newest first. Read-only: nothing is marked or moved. */
  abstract unread(cfg: MailboxConfig, max: number): Promise<{ unread: number; items: MailItem[] }>;
  /** Alert mails from the given senders, read or unread, decoded (Money, spec 0027 §A). Read-only. */
  async bankMail(_cfg: MailboxConfig, _q: BankMailQuery): Promise<BankMail[]> {
    return [];
  }
}

@Injectable()
export class ImapMailbox extends Mailbox {
  private readonly log = new Logger('mailbox');

  private client(cfg: MailboxConfig) {
    return new ImapFlow({
      host: cfg.host,
      port: cfg.port,
      secure: true,
      auth: { user: cfg.user, pass: cfg.password },
      logger: false,
      socketTimeout: 20_000,
      greetingTimeout: 10_000,
    });
  }

  async verify(user: string, password: string, hosts: string[]): Promise<string> {
    let last: unknown = null;
    for (const host of hosts) {
      const c = this.client({ host, port: 993, user, password });
      try {
        await c.connect();
        await c.logout();
        return host;
      } catch (e) {
        last = e;
        c.close();
      }
    }
    throw last ?? new Error('no host');
  }

  async unread(cfg: MailboxConfig, max: number) {
    const c = this.client(cfg);
    await c.connect();
    const lock = await c.getMailboxLock('INBOX', { readOnly: true });
    try {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const uids = ((await c.search({ seen: false, since }, { uid: true })) || []) as number[];
      const pick = uids.slice(-max).reverse();
      const items: MailItem[] = [];
      if (pick.length) {
        for await (const m of c.fetch(
          pick.join(','),
          // the first few KB of the message, for a preview (nothing is marked as read: the box is opened read-only)
          { uid: true, envelope: true, internalDate: true, source: { start: 0, maxLength: 6000 } },
          { uid: true },
        )) {
          const f = m.envelope?.from?.[0];
          items.push({
            id: String(m.uid),
            from: f ? (f.name ? `${f.name} <${f.address ?? ''}>` : (f.address ?? '')) : '',
            subject: m.envelope?.subject || '(no subject)',
            snippet: previewOf(m.source ? m.source.toString('utf8') : ''),
            at: m.internalDate ? new Date(m.internalDate).toISOString() : null,
            url: null,
          });
        }
      }
      items.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
      return { unread: uids.length, items };
    } finally {
      lock.release();
      await c.logout().catch((e: Error) => this.log.warn(e.message));
    }
  }

  override async bankMail(cfg: MailboxConfig, q: BankMailQuery): Promise<BankMail[]> {
    if (!q.from.length && !q.subject?.length) return [];
    const c = this.client(cfg);
    await c.connect();
    const lock = await c.getMailboxLock('INBOX', { readOnly: true });
    try {
      const since = new Date(Date.now() - q.days * 86_400_000);
      const senders = [
        ...q.from.map((f) => ({ from: f })),
        ...(q.subject ?? []).map((s) => ({ subject: s })),
      ];
      const uids = ((await c.search(
        senders.length === 1 ? { since, ...senders[0] } : { since, or: senders },
        { uid: true },
      )) || []) as number[];
      const pick = uids.slice(-(q.max ?? 100));
      if (!pick.length) return [];
      const heads: {
        uid: number;
        id: string;
        from: string;
        subject: string;
        at: string;
        auth: string;
        part: { part: string; html: boolean } | null;
      }[] = [];
      for await (const m of c.fetch(
        pick.join(','),
        {
          uid: true,
          envelope: true,
          internalDate: true,
          bodyStructure: true,
          headers: ['authentication-results'],
        },
        { uid: true },
      )) {
        const id = m.envelope?.messageId || `uid:${m.uid}`;
        if (q.skip?.(id)) continue;
        const f = m.envelope?.from?.[0];
        heads.push({
          uid: m.uid,
          id,
          from: f ? (f.name ? `${f.name} <${f.address ?? ''}>` : (f.address ?? '')) : '',
          subject: m.envelope?.subject ?? '',
          at: m.internalDate ? new Date(m.internalDate).toISOString() : new Date().toISOString(),
          auth: (m.headers?.toString('utf8') ?? '')
            .replace(/\r?\n[ \t]+/g, ' ')
            .replace(/^authentication-results:\s*/gim, '')
            .trim(),
          part: textPartOf(m.bodyStructure),
        });
      }
      // downloads run after the fetch is over (one command at a time on a connection)
      const out: BankMail[] = [];
      for (const h of heads) {
        let text = '';
        if (h.part) {
          const d = await c.download(String(h.uid), h.part.part, { uid: true, maxBytes: BANK_MAIL_MAX * 4 });
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of d.content as AsyncIterable<Buffer>) {
            chunks.push(chunk);
            size += chunk.length;
            if (size >= BANK_MAIL_MAX * 4) break;
          }
          const raw = Buffer.concat(chunks).toString('utf8');
          text = (h.part.html ? htmlToText(raw) : raw).slice(0, BANK_MAIL_MAX);
        }
        out.push({ id: h.id, from: h.from, subject: h.subject, text, at: h.at, authResults: h.auth });
      }
      return out;
    } finally {
      lock.release();
      await c.logout().catch((e: Error) => this.log.warn(e.message));
    }
  }
}

/** The text/plain part, else the text/html part, of a message's structure (attachments skipped). */
export function textPartOf(node: MessageStructureObject | undefined): { part: string; html: boolean } | null {
  if (!node) return null;
  const found: { plain?: string; html?: string } = {};
  const walk = (n: MessageStructureObject) => {
    if (n.childNodes?.length) return n.childNodes.forEach(walk);
    if (n.disposition === 'attachment') return;
    const type = n.type.toLowerCase();
    const part = n.part ?? '1';
    if (type === 'text/plain' && !found.plain) found.plain = part;
    if (type === 'text/html' && !found.html) found.html = part;
  };
  walk(node);
  if (found.plain) return { part: found.plain, html: false };
  if (found.html) return { part: found.html, html: true };
  return null;
}

/** The readable start of a raw message: past the headers, tags and encoding noise, about 300 characters. */
export function previewOf(raw: string): string {
  const body = raw
    .split(/\r?\n\r?\n/)
    .slice(1)
    .join('\n');
  return body
    .replace(/^--[^\n]*$/gm, ' ')
    .replace(/^content-[a-z-]+:[^\n]*$/gim, ' ')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_m, h: string) => {
      const c = parseInt(h, 16);
      return c >= 32 && c < 127 ? String.fromCharCode(c) : ' ';
    })
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/[A-Za-z0-9+/]{60,}={0,2}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}
