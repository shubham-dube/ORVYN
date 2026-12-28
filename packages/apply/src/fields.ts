import type { ApplyField, ApplyLegal, ApplyPrefs } from '@orvyn/contracts';
import { bestOption, COUNTRIES, declineIn, isoOf, landOf, norm } from './text';

/** A question keeps this key on every page and in every later application. */
export const answerKey = (label: string) => norm(label).slice(0, 300);
export const fieldKey = (f: Pick<ApplyField, 'label' | 'type'>) => `${answerKey(f.label)}|${f.type}`;

/** "What is your First Name? *" → "First Name" */
export const plainLabel = (label: string) =>
  label
    .replace(
      /^(what('?s| is| are) (your|the best)|your|please (enter|provide|share|add|select|state)( your)?|kindly (enter|provide|share) your|enter your)\s+/i,
      '',
    )
    .replace(/\s*\((optional|required)\)\s*$/i, '')
    .replace(/[?:.*\s]+$/, '')
    .trim();

const RULES: [RegExp, string | null][] = [
  [/^(legal )?(first|given) name(\(s\))?( |$)|^first$/i, 'first_name'],
  [/^middle name/i, null],
  [/^(legal )?(last|family) name( |$)|^surname|^last$/i, 'last_name'],
  [/^preferred (first )?name$/i, 'first_name'],
  [/^(full |legal |full legal |your |candidate )?name( \(as .*\))?$/i, 'full_name'],
  [/^(personal |primary |work )?e-?mail( (address|id))?$/i, 'email'],
  [/^(confirm|re-?enter|verify)( your)? e-?mail( address)?$/i, 'email'],
  [/^phone (device )?type$/i, 'phone_type'],
  [/^country (\/ territory )?phone code$|^(country|dial(ling)?) code$/i, 'phone_country'],
  [/^phone extension/i, null],
  [
    /^(primary |contact )?(phone|mobile|telephone|cell|contact|whatsapp)( (phone|number|no))*( \(.*\))?$/i,
    'phone',
  ],
  [/linked ?in/i, 'linkedin'],
  [/git ?hub/i, 'github'],
  [/leet ?code/i, 'leetcode'],
  [/^twitter|^x (profile|url)/i, 'twitter'],
  [/^(portfolio|website|personal (web)?site|other website|blog)/i, 'website'],
  [/^address( line)? ?1$|^street( address)?$|^(home |current |mailing )?address$/i, 'address_line1'],
  [/^post ?code\b|^(postal|zip|pin) ?(\/ ?(postal|zip) ?)?code|^pincode/i, 'postal_code'],
  [/^(state|province)( ?\/ ?(state|province|region))?$/i, 'state'],
  [
    /^(current )?(location|city|town)( ?\(.*\))?$|^(city|town)|^where are you (currently )?(based|located)|^current city|^location ?\/ ?city/i,
    'city',
  ],
  [/^country( of residence)?$|^country ?\/ ?(territory|region)$|^country where you/i, 'country'],
  [
    /^(current|most recent|present) (company|employer|organi[sz]ation)( name)?$|^company$/i,
    'current_company',
  ],
  [/^(current|most recent|present) (job )?(title|role|designation)$/i, 'current_title'],
  [/^(school|university|college|institution|institute)( name)?$|^school or university$/i, 'university'],
  [/^(highest )?(degree|qualification)( type)?$/i, 'highest_degree'],
  [/^(discipline|major|field of study|branch|speciali[sz]ation)$/i, 'field_of_study'],
  [/^(overall )?(result \()?(gpa|cgpa)\b|^current (gpa|cgpa)/i, 'gpa'],
  [/^(expected )?(graduation|passing|passout) (year|date)|^year of (graduation|passing)/i, 'graduation_year'],
  [/^date of birth|^dob$|^birth ?date/i, 'date_of_birth'],
  [/^nationality|^citizenship$/i, 'nationality'],
];
/** Which of my details a label asks for: a key, null = leave it (known, never mine), undefined = no rule. */
export function factKeyFor(label: string): string | null | undefined {
  const l = plainLabel(label);
  return RULES.find(([re]) => re.test(l))?.[1];
}

// ------------------------------------------------------------------ agreements and promises

const LEGAL: [ApplyLegal, RegExp][] = [
  ['arbitration', /arbitrat|class[- ]action|jury trial|waive\w* (my |any |the )?right/i],
  [
    'background',
    /background (check|screen|investigation|verification)|criminal (record|history|background)|credit (check|report|history)|drug (test|screen)|consumer report|employment verification|reference check/i,
  ],
  ['covenant', /non-?compete|non-?solicit|restrictive covenant|non-?disclosure|\bnda\b/i],
  [
    'marketing',
    /text messages?|\bsms\b|whatsapp (updates|messages)|marketing|newsletter|talent (community|pool|network)|future (job|opportunit|role|opening)|other (roles|positions|opportunit)/i,
  ],
  [
    'terms',
    /terms (and|&) conditions|terms of (use|service)|candidate (terms|agreement)|user agreement|code of conduct/i,
  ],
  [
    'privacy',
    /privacy|personal (data|information)|data (protection|processing|retention)|gdpr|process(ing)? (of )?my|\b(true|accurate|complete and correct)\b|certify|falsif|misrepresent/i,
  ],
];
const ASKS_YES =
  /\b(i|we) (hereby )?(acknowledge|agree|consent|confirm|certify|accept|understand|have read|have reviewed|authori[sz]e|declare)|\b(do|by|please) (you )?(agree|consent|accept|acknowledg|submitting|checking|confirm|certify)|privacy (policy|notice)|terms (and|&) conditions|consent/i;

/** The most binding agreement a tick or a choice would give, or null when it asks for none. */
export function legalKind(f: Pick<ApplyField, 'label' | 'type' | 'options'>): ApplyLegal | null {
  if (!['checkbox', 'radio', 'select', 'multi'].includes(f.type)) return null;
  const words = [f.label, ...f.options.slice(0, 4)].join(' ');
  const strong = LEGAL.slice(0, 3).find(([, re]) => re.test(words))?.[0];
  if (strong) return strong;
  if (f.type !== 'checkbox' && !ASKS_YES.test(words)) return null;
  return LEGAL.find(([, re]) => re.test(words))?.[0] ?? null;
}
/** The option that gives an agreement, when it is plain which one. */
export const yesIn = (options: string[]): string | null =>
  options.length === 1
    ? options[0]!
    : (options.find((o) =>
        /^(yes|i (agree|accept|consent|acknowledge|confirm|certify)|agree|accept|acknowledged?|confirm(ed)?)\b/i.test(
          o,
        ),
      ) ?? null);

const NO_AI =
  /((did|have|do|will|would) (not|n.t) (use|used|using|rely|be using)|without (the )?(use|using|help|assistance)|not (been )?(written|generated|created|assisted|produced)|refrain from|free (of|from)|no use of|prohibit|not permitted|own (words|work)).{0,80}\b(ai|artificial intelligence|chat ?gpt|llms?|language models?|generative)\b|\b(ai|artificial intelligence|chat ?gpt|llms?|generative ai)\b.{0,80}\b(not (be )?(used|permitted|allowed|accepted)|prohibited|is not|disqualif)|(my|your|in (my|your)) own (words|work)\b.{0,60}(confirm|certify|promise|agree)|(confirm|certify|promise|agree).{0,80}\bown (words|work)\b/i;
/** A form that asks me to promise that no AI wrote my words. That promise is never given for me (spec 0036). */
export const asksNoAi = (text: string) => NO_AI.test(text);
/** One question that wants my own hand ("Write it yourself, in your own words"): it is left to me. */
export const asksMyself = (label: string) =>
  /\b(write|written|answer(ed)?|word) (it |this |these |them )?(all |entirely |completely )?(by )?yourself\b/i.test(
    label,
  );
/** A promise like that on something I tick, choose or sign; the same words in a heading only stop drafting. */
export const isPromise = (f: Pick<ApplyField, 'label' | 'options'>) =>
  // "How do you use AI tools today?" asks about my work, it wants no promise
  /\b(how|which|what|describes?)\b.{0,60}\b(use|using|usage|experience|familiar\w*)\b/i.test(f.label) &&
  !/(this|your) (application|answer|response|form)/i.test(f.label)
    ? false
    : asksNoAi([f.label, ...f.options.slice(0, 6)].join(' '));

const LAKH = /\blpa\b|lakh|lac\b/i;
/** The range of a list like "< 10 LPA, 10 - 15 LPA, 35+ LPA" that holds this many lakhs; where two meet, the higher. */
export function lakhIn(n: number, options: string[]): string | null {
  const hits = options.flatMap((o) => {
    if (!LAKH.test(o)) return [];
    const [a, b] = (o.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    if (a === undefined) return [];
    const [lo, hi] =
      b !== undefined
        ? [a, b]
        : /<|less|below|under|up to/i.test(o)
          ? [0, a]
          : /\+|>|more|above|over/i.test(o)
            ? [a, Infinity]
            : [a, a];
    return lo <= n && n <= hi ? [{ o, lo }] : [];
  });
  return hits.sort((x, y) => y.lo - x.lo)[0]?.o ?? null;
}

const EEO: [RegExp, keyof NonNullable<ApplyPrefs['about']>][] = [
  [/\bgender\b|\bsex\b|transgender/i, 'gender'],
  [/\brace\b|ethnic|hispanic|latin[oax]/i, 'race'],
  [/veteran|military/i, 'veteran'],
  [/disabilit/i, 'disability'],
  [/sexual orientation|lgbt/i, 'orientation'],
  [/pronouns?/i, 'pronouns'],
];

// ------------------------------------------------------------------ my preferences

export interface Known {
  facts: Record<string, string>;
  prefs: ApplyPrefs;
  /** employers I have worked for */
  employers: string[];
  job: { company: string; role: string; country: string };
}
export type Ruled =
  | { value: string; source: 'fact' | 'pref' | 'rule'; from: string }
  | { decline: true; from: string }
  | { ask: string }
  /** known, and it may stay empty */
  | { leave: true };

const YES_NO = (f: ApplyField) =>
  f.options.length > 0 && f.options.some((o) => /^yes\b/i.test(o)) && f.options.some((o) => /^no\b/i.test(o));
const yn = (f: ApplyField, yes: boolean) =>
  f.options.length
    ? (f.options.find((o) => (yes ? /^yes\b/i : /^no\b/i).test(o)) ?? null)
    : yes
      ? 'Yes'
      : 'No';
const say = (f: ApplyField, v: string): string | null =>
  f.options.length
    ? bestOption(v, f.options)
    : f.type === 'number'
      ? (v.match(/\d[\d,.]*/)?.[0]?.replace(/,/g, '') ?? null)
      : v;

/**
 * What the rules alone can answer (steps 1 and 2 of the spec): my details, then my preferences. `null` = no rule knows;
 * the answer bank and AI are asked next.
 */
export function byRules(f: ApplyField, k: Known): Ruled | null {
  const label = plainLabel(f.label);
  const words = f.label;
  const optional = !f.required;

  // where I would work in this job is where the job is, not where I live
  if (/countr(y|ies).{0,60}\b(anticipate|expect|intend|plan)\w*.{0,20}\bwork/i.test(label) && k.job.country) {
    const land = COUNTRIES[k.job.country];
    const said =
      land &&
      (f.options.length
        ? (bestOption(land, f.options) ??
          { US: ['US', 'USA', 'U.S.'], GB: ['UK', 'GB'], AE: ['UAE'] }[k.job.country]
            ?.map((x) => bestOption(x, f.options))
            .find(Boolean))
        : land);
    if (said) return { value: said, source: 'pref', from: 'Where the job is' };
  }
  const key = factKeyFor(f.label);
  if (key !== undefined && f.type !== 'checkbox' && f.type !== 'multi') {
    const v = key && k.facts[key];
    if (v) {
      const said = say(f, v);
      if (said) return { value: said, source: 'fact', from: 'My details' };
      // a list opened later has no options yet: the page looks for the value there
      if (!f.options.length) return { value: v, source: 'fact', from: 'My details' };
      // a school or a field of study that the list does not have
      const other = /university|field_of_study/.test(key!)
        ? f.options.find((o) => /^\W*(\d+\W+)?other\b|not (listed|in (the|this) list)/i.test(o))
        : undefined;
      if (other) return { value: other, source: 'fact', from: 'Yours is not in the list' };
      // only the start of a long list was read: the page searches the rest
      if (/university|city|field_of_study/.test(key!) && (f.widget === 'combo' || f.options.length >= 50))
        return { value: v, source: 'fact', from: 'My details' };
      return null;
    }
    return optional ? { leave: true } : null;
  }
  const about = EEO.find(([re]) => re.test(label));
  if (about && !/authori[sz]|sponsor|experience/i.test(label)) {
    const mine = k.prefs.about[about[1]];
    const said = mine && (f.options.length ? bestOption(mine, f.options) : mine);
    if (said) return { value: said, source: 'pref', from: 'Preference' };
    if (f.options.length && !declineIn(f.options))
      return optional ? { leave: true } : { ask: 'It has no “prefer not to say”' };
    return f.options.length || f.type === 'select'
      ? { decline: true, from: 'Preference: prefer not to say' }
      : optional
        ? { leave: true }
        : { ask: 'You prefer not to say, and this must be answered' };
  }
  if (
    /(how|where) did you (first )?(hear|learn|find|(get|come) to know)|source of (application|referral)|referral source|how you heard/i.test(
      label,
    )
  ) {
    if (!f.options.length)
      return k.prefs.heard ? { value: k.prefs.heard, source: 'pref', from: 'Preference' } : null;
    const hit =
      bestOption(k.prefs.heard, f.options) ??
      [
        /company.*(web)?site|careers? (page|site|website)|^our (web)?site|\bwebsite$/i,
        /job board|job site|online job/i,
        /internet|online|web search|google/i,
        /^other/i,
      ]
        .map((re) => f.options.find((o) => re.test(o)))
        .find(Boolean);
    if (hit) return { value: hit, source: 'pref', from: 'Preference' };
  }
  const pay =
    /(expected|desired|target|minimum).{0,20}(salary|compensation|ctc|pay|package)|(salary|compensation|ctc|pay).{0,20}(expectation|requirement|expected)|\bsalaris(range|indicatie|wens|verwachting\w*)?\b|gehalts?(vorstellung|wunsch|erwartung)\w*|prétentions? salariale|pretensión salarial/i;
  if (pay.test(label) && (!f.options.length || f.options.some((o) => LAKH.test(o)))) {
    const p =
      k.prefs.pay.find((x) => x.country === k.job.country) ??
      (k.job.country ? k.prefs.pay.find((x) => x.country === '*') : undefined);
    if (p && f.options.length) {
      const hit = p.amount !== null && p.country === 'IN' ? lakhIn(p.amount / 100_000, f.options) : null;
      if (hit) return { value: hit, source: 'pref', from: 'Preference: jobs in India' };
    } else if (p) {
      const digits = f.type === 'number' || /number(s)? only|numeric|in (numbers|digits)/i.test(words);
      if (!digits)
        return {
          value: p.text,
          source: 'pref',
          from: `Preference: ${p.country === '*' ? 'other countries' : `jobs in ${COUNTRIES[p.country] ?? p.country}`}`,
        };
      // lakhs, thousands, a month: a bare number is only right when the box means a year in whole units
      if (p.amount !== null && !/lakh|lpa|\bk\b|thousand|month|hour|week|\bdays?\b/i.test(words))
        return { value: String(p.amount), source: 'pref', from: 'Preference' };
    }
    return optional ? { leave: true } : { ask: 'No pay is set for this country' };
  }
  if (
    !/\b(month|year)$/i.test(label) &&
    (/notice period/i.test(label) ||
      /^(how soon|when) can you (join|start)|^(earliest |available )?(start|joining) date/i.test(label))
  ) {
    if (k.prefs.notice && f.type !== 'date') {
      const said = say(f, k.prefs.notice);
      if (said && !(f.type === 'number' && !/day/i.test(words + k.prefs.notice)))
        return { value: said, source: 'pref', from: 'Preference' };
    }
    return null;
  }
  const land = landOf(label, isoOf(k.facts.country ?? '')) || k.job.country;
  if (
    /sponsor(ship)?|visa support|immigration support|(support|assist\w*|help).{0,30}\b(work (authori[sz]ation|permit)|visa|immigration)/i.test(
      label,
    ) &&
    k.prefs.workCountries.length &&
    land
  ) {
    const needs = !k.prefs.workCountries.includes(land);
    // "Can you work without sponsorship?" asks the other way round
    const without = /without.{0,30}sponsor|not require|authori[sz]ed.{0,60}without/i.test(label);
    const said = yn(f, without ? !needs : needs);
    if (said && (YES_NO(f) || !f.options.length))
      return {
        value: said,
        source: 'pref',
        from: `Preference: ${COUNTRIES[land] ?? land}`,
      };
  }
  if (
    /(authori[sz]ed|eligible|legal(ly)? (right|entitled|allowed)|right to work|work (permit|authori[sz]ation)).{0,60}/i.test(
      label,
    ) &&
    /work/i.test(label) &&
    k.prefs.workCountries.length &&
    land
  ) {
    const said = yn(f, k.prefs.workCountries.includes(land));
    if (said && YES_NO(f))
      return {
        value: said,
        source: 'pref',
        from: `Preference: ${COUNTRIES[land] ?? land}`,
      };
  }
  if (/relocat/i.test(label) && k.prefs.relocate && !/relocation (assistance|support|package)/i.test(label)) {
    if (YES_NO(f)) {
      const said = /^(yes|no)\b/i.exec(k.prefs.relocate)?.[1];
      const o = said && yn(f, /yes/i.test(said));
      if (o) return { value: o, source: 'pref', from: 'Preference' };
    } else if (!f.options.length && f.type !== 'number')
      return { value: k.prefs.relocate, source: 'pref', from: 'Preference' };
  }
  // "Have you worked for <this employer> before?", from my own work history
  if (
    YES_NO(f) &&
    k.job.company &&
    k.employers.length &&
    /\b(work(ed|ing)?|employed|contract(ed|or))\b.{0,50}\b(for|at|by|with|here)\b/i.test(label) &&
    /\b(ever|previously|before|former|past|prior|have you)\b/i.test(label) &&
    !/\b(relative|family|friend|referr|government|competitor|experience|years?)\b/i.test(label) &&
    (norm(label).includes(norm(k.job.company)) || /\b(us|here|our company|this company)\b/i.test(label))
  ) {
    const was = k.employers.some(
      (e) => norm(e) === norm(k.job.company) || norm(e).startsWith(`${norm(k.job.company)} `),
    );
    return { value: yn(f, was)!, source: 'fact', from: 'Your work history' };
  }
  return null;
}

/** A question that wants words of mine, not a fact. */
export const isLong = (f: Pick<ApplyField, 'type' | 'label' | 'max'>) =>
  f.type === 'textarea' && !(f.max > 0 && f.max < 80);
const WORTH =
  /why|tell us|describe|what (interests|excites|motivates|makes|have you|would you)|cover letter|motivation|proud|example|how (would|did|do) you|share|anything (else|you)|about (you|yourself)|\?$/i;
/** An optional box worth a few words to be chosen; the rest of the optional ones stay empty. */
export const worthWriting = (f: Pick<ApplyField, 'type' | 'label' | 'max'>) =>
  isLong(f) && WORTH.test(plainLabel(f.label));

/** Where a resume is asked for. */
export const wantsResume = (label: string) =>
  /resume|résumé|\bcv\b|curriculum/i.test(label) ||
  /^(upload a file|select files?|attach|upload|file|)$/i.test(plainLabel(label));

/** The resume for this job: the one whose words are in the title, longest match first; else the one for everything. */
export function resumeFor<T extends { roles: string }>(resumes: T[], role: string): T | null {
  const r = ` ${norm(role)} `;
  let best: { v: T; n: number } | null = null;
  for (const v of resumes)
    for (const w of v.roles.split(',').map(norm).filter(Boolean))
      if (r.includes(` ${w}`) && w.length > (best?.n ?? 0)) best = { v, n: w.length };
  return best?.v ?? resumes.find((x) => !x.roles.trim()) ?? resumes[0] ?? null;
}
