import { cleanMerchant } from './merchants';
import { senderOf } from './mail-senders';
import { amountOf, directionOf, last4Of, type ParsedMessage, payeeOf, refOf, toMinor } from './parse';

/**
 * Reading bank and payment-app alert mails (spec 0027 §A, ADR-0021). Rules only, no AI, the same family as the SMS
 * reader: only mails from a known sender (mail-senders.ts) are read; quoted replies, footers and disclaimers are cut;
 * the alert sentence is found and read. The body is never kept: callers store only what this returns.
 * Tested against fake fixtures in fixtures/mails.json.
 */
export interface MailIn {
  /** the From header as sent: `"HDFC Bank InstaAlerts" <alerts@hdfcbank.net>` */
  from: string;
  subject: string;
  /** the decoded text part (or `htmlToText` of the HTML part) */
  text: string;
  /** when the mail arrived (ISO); used when the text has no time of its own */
  at: string;
}

export interface MailBill {
  institution: string;
  title: string;
  /** the total due */
  amountMinor: number;
  minDueMinor?: number;
  /** YYYY-MM-DD */
  dueDate: string;
  last4?: string;
}

export type MailIgnoreReason =
  'unknown-sender' | 'otp' | 'failed' | 'offer' | 'kyc' | 'statement' | 'balance' | 'no-payment';

export type MailParse =
  | { kind: 'payment'; payment: ParsedMessage & { occurredAt?: string } }
  | { kind: 'bill'; bill: MailBill }
  | { kind: 'ignore'; reason: MailIgnoreReason };

// ------------------------------------------------------------------ html → text

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  middot: '·',
  bull: '•',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  rupee: '₹',
  inr: '₹',
};

/** A mail's HTML as plain lines: blocks and cells become line breaks and spaces, tags go, entities are decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(head|style|script|title|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|table|section|header|footer|blockquote)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

// ------------------------------------------------------------------ cleaning

const REPLY = [
  /^\s*On\s.+\bwrote:\s*$/i,
  /^\s*-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}/i,
  /^\s*_{5,}\s*$/,
  /^\s*From:\s.+@/i,
];
const FOOTER =
  /^\s*(?:disclaimer\b|important\s*(?:note|information)?\s*:|note\s*:|this is an? (?:system|auto(?:matically)?|computer)[- ]generated|this e-?mail (?:is|was) (?:system|auto)|please do not reply|do not reply|for any (?:queries|query|assistance|help|clarification)|warm regards|best regards|kind regards|regards\b|yours (?:sincerely|truly|faithfully)|sincerely\b|thanking you|to unsubscribe|unsubscribe\b|never share|beware of|be alert|security tips?\b|stay safe|stay secure|©|copyright\b|confidentiality|the information contained in this)/i;

/** The part of a mail that is the bank speaking now: no quoted reply, no signature, footer or disclaimer. */
function cleanBody(raw: string): string {
  const text = /<(?:html|body|div|p|br|table|td|span|font)\b/i.test(raw) ? htmlToText(raw) : raw;
  const out: string[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (REPLY.some((re) => re.test(line))) break;
    if (/^\s*>/.test(line)) continue;
    if (out.some((l) => l.trim()) && FOOTER.test(line)) break;
    out.push(line);
  }
  return out
    .map((l) =>
      l
        .replace(/[ \t\u00a0]+/g, ' ')
        .replace(/^\s*(?:dear|hello|hi)\b[^,.!:\n]{0,40}[,!:]\s*/i, '')
        .trim(),
    )
    .filter(Boolean)
    .join('\n');
}

const ABBR = /\b(Rs|No|A\/c|Ac|Acct|Avl|Bal|Ltd|Pvt|Mr|Ms|Mrs|Dr|Info|Ref|Txn|Inc|Co|St|approx|viz)\./gi;

/** Lines, then sentences ("Rs." and "A/c." don't end one). */
function sentencesOf(body: string): string[] {
  return body
    .replace(ABBR, '$1\u0000')
    .split('\n')
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z₹*])/))
    .map((s) => s.replace(/\u0000/g, '.').trim())
    .filter(Boolean);
}

