import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  LINK_ASK_SECONDS,
  LINK_FIELDS,
  LINK_TRIES,
  type LinkAnswerRequest,
  type LinkAskRequest,
  type LinkAskState,
  type LinkAskStatus,
  type LinkAskView,
  type LinkField,
  type LinkMeta,
  type LinkOpened,
  type LinkPartsRequest,
  type LinkView,
  type MakeLinkRequest,
} from '@orvyn/contracts';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { AppError, badRequest, notFound, tooMany } from '../../common/errors';
import { RateLimiter } from '../../common/redis.module';
import { DB, type Db } from '../../db/db.module';
import { users } from '../auth/auth.schema';
import { type NotifyAction, NotifyService } from '../notify/notify.service';
import { vaultLinkAsks, vaultLinkParts, vaultLinkSessions, vaultLinks } from './vault.schema';

const ENDS_MS = { '15m': 15 * 60_000, '1h': 60 * 60_000, '1d': 24 * 60 * 60_000 } as const;
const KEEP_DAYS = 90;
const FIELD_WORD: Record<LinkField, string> = {
  label: 'name',
  name: 'name',
  number: 'number',
  expiry: 'valid till',
  cvv: 'CVV',
  front: 'front photo',
  back: 'back photo',
};
const sha = (s: string) => createHash('sha256').update(s).digest('base64url');
const gone = () => new AppError(410, 'link_ended', 'This link has ended.');

/** "Chrome on Android": enough to recognise a browser, nothing more. */
export function browserOf(ua: string): string {
  const b = /Edg\//.test(ua)
    ? 'Edge'
    : /SamsungBrowser/.test(ua)
      ? 'Samsung Internet'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'A browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iPhone'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return os ? `${b} on ${os}` : b;
}

