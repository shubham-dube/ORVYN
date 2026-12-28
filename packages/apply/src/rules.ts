import { APPLY_PLATFORMS, type ApplyPlatform, type ApplyRule, type ApplySettings } from '@orvyn/contracts';

/** What the server knows when it decides whether an application may be sent without me (spec 0036, the 8 rules). */
export interface SendFacts {
  platform: ApplyPlatform;
  /** required fields still empty, or the site shows an error */
  empty: number;
  errors: number;
  /** answers with no source */
  sourceless: number;
  /** an agreement without my standing answer, or a "no AI" promise */
  legal: boolean;
  promise: boolean;
  duplicate: string | null;
  /** certainly the last page, with one certain Submit */
  certain: boolean;
  /** the button was found by looking, not by its words */
  guess?: boolean;
  aiShort: number;
  aiLong: number;
  /** clean ones in a row on this platform */
  streak: number;
  sentToday: number;
  sentToCompany: number;
  /** 0–23, on my clock */
  hour: number;
}

export function hoursOk(h: ApplySettings['hours'], hour: number): boolean {
  if (!h) return true;
  return h.from < h.to ? hour >= h.from && hour < h.to : hour >= h.from || hour < h.to;
}

/** Limits that hold whoever pressed Submit; and what may never be sent. */
export function mayNever(f: SendFacts): string | null {
  if (f.empty) return `${f.empty} required answer${f.empty > 1 ? 's are' : ' is'} still empty`;
  if (f.errors) return 'The site shows an error';
  if (!f.certain) return 'It is not certain which button sends it';
  return null;
}

export function sendRules(f: SendFacts, s: ApplySettings): ApplyRule[] {
  const name = APPLY_PLATFORMS[f.platform];
  const ai =
    s.aiUnread === 'any' ? true : s.aiUnread === 'short' ? f.aiLong === 0 : f.aiLong + f.aiShort === 0;
  const aiN = f.aiLong + f.aiShort;
  return [
    {
      key: 'complete',
      ok: !f.empty && !f.errors,
      text: f.empty
        ? 'A required answer is empty'
        : f.errors
          ? 'The site shows an error'
          : 'Every required field is filled',
      mine: false,
    },
    {
      key: 'sources',
      ok: !f.sourceless,
      text: f.sourceless ? 'An answer has no source' : 'Every answer has a source',
      mine: false,
    },
    {
      key: 'legal',
      ok: !f.legal && !f.promise,
      text: f.promise
        ? 'It asks for a promise about AI'
        : f.legal
          ? 'It has an agreement you answer yourself'
          : 'No agreement that is yours to give',
      mine: false,
    },
    {
      key: 'duplicate',
      ok: !f.duplicate,
      text: f.duplicate ?? 'You have not applied here before',
      mine: false,
    },
    {
      key: 'last',
      ok: f.certain && !f.guess,
      text: !f.certain
        ? 'It is not certain that this is the last page'
        : f.guess
          ? 'Its Submit has unusual words, so it waits for you'
          : 'It is the last page, with one Submit',
      mine: false,
    },
    {
      key: 'ai',
      ok: ai,
      text: ai
        ? aiN
          ? 'AI’s answers are of a kind you let through'
          : 'AI wrote nothing here'
        : f.aiLong
          ? `AI wrote ${f.aiLong} long answer${f.aiLong > 1 ? 's' : ''} you haven’t read`
          : `AI wrote ${f.aiShort} short answer${f.aiShort > 1 ? 's' : ''} you haven’t read`,
      mine: true,
    },
    {
      key: 'platform',
      ok: s.auto[f.platform] === true,
      text: s.auto[f.platform]
        ? `${name} may send by itself`
        : `${name} is off: ${Math.min(f.streak, s.trust)} of ${s.trust} clean`,
      mine: true,
    },
    {
      key: 'limits',
      ok: f.sentToday < s.perDay && f.sentToCompany < s.perCompany && hoursOk(s.hours, f.hour),
      text:
        f.sentToday >= s.perDay
          ? `Today’s ${s.perDay} are sent`
          : f.sentToCompany >= s.perCompany
            ? `${s.perCompany} sent to this employer today`
            : hoursOk(s.hours, f.hour)
              ? 'Within your limits'
              : 'Outside your hours',
      mine: true,
    },
  ];
}

/** Sent by itself only when the mode says so and every rule passes. */
export const mayAuto = (rules: ApplyRule[], s: ApplySettings) =>
  s.mode === 'auto' && rules.every((r) => r.ok);