// ------------------------------------------------------------------ dates

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?`;
const TIME = String.raw`(?:\s*(?:at|,|:|-)?\s*(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(am|pm|hrs|IST))?)?`;
const year = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));

/** The first date (and time) written in a text, Indian day-first order. */
export function findMailDate(t: string): { date: string; time: string | null; index: number } | null {
  const rules: [RegExp, (m: RegExpExecArray) => [number, number, number, number]][] = [
    // 2026-12-17 · 2026-12-17:14:22:10 · 2026-12-17T14:22
    [new RegExp(String.raw`\b(\d{4})-(\d{2})-(\d{2})${TIME}`, 'i'), (m) => [+m[1]!, +m[2]!, +m[3]!, 4]],
    // 17-12-2026 · 17/12/26 · 17.12.2026
    [
      new RegExp(String.raw`\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?![\d])${TIME}`, 'i'),
      (m) => [year(m[3]!), +m[2]!, +m[1]!, 4],
    ],
    // 17-Dec-26 · 17 Dec 2026 · 17 December, 2026
    [
      new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[- ]${MON}[-, ]+(\d{4}|\d{2})\b${TIME}`, 'i'),
      (m) => [year(m[3]!), MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1, +m[1]!, 4],
    ],
    // Dec 17, 2026
    [
      new RegExp(String.raw`\b${MON}\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b${TIME}`, 'i'),
      (m) => [+m[3]!, MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1, +m[2]!, 4],
    ],
  ];
  let best: { date: string; time: string | null; index: number } | null = null;
  for (const [re, f] of rules) {
    const m = re.exec(t);
    if (!m) continue;
    const [y, mo, d, ti] = f(m);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) continue;
    let time: string | null = null;
    if (m[ti] !== undefined) {
      let h = Number(m[ti]);
      const mi = Number(m[ti + 1]);
      const ap = m[ti + 2]?.toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      if (h <= 23 && mi <= 59) time = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
    }
    const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!best || m.index < best.index) best = { date, time, index: m.index };
  }
  return best;
}

const IST = '+05:30';
const istDate = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

/** When it happened: the time written in the alert wins over when the mail came, unless it makes no sense. */
function occurredAtOf(alert: string, body: string, at: string): string {
  const atMs = Date.parse(at);
  const found = findMailDate(alert) ?? findMailDate(body);
  if (!found) return new Date(atMs).toISOString();
  let ms: number;
  if (found.time) ms = Date.parse(`${found.date}T${found.time}:00${IST}`);
  else if (istDate(at) === found.date) ms = atMs;
  else ms = Date.parse(`${found.date}T12:00:00${IST}`);
  // an alert comes after the payment, and within days of it
  if (Number.isNaN(ms) || ms > atMs + 10 * 60_000 || atMs - ms > 7 * 86_400_000) ms = atMs;
  return new Date(ms).toISOString();
}

// ------------------------------------------------------------------ reading

const OTP = /\bOTP\b|one[- ]time password|verification code|\bis your (?:code|password)\b/i;
const FAILED =
  /\bdeclined\b|\bhas failed\b|\bfailed\b|\bunsuccessful\b|\bcould not be (?:processed|completed)\b|\bwill be reversed\b/i;
const OFFER =
  /\boffers?\b|\bget up to\b|\bcashback offer\b|\bpre-?approved\b|\bexclusive\b|\bt&c apply\b|\bwebinar\b|\bnewsletter\b|\bupgrade\b|\bwin\b|\bsale\b|\bdeals?\b/i;
const KYC = /\b(?:re-?)?kyc\b/i;
const STATEMENT = /\be-?statement\b|\bstatement (?:for|is ready|has been generated|generated|of account)\b/i;
const REFUND = /\brefund(?:ed)?\b|\breversal\b|\breversed\b|\bchargeback\b/i;

const CUR = String.raw`(?:rs\.?|inr|₹)\s*`;
const AMT = String.raw`([\d,]+(?:\.\d{1,2})?)`;
const hasAmount = (s: string) => new RegExp(`${CUR}\\d`, 'i').test(s);

function mailDirection(t: string): 'debit' | 'credit' | null {
  if (REFUND.test(t)) return 'credit';
  const d = directionOf(t);
  if (d) return d;
  if (/\bthank you for using\b|\btransaction of\b|\bwas used\b|\bhas been charged\b|\bcharge of\b/i.test(t))
    return 'debit';
  return null;
}

const STOP = String.raw`(?=\s+on\s+(?:\d|${MON}\s*\d)|\s+via\b|\s+through\b|\s+using\b|\s+with\b|\s+info\b|\s+ref\b|\s+for\s+(?:rs|inr|₹)|\s*[,;(]|\.\s|\.$|$)`;

