/**
 * Who a bank payment was with (spec 0035 §4): by UPI ID, then phone, then a name learnt from an earlier answer, then
 * the name itself, allowing the short forms banks print ("RAVI K", "R KUMAR", "RAVIKUMAR S"). Pure; the server asks
 * the person about any match, it never files one on its own.
 */
export interface PersonLike {
  id: string;
  name: string;
  phone?: string | null;
  upi?: string | null;
  aliases?: string[] | null;
  archived?: boolean;
}

export interface PersonMatch {
  id: string;
  by: 'upi' | 'phone' | 'alias' | 'name';
}

/** A payee as a key: lower case letters and spaces only ("RAVI K." → "ravi k"). */
export const personKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/@[a-z0-9.]+/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').slice(-10);

/** "ravi k" fits "Ravi Kumar"; "r kumar" fits it too; "ravikumar" fits it; "priya" does not. */
export function nameFits(payee: string, name: string): boolean {
  const p = personKey(payee).split(' ').filter(Boolean);
  const n = personKey(name).split(' ').filter(Boolean);
  if (!p.length || !n.length) return false;
  if (p.join('') === n.join('')) return true;
  // every word the bank printed is a whole word of the name or the first letter of one, and one is whole
  let whole = 0;
  const left = [...n];
  for (const w of p) {
    const i = left.findIndex((x) => x === w || (w.length === 1 && x.startsWith(w)));
    if (i < 0) return false;
    if (left[i] === w && w.length > 1) whole++;
    left.splice(i, 1);
  }
  return whole > 0;
}

/** The people a payee could be, best first. More than one means "which of them?". */
export function matchPeople(
  payee: { name?: string | null; upi?: string | null; phone?: string | null },
  people: PersonLike[],
): PersonMatch[] {
  const live = people.filter((p) => !p.archived);
  const upi = (payee.upi ?? '').trim().toLowerCase();
  if (upi) {
    const hit = live.filter((p) => p.upi && p.upi.trim().toLowerCase() === upi);
    if (hit.length) return hit.map((p) => ({ id: p.id, by: 'upi' as const }));
  }
  const ph = digits(payee.phone) || digits(upi.split('@')[0]);
  if (ph.length === 10) {
    const hit = live.filter((p) => digits(p.phone) === ph);
    if (hit.length) return hit.map((p) => ({ id: p.id, by: 'phone' as const }));
  }
  const key = personKey(payee.name ?? '');
  if (!key) return [];
  const alias = live.filter((p) => (p.aliases ?? []).some((a) => personKey(a) === key));
  if (alias.length) return alias.map((p) => ({ id: p.id, by: 'alias' as const }));
  return live.filter((p) => nameFits(key, p.name)).map((p) => ({ id: p.id, by: 'name' as const }));
}