/** A rough place, only when the load balancer says it (city and country); never looked up. */
export function placeOf(h: Record<string, string | string[] | undefined>): string | null {
  const one = (k: string) => {
    const v = h[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || null;
  };
  const city = one('x-client-city') ?? one('cf-ipcity') ?? one('x-appengine-city');
  const country = one('x-client-country') ?? one('cf-ipcountry') ?? one('x-appengine-country');
  const parts = [city, country].filter((x): x is string => !!x && x !== '?' && x !== 'XX');
  return parts.length ? parts.join(', ').slice(0, 80) : null;
}

type Link = typeof vaultLinks.$inferSelect;
type Ask = typeof vaultLinkAsks.$inferSelect;

/**
 * Secure links to card details (ADR-0025). The owner's device seals every detail; the server keeps ciphertext, times,
 * tries and asks, and releases a piece only after the owner allows it, to one browser session, for minutes. Logs carry
 * ids and counts only.
 */
@Injectable()
export class VaultLinksService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(VaultLinksService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  /** for tests */
  now = () => Date.now();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly notify: NotifyService,
    private readonly limiter: RateLimiter,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tidy().catch(() => undefined), 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------------ the owner

  async make(ownerId: string, r: MakeLinkRequest): Promise<{ id: string; endsAt: string }> {
    const cards = new Set(r.cardIds);
    if (r.parts.some((p) => !cards.has(p.card)))
      throw badRequest('bad_part', 'A part names a card not in the link.');
    if (r.parts.some((p) => p.field === ('pin' as never)))
      throw badRequest('no_pin', 'The PIN is never shared.');
    const [had] = await this.db.select({ id: vaultLinks.id }).from(vaultLinks).where(eq(vaultLinks.id, r.id));
    if (had) throw badRequest('exists', 'That link exists.');
    const endsAt = new Date(this.now() + ENDS_MS[r.ends]);
    await this.db.insert(vaultLinks).values({
      id: r.id,
      ownerId,
      salt: r.salt,
      kdf: r.kdf,
      check: r.check,
      cardIds: r.cardIds,
      label: r.label ?? '',
      endsAt,
      viewMinutes: r.viewMinutes,
    });
    await this.addParts(ownerId, r.id, { parts: r.parts });
    this.log.log(`link ${r.id}: ${r.cardIds.length} card(s), ${r.parts.length} part(s)`);
    return { id: r.id, endsAt: endsAt.toISOString() };
  }

  /** Photos follow one request each (the body limit). */
  async addParts(ownerId: string, linkId: string, r: LinkPartsRequest): Promise<void> {
    const link = await this.mine(ownerId, linkId);
    if (link.state !== 'open') throw gone();
    const cards = new Set(link.cardIds);
    if (r.parts.some((p) => !cards.has(p.card)))
      throw badRequest('bad_part', 'A part names a card not in the link.');
    if (!r.parts.length) return;
    await this.db
      .insert(vaultLinkParts)
      .values(
        r.parts.map((p) => ({
          id: randomUUID(),
          linkId,
          ownerId,
          card: p.card,
          field: p.field,
          blob: p.blob,
        })),
      )
      .onConflictDoNothing();
  }

  private async mine(ownerId: string, id: string): Promise<Link> {
    const [l] = await this.db
      .select()
      .from(vaultLinks)
      .where(and(eq(vaultLinks.id, id), eq(vaultLinks.ownerId, ownerId)));
    if (!l) throw notFound('not_found', 'That link is gone.');
    return this.expire(l);
  }

  /** A link past its time ends now: its ciphertext goes. */
  private async expire(l: Link): Promise<Link> {
    if (l.state === 'open' && l.endsAt.getTime() <= this.now()) return this.end(l, 'time');
    return l;
  }

  private async end(l: Link, by: 'time' | 'owner' | 'tries'): Promise<Link> {
    const state = by === 'tries' ? 'closed' : 'ended';
    await this.db.delete(vaultLinkParts).where(eq(vaultLinkParts.linkId, l.id));
    await this.db.delete(vaultLinkSessions).where(eq(vaultLinkSessions.linkId, l.id));
    await this.db
      .update(vaultLinks)
      .set({ state, endedBy: by, updatedAt: new Date() })
      .where(eq(vaultLinks.id, l.id));
    await this.db
      .update(vaultLinkAsks)
      .set({ shownUntil: null, updatedAt: new Date() })
      .where(eq(vaultLinkAsks.linkId, l.id));
    return { ...l, state, endedBy: by };
  }

  async endNow(ownerId: string, id: string): Promise<void> {
    const l = await this.mine(ownerId, id);
    if (l.state === 'open') await this.end(l, 'owner');
  }

  /** "Add 1 hour": an open link lasts an hour longer, never more than a day from now. */
  async longer(ownerId: string, id: string): Promise<{ endsAt: string }> {
    const l = await this.expire(await this.mine(ownerId, id));
    if (l.state !== 'open') throw badRequest('ended', 'That link has ended.');
    const endsAt = new Date(Math.min(l.endsAt.getTime() + ENDS_MS['1h'], this.now() + ENDS_MS['1d']));
    await this.db.update(vaultLinks).set({ endsAt, updatedAt: new Date() }).where(eq(vaultLinks.id, l.id));
    return { endsAt: endsAt.toISOString() };
  }

  /** Shared links: each link and what happened, newest first, for 90 days. */
  async list(ownerId: string): Promise<LinkView[]> {
    const since = new Date(this.now() - KEEP_DAYS * 86_400_000);
    const links = await this.db
      .select()
      .from(vaultLinks)
      .where(eq(vaultLinks.ownerId, ownerId))
      .orderBy(desc(vaultLinks.createdAt));
    const live = await Promise.all(links.filter((l) => l.createdAt >= since).map((l) => this.expire(l)));
    if (!live.length) return [];
    const ids = live.map((l) => l.id);
    const [parts, asks] = await Promise.all([
      this.db
        .select({ linkId: vaultLinkParts.linkId, card: vaultLinkParts.card, field: vaultLinkParts.field })
        .from(vaultLinkParts)
        .where(inArray(vaultLinkParts.linkId, ids)),
      this.db
        .select()
        .from(vaultLinkAsks)
        .where(and(eq(vaultLinkAsks.ownerId, ownerId), inArray(vaultLinkAsks.linkId, ids)))
        .orderBy(desc(vaultLinkAsks.createdAt)),
    ]);
    return live.map((l) => ({
      id: l.id,
      label: l.label ?? '',
      cardIds: l.cardIds,
      fields: parts
        .filter((p) => p.linkId === l.id && p.field !== 'label')
        .map((p) => ({ card: p.card, field: p.field as LinkField })),
      endsAt: l.endsAt.toISOString(),
      viewMinutes: l.viewMinutes,
      state: l.state as LinkView['state'],
      endedBy: (l.endedBy as LinkView['endedBy']) ?? null,
      tries: l.tries,
      createdAt: l.createdAt.toISOString(),
      asks: asks.filter((a) => a.linkId === l.id).map((a) => this.askView(a, l)),
    }));
  }

  private stateOf(a: Ask, l: Pick<Link, 'state'>): LinkAskState {
    const now = this.now();
    if (a.state === 'asking')
      return now - a.createdAt.getTime() > LINK_ASK_SECONDS * 1000 ? 'lapsed' : 'asking';
    if (a.state === 'allowed')
      return l.state === 'open' && a.shownUntil && a.shownUntil.getTime() > now ? 'allowed' : 'over';
    return a.state as LinkAskState;
  }

  private askView(a: Ask, l: Pick<Link, 'state'>): LinkAskView {
    const state = this.stateOf(a, l);
    return {
      id: a.id,
      cards: a.cards ?? null,
      browser: a.browser,
      place: a.place,
      state,
      createdAt: a.createdAt.toISOString(),
      shownUntil: a.shownUntil?.toISOString() ?? null,
      allowed: a.allowed.map((x) => ({ card: x.card, field: x.field as LinkField })),
    };
  }

  /** Deny from the notification, on any device. Allow is never a notification action (ADR-0025). */
  @OnEvent('notify.action', { async: true, promisify: true })
  async onAction(e: NotifyAction): Promise<void> {
    if (e.notification.module !== 'vault' || e.actionId !== 'deny') return;
    const ref = e.notification.ref ?? '';
    if (!ref.startsWith('vault.ask:')) return;
    await this.answer(e.ownerId, ref.slice('vault.ask:'.length), { allow: [], minutes: 2 }).catch(
      () => undefined,
    );
  }

  /** The owner's answer: some cards and fields (none is no), for some minutes. Only while the ask is fresh. */
  async answer(ownerId: string, askId: string, r: LinkAnswerRequest): Promise<LinkAskView> {
    const [a] = await this.db
      .select()
      .from(vaultLinkAsks)
      .where(and(eq(vaultLinkAsks.id, askId), eq(vaultLinkAsks.ownerId, ownerId)));
    if (!a) throw notFound('not_found', 'That ask is gone.');
    const l = await this.mine(ownerId, a.linkId);
    if (l.state !== 'open') throw gone();
    if (this.stateOf(a, l) !== 'asking') throw badRequest('answered', 'That ask was answered or has lapsed.');
    const asked = a.cards ? new Set(a.cards) : new Set(l.cardIds);
    const allow = r.allow.filter((x) => asked.has(x.card) && x.field !== 'label');
    const now = new Date(this.now());
    // never past the link's own end
    const until = new Date(Math.min(now.getTime() + r.minutes * 60_000, l.endsAt.getTime()));
    const [out] = await this.db
      .update(vaultLinkAsks)
      .set({
        state: allow.length ? 'allowed' : 'denied',
        allowed: allow,
        shownUntil: allow.length ? until : null,
        answeredAt: now,
        updatedAt: now,
      })
      .where(eq(vaultLinkAsks.id, a.id))
      .returning();
    await this.notify.dismissByKey(ownerId, `vault.ask:${a.id}`).catch(() => undefined);
    this.log.log(`ask ${a.id}: ${allow.length ? `${allow.length} piece(s) allowed` : 'no'}`);
    return this.askView(out!, l);
  }

  // ------------------------------------------------------------------ the other person (no account)

  private async link(id: string): Promise<Link> {
    const [l] = await this.db.select().from(vaultLinks).where(eq(vaultLinks.id, id));
    if (!l) throw gone();
    const e = await this.expire(l);
    if (e.state !== 'open') throw gone();
    return e;
  }

  /**
   * What the page needs before the password: the salt and the Argon2id settings (neither is secret), when it ends,
   * the tries left, and the sender's first name, the way the link was sent ("Aarav shared card details with you").
   * Nothing about the cards.
   */
  async meta(id: string): Promise<LinkMeta> {
    const l = await this.link(id);
    const [u] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, l.ownerId));
    return {
      salt: l.salt,
      kdf: l.kdf,
      endsAt: l.endsAt.toISOString(),
      triesLeft: Math.max(0, LINK_TRIES - l.tries),
      from: (u?.name ?? '').trim().split(/\s+/)[0] ?? '',
    };
  }

  /** The password, as a check value. Five wrong ones close the link and tell the owner. */
  async open(
    id: string,
    check: string,
    who: { ip: string; userAgent: string; headers: Record<string, string | string[] | undefined> },
  ): Promise<LinkOpened> {
    if (!(await this.limiter.hit(`link:ip:${who.ip}`, 30, 15 * 60))) throw tooMany();
    const l = await this.link(id);
    const a = Buffer.from(check);
    const b = Buffer.from(l.check);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      const tries = l.tries + 1;
      await this.db.update(vaultLinks).set({ tries, updatedAt: new Date() }).where(eq(vaultLinks.id, l.id));
      if (tries >= LINK_TRIES) {
        await this.end(l, 'tries');
        await this.notify
          .send({
            userId: l.ownerId,
            module: 'vault',
            kind: 'link.closed',
            type: 'vault.link',
            title: 'A card link closed after 5 wrong passwords',
            body: 'Nothing was shown. Make a new link if it was meant.',
            url: '/money',
            ref: `vault.link:${l.id}`,
          })
          .catch(() => undefined);
        throw gone();
      }
      throw new AppError(401, 'wrong_password', `Wrong password. ${LINK_TRIES - tries} tries left.`);
    }
    const token = randomBytes(24).toString('base64url');
    await this.db.insert(vaultLinkSessions).values({
      id: randomUUID(),
      linkId: l.id,
      ownerId: l.ownerId,
      tokenHash: sha(token),
      browser: browserOf(who.userAgent),
      place: placeOf(who.headers),
    });
    const parts = await this.db
      .select({ card: vaultLinkParts.card, field: vaultLinkParts.field, blob: vaultLinkParts.blob })
      .from(vaultLinkParts)
      .where(eq(vaultLinkParts.linkId, l.id));
    // the owner hears it opened (board PAskNote); quiet, nothing to do yet
    await this.notify
      .send({
        userId: l.ownerId,
        module: 'vault',
        kind: 'link.opened',
        type: 'vault.opened',
        title: `${l.label || 'Someone'} opened your link`,
        body: 'The password was right. Nothing shows until you allow it.',
        url: '/money?view=cards',
        ref: `vault.link:${l.id}`,
        dedupeKey: `vault.opened:${l.id}`,
        priority: 'normal',
      })
      .catch(() => undefined);
    return {
      session: token,
      endsAt: l.endsAt.toISOString(),
      viewMinutes: l.viewMinutes,
      labels: parts
        .filter((p) => p.field === 'label')
        .map((p) => ({ card: p.card, field: 'label' as const, blob: p.blob })),
      fields: parts
        .filter((p) => p.field !== 'label')
        .map((p) => ({ card: p.card, field: p.field as LinkField })),
    };
  }

  private async session(l: Link, token: string) {
    const [s] = await this.db
      .select()
      .from(vaultLinkSessions)
      .where(and(eq(vaultLinkSessions.linkId, l.id), eq(vaultLinkSessions.tokenHash, sha(token))));
    if (!s) throw new AppError(401, 'no_session', 'Enter the password again.');
    return s;
  }

  /** "Ask to see" one card, or all: the owner's phones get a push holding only ids. */
  async ask(id: string, r: LinkAskRequest): Promise<{ askId: string }> {
    const l = await this.link(id);
    const s = await this.session(l, r.session);
    if (!(await this.limiter.hit(`link:ask:${s.id}`, 10, 15 * 60))) throw tooMany();
    if (r.cards?.some((c) => !l.cardIds.includes(c)))
      throw badRequest('bad_card', 'That card isn’t in the link.');
    const askId = randomUUID();
    await this.db.insert(vaultLinkAsks).values({
      id: askId,
      linkId: l.id,
      ownerId: l.ownerId,
      sessionId: s.id,
      cards: r.cards && r.cards.length ? r.cards : null,
      browser: s.browser,
      place: s.place,
    });
    // what is asked for, by field name only: never a card's name or anything from its details (they show on a lock
    // screen and pass through the push service). Allow needs the fingerprint in the app; Deny can come from anywhere.
    const cards = r.cards && r.cards.length ? r.cards : l.cardIds;
    const fields = await this.db
      .selectDistinct({ field: vaultLinkParts.field })
      .from(vaultLinkParts)
      .where(and(eq(vaultLinkParts.linkId, l.id), inArray(vaultLinkParts.card, cards)));
    const words = LINK_FIELDS.filter((f) => f !== 'label' && fields.some((x) => x.field === f)).map(
      (f) => FIELD_WORD[f],
    );
    const what = words.length ? `${words.join(', ').replace(/^./, (c) => c.toUpperCase())}. ` : '';
    const where = [s.browser, s.place ? `near ${s.place}` : null].filter(Boolean).join(', ');
    await this.notify
      .send({
        userId: l.ownerId,
        module: 'vault',
        kind: 'link.ask',
        type: 'vault.link',
        title: `${l.label || 'Someone'} wants to see ${cards.length === 1 ? 'a card' : `${cards.length} cards`}`,
        body: `${what}${where ? `${where}. ` : ''}Answer in 2 minutes.`,
        url: `/money?view=cards&ask=${askId}`,
        ref: `vault.ask:${askId}`,
        dedupeKey: `vault.ask:${askId}`,
        priority: 'urgent',
        actions: [
          { id: 'review', label: 'Review', open: `/money?view=cards&ask=${askId}` },
          { id: 'deny', label: 'Deny' },
        ],
      })
      .catch((e: Error) => this.log.warn(`ask ${askId}: push failed (${e.message})`));
    return { askId };
  }

  /** What this browser may see now: only what was allowed, only while it shows. */
  async status(id: string, askId: string, token: string): Promise<LinkAskStatus> {
    const l = await this.link(id);
    const s = await this.session(l, token);
    const [a] = await this.db
      .select()
      .from(vaultLinkAsks)
      .where(and(eq(vaultLinkAsks.id, askId), eq(vaultLinkAsks.sessionId, s.id)));
    if (!a) throw notFound('not_found', 'That ask is gone.');
    const state = this.stateOf(a, l);
    if (state !== 'allowed') return { state, shownUntil: null, parts: [] };
    const keys = new Set(a.allowed.map((x) => `${x.card}|${x.field}`));
    const parts = (
      await this.db
        .select({ card: vaultLinkParts.card, field: vaultLinkParts.field, blob: vaultLinkParts.blob })
        .from(vaultLinkParts)
        .where(eq(vaultLinkParts.linkId, l.id))
    )
      .filter((p) => keys.has(`${p.card}|${p.field}`))
      .map((p) => ({ card: p.card, field: p.field as LinkField, blob: p.blob }));
    return { state, shownUntil: a.shownUntil!.toISOString(), parts };
  }

  // ------------------------------------------------------------------ tidying

  /** Links past their time lose their ciphertext; records older than 90 days go. */
  async tidy(): Promise<void> {
    const now = new Date(this.now());
    const due = await this.db
      .select()
      .from(vaultLinks)
      .where(and(eq(vaultLinks.state, 'open'), lt(vaultLinks.endsAt, now)));
    for (const l of due) await this.end(l, 'time');
    const old = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
    const stale = await this.db
      .select({ id: vaultLinks.id })
      .from(vaultLinks)
      .where(lt(vaultLinks.createdAt, old));
    if (stale.length) {
      const ids = stale.map((x) => x.id);
      await this.db.delete(vaultLinkParts).where(inArray(vaultLinkParts.linkId, ids));
      await this.db.delete(vaultLinkSessions).where(inArray(vaultLinkSessions.linkId, ids));
      await this.db.delete(vaultLinkAsks).where(inArray(vaultLinkAsks.linkId, ids));
      await this.db.delete(vaultLinks).where(inArray(vaultLinks.id, ids));
    }
    // what happened is kept 90 days; the browser and rough place go with it
    await this.db.delete(vaultLinkAsks).where(lt(vaultLinkAsks.createdAt, old));
  }
}