/** Who was paid (or paid back) in a mail's words, before the SMS rules are tried. */
function mailPayee(t: string, direction: 'debit' | 'credit'): string {
  const refund = new RegExp(
    String.raw`\b(?:refund|reversal)\b.*?\b(?:from|at|by)\s+(?:transaction at\s+)?([A-Z0-9][\w &.'*-]*?)\s+(?:has been |is |was )?(?:credited|processed|initiated|reversed|refunded)`,
    'i',
  );
  const info =
    /\binfo[:\s-]+\s*(?:(?:upi|neft|imps)[-/](?:p2[am][-/])?\d*[-/]?)?([^.;]+?)\s*(?:\.\s|\.$|;|$)/i;
  const vpa = /\b(?:to|towards)\s+(?:vpa\s+|upi payment to\s+)?([\w.-]+@[a-z]+)\b/i;
  const atOn = new RegExp(String.raw`\b(?:at|At)\s+(.+?)\s+on\s+(?:\d|${MON}\s*\d)`, 'i');
  const at = new RegExp(String.raw`\bat\s+(?!your\b)([A-Z0-9][\w &.'*@-]*?)${STOP}`, 'i');
  const byFrom = new RegExp(
    String.raw`\b(?:by|from)\s+(?:(?:imps|neft|rtgs|upi)\s+(?:from\s+)?)?(?!your\b|a\/c\b|account\b|card\b|the\b|rs\b|inr\b)(.+?)${STOP}`,
    'i',
  );
  const paidTo = new RegExp(
    String.raw`\b(?:paid|sent|transferred|payment)\b.*?\bto\s+(?!your\b|a\/c\b|account\b|card\b)(.+?)(?:\s+successfully)?${STOP}`,
    'i',
  );
  const tries =
    direction === 'credit' ? [refund, byFrom, info, vpa, atOn, at] : [refund, info, vpa, atOn, at, paidTo];
  for (const re of tries) {
    const v = re
      .exec(t)?.[1]
      ?.replace(/\s+(?:using|via|through|with|was|has been|is)\b.*$/i, '')
      .trim()
      .replace(/\s*[.,;]+$/, '');
    if (v && v.length <= 80 && !/^(?:your|a\/c|acct|account|card|the)\b/i.test(v)) return v;
  }
  return '';
}

function mailRef(t: string): string | null {
  const m =
    /\b(?:utr|rrn|upi\s*ref(?:erence)?|ref(?:erence)?|transaction|txn)(?:\s*(?:no\.?|number|id))?[\s:.#-]*(?:is\s+)?([A-Z0-9]{10,22})\b/i.exec(
      t,
    );
  return m && /\d/.test(m[1]!) ? m[1]! : null;
}

function readBill(sender: { institution: string; kind?: string }, subject: string, body: string) {
  const all = `${subject}\n${body}`.replace(/\s+/g, ' ');
  const total =
    new RegExp(
      String.raw`(?:total (?:amount )?(?:due|payable)|total outstanding|statement balance|(?<!minimum |min |min\. )amount (?:due|payable))\s*(?:is|of|:|-|=)?\s*${CUR}${AMT}`,
      'i',
    ).exec(all) ??
    new RegExp(String.raw`${CUR}${AMT}\s+(?:is\s+)?(?:the\s+)?total (?:amount )?due`, 'i').exec(all);
  const min = new RegExp(
    String.raw`min(?:imum)?\.?\s*(?:amount\s*)?(?:due|payable)\s*(?:is|of|:|-|=)?\s*${CUR}${AMT}`,
    'i',
  ).exec(all);
  const dueAt = /\b(?:payment\s+)?due\s+(?:date|by|on)\b|\bpay(?:able)? by\b|\blast date\b/i.exec(all);
  const due = dueAt ? findMailDate(all.slice(dueAt.index, dueAt.index + 60)) : null;
  const totalMinor = total ? toMinor(total[1]!) : 0;
  if (!totalMinor || !due) return null;
  const last4 = last4Of(all);
  const card = sender.kind === 'card' || /\bcredit card\b|\bcard\b/i.test(all);
  const bill: MailBill = {
    institution: sender.institution,
    title: card ? `${sender.institution} card bill` : `${sender.institution} bill`,
    amountMinor: totalMinor,
    dueDate: due.date,
  };
  if (min) bill.minDueMinor = toMinor(min[1]!);
  if (last4) bill.last4 = last4;
  return bill;
}

