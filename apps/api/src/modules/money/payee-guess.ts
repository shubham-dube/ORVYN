import { personKey } from '@orvyn/money';

/**
 * Before the AI is asked who a garbled payee is (spec 0035 §4), a cheap, loose test picks the people it could be. With
 * nobody close, the AI isn't asked at all; with some, it only chooses among them, and only their names are sent.
 */

/** Words a bank prints for a business, never for a person. */
const BUSINESS =
  /\b(pvt|private|ltd|limited|llp|inc|corp|co|company|enterprises?|traders?|stores?|mart|shop|services?|solutions?|technologies|tech|foods?|restaurant|cafe|hotel|hospital|clinic|pharma|medical|bank|finance|insurance|securities|broking|payments?|pay|recharge|bill|electricity|gas|water|petrol|fuel|station|agency|agencies|industries|international|india|online|retail|wholesale|supermarket|bazaar|motors|travels?|tours|academy|school|college|university|trust|foundation|society|club|gym)\b/;

/** Whether a payee looks like a person's name: 1–4 short words of letters, none of them a business word. */
export function looksLikePerson(name: string): boolean {
  const key = personKey(name);
  const words = key.split(' ').filter(Boolean);
  if (!words.length || words.length > 4) return false;
  if (words.some((w) => w.length > 16)) return false;
  if (BUSINESS.test(key)) return false;
  // at least three letters in all: "AB" alone could be anyone
  return words.join('').length >= 3;
}

function similar(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n]! / Math.max(m, n);
}

/**
 * Whether a payee could be this name at all, loosely: one long-enough word close to one of the name's words (a typo, a
 * cut-off: "RAVIKMR", "PRIYNKA"), or the letters run together close to the whole name ("RAVIKUMARS").
 */
export function couldBe(payee: string, name: string): boolean {
  const p = personKey(payee).split(' ').filter(Boolean);
  const n = personKey(name).split(' ').filter(Boolean);
  if (!p.length || !n.length) return false;
  for (const w of p) {
    if (w.length < 3) continue;
    for (const x of n) {
      if (x.length < 3) continue;
      if (x.startsWith(w) || w.startsWith(x)) return true;
      if (similar(w, x) >= 0.7) return true;
    }
  }
  return similar(p.join(''), n.join('')) >= 0.7;
}

export interface Candidate {
  id: string;
  name: string;
  aliases: string[];
}

/** The people a payee could loosely be (by their name or a learnt alias), at most `max`. */
export function candidates(
  payee: string,
  people: { id: string; name: string; aliases?: string[] | null; archived?: boolean }[],
  max = 8,
): Candidate[] {
  return people
    .filter((p) => !p.archived)
    .filter((p) => couldBe(payee, p.name) || (p.aliases ?? []).some((a) => couldBe(payee, a)))
    .slice(0, max)
    .map((p) => ({ id: p.id, name: p.name, aliases: (p.aliases ?? []).slice(-3) }));
}
