/**
 * Sharing card details (spec 0034 §4, ADR-0025): the text of one message for one card or several. The person picks
 * what goes. Name, number and valid till are on at first; CVV and the back photo are off and warn; the PIN is never
 * offered. Built on the device after unlocking; nothing here reaches the server. The phone has a Dart copy.
 */

export const SHARE_PARTS = ['name', 'number', 'expiry', 'front', 'cvv', 'back'] as const;
export type SharePart = (typeof SHARE_PARTS)[number];
export type SharePick = Record<SharePart, boolean>;

/** what goes at first */
export const SHARE_DEFAULT: SharePick = {
  name: true,
  number: true,
  expiry: true,
  front: true,
  cvv: false,
  back: false,
};

/** the parts that warn when turned on */
export const SHARE_RISKY: SharePart[] = ['cvv', 'back'];

export const SHARE_LABEL: Record<SharePart, string> = {
  name: 'Name on card',
  number: 'Card number',
  expiry: 'Valid till',
  front: 'Front photo',
  cvv: 'CVV',
  back: 'Back photo',
};

export interface ShareCard {
  /** what the person calls it ("Yarra card") */
  title: string;
  network?: string | null;
  holder?: string;
  number?: string;
  expiry?: string;
  cvv?: string;
}

const NETWORK: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  rupay: 'RuPay',
  amex: 'Amex',
  diners: 'Diners',
};

/** "4111 1111 1111 1111"; an Amex as 4-6-5. */
export function groupNumber(n: string): string {
  const d = n.replace(/\D/g, '');
  if (d.length === 15) return `${d.slice(0, 4)} ${d.slice(4, 10)} ${d.slice(10)}`;
  return d.replace(/(.{4})(?=.)/g, '$1 ');
}

/** The message: each card's title, then only the chosen lines. The PIN is never in it. */
export function cardMessage(cards: ShareCard[], pick: SharePick): string {
  return cards
    .map((c) => {
      const lines = [c.network && NETWORK[c.network] ? `${c.title} · ${NETWORK[c.network]}` : c.title];
      if (pick.name && c.holder) lines.push(`Name: ${c.holder}`);
      if (pick.number && c.number) lines.push(`Number: ${groupNumber(c.number)}`);
      if (pick.expiry && c.expiry) lines.push(`Valid till: ${c.expiry}`);
      if (pick.cvv && c.cvv) lines.push(`CVV: ${c.cvv}`);
      return lines.join('\n');
    })
    .join('\n\n');
}
