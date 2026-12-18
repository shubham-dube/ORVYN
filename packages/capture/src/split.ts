import { parseSpend } from '@orvyn/money';
import { parseTask } from '@orvyn/today-parse';
import { MONEY_CUE, type RouteContext, TODO_VERB } from './route';

/**
 * Many things at once (spec 0028 §A): "milk, eggs; call mom at 5; paid 240 lunch" → four items. Kept conservative,
 * because splitting a sentence that was one thing is worse than not splitting a list:
 *
 * 1. Long text (over 280 characters, or any line over 120) is one item — a pasted paragraph or a note.
 * 2. Lines split. A leading list marker ("- ", "* ", "• ", "1. ", "[ ] ") is dropped.
 * 3. ";" splits.
 * 4. ", " (comma + space; "1,200" never splits) splits a part only when EVERY piece stands on its own:
 *    a. each piece has its own day/time, an amount with a money word, or starts with a to-do verb
 *       ("call mom at 5, pay rent friday"); or
 *    b. each piece is a short word list entry (1–2 words, no digits, no day/time anywhere) — a shopping list
 *       ("milk, eggs, bread").
 *    Mixed pieces never split: "Dinner with Riya, Kabir at 8" stays one event; "milk, eggs tomorrow" stays one task.
 * 5. Text with a link, a question mark or a "note:"-style prefix is never split on commas.
 */
export function splitCapture(text: string, ctx: Pick<RouteContext, 'now' | 'timeZone'>): string[] {
  const t = text.trim();
  if (!t) return [];
  const lines = t.split(/\r?\n/);
  if (t.length > 280 || lines.some((l) => l.trim().length > 120)) return [t];
  const out: string[] = [];
  for (const line of lines) {
    const clean = line.replace(/^\s*(?:[-*•·]|\d{1,2}[.)]|\[[ xX]?\])\s+/, '').trim();
    if (!clean) continue;
    for (const part of clean.split(/\s*;\s*/)) {
      const p = part.trim();
      if (p) out.push(...commaSplit(p, ctx));
    }
  }
  return out.length ? out : [t];
}

const LINKISH = /https?:\/\/|www\.|\.(com|in|org|net|io)\b/i;
const PREFIXED = /^(note|idea|remember|task|todo|to-do|ask|q|find|search)\s*:/i;

function commaSplit(p: string, ctx: Pick<RouteContext, 'now' | 'timeZone'>): string[] {
  if (!p.includes(', ') || /\?/.test(p) || LINKISH.test(p) || PREFIXED.test(p)) return [p];
  const pieces = p.split(/,\s+/).map((x) => x.replace(/^(?:and|&)\s+/i, '').trim());
  if (pieces.length < 2 || pieces.some((x) => !x)) return [p];
  const standsAlone = (x: string) => {
    if (TODO_VERB.test(x)) return true;
    const task = parseTask(x, { now: ctx.now, timeZone: ctx.timeZone });
    if (task.dueAt || task.dueDate || task.rrule) return true;
    return MONEY_CUE.test(x) && !!parseSpend(x, { now: ctx.now, timeZone: ctx.timeZone });
  };
  if (pieces.every(standsAlone)) return pieces;
  const listEntry = (x: string) => /^[^\d,]+$/.test(x) && x.split(/\s+/).length <= 2;
  if (pieces.every(listEntry) && !pieces.some(standsAlone)) return pieces;
  return [p];
}
