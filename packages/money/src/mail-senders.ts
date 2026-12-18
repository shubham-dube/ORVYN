/**
 * The only senders whose mails Money reads (spec 0027 §A, ADR-0021): banks' and payment apps' alert domains. A mail
 * from anywhere else is never parsed, however much it looks like an alert. A new bank needs a domain here and fake
 * fixtures in fixtures/mails.json.
 */
export interface MailSender {
  institution: string;
  kind?: 'bank' | 'card' | 'app';
  /** only these mailbox names at the domain (a big domain like google.com sends much more than payments) */
  locals?: string[];
}

export const MAIL_SENDERS: Record<string, MailSender> = {
  'hdfcbank.net': { institution: 'HDFC', kind: 'bank' },
  'hdfcbank.com': { institution: 'HDFC', kind: 'bank' },
  'icicibank.com': { institution: 'ICICI', kind: 'bank' },
  'sbi.co.in': { institution: 'SBI', kind: 'bank' },
  'sbicard.com': { institution: 'SBI Card', kind: 'card' },
  'axisbank.com': { institution: 'Axis', kind: 'bank' },
  'kotak.com': { institution: 'Kotak', kind: 'bank' },
  'kotak.bank.in': { institution: 'Kotak', kind: 'bank' },
  'idfcfirstbank.com': { institution: 'IDFC First', kind: 'bank' },
  'yesbank.in': { institution: 'Yes Bank', kind: 'bank' },
  'indusind.com': { institution: 'IndusInd', kind: 'bank' },
  'aubank.in': { institution: 'AU', kind: 'bank' },
  'federalbank.co.in': { institution: 'Federal', kind: 'bank' },
  'hsbc.co.in': { institution: 'HSBC', kind: 'bank' },
  'sc.com': { institution: 'Standard Chartered', kind: 'bank' },
  'citi.com': { institution: 'Citi', kind: 'card' },
  'americanexpress.com': { institution: 'Amex', kind: 'card' },
  'aexp.com': { institution: 'Amex', kind: 'card' },
  'getonecard.app': { institution: 'OneCard', kind: 'card' },
  'paytm.com': { institution: 'Paytm', kind: 'app' },
  'phonepe.com': { institution: 'PhonePe', kind: 'app' },
  'google.com': { institution: 'Google Pay', kind: 'app', locals: ['payments-noreply', 'googlepay-noreply'] },
  'amazonpay.in': { institution: 'Amazon Pay', kind: 'app' },
};

/** The address in a From header: `"HDFC Bank" <alerts@hdfcbank.net>` → alerts@hdfcbank.net (lower case). */
export function mailAddressOf(fromHeader: string): string | null {
  const angle = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(fromHeader);
  const bare = angle?.[1] ?? /([^\s<>"',;:]+@[^\s<>"',;:]+)/.exec(fromHeader)?.[1];
  return bare ? bare.toLowerCase().replace(/\.$/, '') : null;
}

/** The known sender of a mail (the domain or any subdomain of it), or null. */
export function senderOf(fromHeader: string): (MailSender & { domain: string }) | null {
  const addr = mailAddressOf(fromHeader);
  if (!addr) return null;
  const at = addr.lastIndexOf('@');
  const local = addr.slice(0, at);
  const host = addr.slice(at + 1);
  for (const [domain, s] of Object.entries(MAIL_SENDERS)) {
    if (host !== domain && !host.endsWith(`.${domain}`)) continue;
    if (s.locals && !s.locals.includes(local)) return null;
    return { ...s, domain };
  }
  return null;
}

/**
 * What to search mail for (Gmail `from:(a OR b)`, IMAP `FROM`): each domain once, or the exact addresses where only
 * some mailboxes of a domain count (`payments-noreply@google.com`, never all of google.com).
 */
export const mailQueryDomains = (): string[] =>
  Object.entries(MAIL_SENDERS).flatMap(([domain, s]) =>
    s.locals ? s.locals.map((l) => `${l}@${domain}`) : [domain],
  );