/** A payment, a bill or a reason to ignore, from one mail. Mails from senders not in MAIL_SENDERS are never read. */
export function parseMail(mail: MailIn): MailParse {
  const sender = senderOf(mail.from);
  if (!sender) return { kind: 'ignore', reason: 'unknown-sender' };
  const subject = mail.subject.replace(/\s+/g, ' ').trim();
  const body = cleanBody(mail.text);
  if (OTP.test(subject)) return { kind: 'ignore', reason: 'otp' };
  if (FAILED.test(subject)) return { kind: 'ignore', reason: 'failed' };
  if (KYC.test(subject)) return { kind: 'ignore', reason: 'kyc' };

  // a statement or bill with an amount due and a date is a bill, never a payment
  if (/\bstatement\b|\bbill\b/i.test(`${subject} ${body}`)) {
    const bill = readBill(sender, subject, body);
    if (bill) return { kind: 'bill', bill };
    if (STATEMENT.test(subject) || STATEMENT.test(body)) return { kind: 'ignore', reason: 'statement' };
  }
  if (OFFER.test(subject) && !/\b(?:debited|credited|spent|alert|transaction|refund)\b/i.test(subject))
    return { kind: 'ignore', reason: 'offer' };

  const sentences = sentencesOf(body);
  const i = sentences.findIndex(
    (s) => hasAmount(s) && mailDirection(s) && !/^\s*(?:avl|available)\b/i.test(s),
  );
  if (i < 0) {
    const all = `${subject}\n${body}`;
    if (FAILED.test(all)) return { kind: 'ignore', reason: 'failed' };
    if (OTP.test(all)) return { kind: 'ignore', reason: 'otp' };
    if (KYC.test(all)) return { kind: 'ignore', reason: 'kyc' };
    if (/\b(?:available|avl\.?) bal(?:ance)?\b/i.test(all)) return { kind: 'ignore', reason: 'balance' };
    if (OFFER.test(all)) return { kind: 'ignore', reason: 'offer' };
    return { kind: 'ignore', reason: 'no-payment' };
  }
  const first = sentences[i]!;
  if (OTP.test(first)) return { kind: 'ignore', reason: 'otp' };
  if (FAILED.test(first)) return { kind: 'ignore', reason: 'failed' };
  if (OFFER.test(first) && !/\b(?:debited|credited|spent)\b/i.test(first))
    return { kind: 'ignore', reason: 'offer' };
  // the next sentences often carry the merchant, the reference or the time
  const extra = sentences
    .slice(i + 1, i + 4)
    .filter(
      (s) =>
        !hasAmount(s) &&
        !/\bbal(?:ance)?\b|\blimit\b/i.test(s) &&
        /\b(?:ref|reference|rrn|utr|upi|info|merchant|txn|transaction|date|time|at|debited|credited|from|to)\b/i.test(
          s,
        ),
    );
  const alert = [first, ...extra].join(' ');

  const amountMinor = amountOf(first) ?? amountOf(alert);
  const direction = mailDirection(first);
  if (!amountMinor || !direction) return { kind: 'ignore', reason: 'no-payment' };
  const rawMerchant = mailPayee(alert, direction) || payeeOf(alert, direction);
  let { merchant, category } = cleanMerchant(rawMerchant);
  const refund = direction === 'credit' && REFUND.test(alert);
  if (refund) category = 'refunds';
  else if (direction === 'credit' && /\bsalary\b/i.test(alert)) category = 'salary';
  else if (direction === 'credit') category = null;
  if (/\bcredit card\b/i.test(alert) && /\bpayment\b/i.test(alert) && direction === 'credit' && !refund) {
    merchant = 'Card bill payment';
    category = null;
  }
  const app = sender.kind === 'app';
  const payment: ParsedMessage & { occurredAt?: string } = {
    amountMinor,
    direction,
    rawMerchant,
    merchant,
    category,
    last4: last4Of(alert),
    refNo: refOf(alert) ?? mailRef(alert),
    institution: sender.institution,
    accountKind: app
      ? 'upi'
      : (/\bcard\b/i.test(alert) && !/\bdebit card\b/i.test(alert)) || sender.kind === 'card'
        ? 'card'
        : 'bank',
    occurredAt: occurredAtOf(alert, body, mail.at),
  };
  if (refund) payment.refund = true;
  return { kind: 'payment', payment };
}
