import type { ApplyField } from '@orvyn/contracts';
import { asksNoAi } from './fields';
import type { Section } from './profile';
import { COUNTRIES, landIn, landOf, norm } from './text';

/**
 * What must be true of anybody who wants the job (spec 0036, "Obvious answers"): being willing, being of age, no rare ties,
 * the consent every application needs. Never a skill, a right to work or a number that the profile does not carry.
 */
export interface Life {
  /** where I live, ISO; '' = not known */
  home: string;
  /** where I may work without a sponsor; [] = where I live */
  lands: string[];
  job: { country: string; company: string };
  /** born, as the profile says it; '' = not known */
  born: string;
  /** a degree or work: nobody under 18 has both a finished school and a job */
  grown: boolean;
  /** worked, in years, from the dates in my profile; null = no dates */
  years: number | null;
  /** employers I applied to with ORVYN */
  applied: string[];
  employers: string[];
  name: string;
  /** days until I can start */
  notice: number | null;
  /** today, yyyy-mm-dd, on my clock */
  today: string;
}
export interface Sure {
  value: string;
  from: string;
}

/** Only I may say these, whatever the settings. */
const MUST =
  /convict|felon|misdemeano|criminal|arrest|pending charges|\bpassport (no|num)|aadhaar|\bpan\b.{0,10}(no|num|card)|\bssn\b|social security|national (id|insurance)|\btax id|bank (account|detail)|\bifsc\b|password|security clearance/i;
export const onlyMe = (label: string) => MUST.test(label) || asksNoAi(label);

/**
 * May I work or live there, am I a citizen, do I hold a licence: rules and I answer these, never AI. A wrong yes is a false
 * statement to an employer.
 */
export const aboutRight = (f: Pick<ApplyField, 'label' | 'options'>) =>
  /driv(er|ing)\W{0,3}s? licen[sc]e|\bcitizen(ship)?\b|permanent resident|green card/i.test(f.label) ||
  ((SPONSOR.test(f.label) || RIGHT.test(f.label)) && !/\b(willing|comfortable|able to) /i.test(f.label)) ||
  f.options.some((o) => /\bcitizen(ship)?\b|green card|work permit|visa sponsor/i.test(o));

/** A question about me ("Are you bound by a non-compete?"), not an agreement to give. */
export const aboutMe = (label: string) =>
  /^\W*(have|has|did|were|was) (you|any)\b|^\W*(are|do) you (now |currently |presently |already )?(subject|bound|a party|under|party|have|hold|possess|know|related|an?\b)/i.test(
    label.trim(),
  );

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The option, tick or word that says yes or no here; null = not plain. */
export function sayIn(f: Pick<ApplyField, 'type' | 'options'>, yes: boolean): string | null {
  if (f.type === 'checkbox') return yes ? 'yes' : null;
  if (['number', 'date', 'file', 'email', 'tel', 'url'].includes(f.type)) return null;
  if (!f.options.length) return yes ? 'Yes' : 'No';
  const re = yes
    ? /^(yes|yep|true|i am\b(?! not)|i do\b(?! not)|i will\b|i can\b(?!not)|i have\b(?! not| never))/i
    : /^(no\b(?! preference)|none\b|never\b|false|i am not|i do not|i don.t|i have not|i haven.t|i have never|not applicable|n\/a)/i;
  const hits = f.options.filter((o) => re.test(o.trim()));
  return hits.length === 1 ? hits[0]! : (hits.find((o) => /^(yes|no)\W*$/i.test(o.trim())) ?? null);
}

const SPONSOR =
  /sponsor|(support|assist\w*|help).{0,30}\b(work (authori[sz]ation|permit)|visa|immigration)|(require|need).{0,30}\b(work permit|authori[sz]ation)\b|visa (support|status|required)|immigration support|require.{0,20}\bvisa\b/i;
const RIGHT =
  /(authori[sz]ed|authori[sz]ation|eligible|legally|entitled|right|permit(ted)?|allowed|unrestricted).{0,60}\bwork|\bwork (permit|authori[sz]ation)|right to work/i;
const WILL =
  /\b(willing|able|open|comfortable|happy|okay|ok|available|ready|prepared|flexible|agreeable|interested|can you|would you|will you|do you agree|are you fine|does this (work|suit)|acceptable|align(s|ed)?|commit)\b/i;
const TOPIC =
  /on-?site|in[- ](the |our |an )?(office|person)|hybrid|commut|relocat|travel|shift|weekend|overtime|night|rotation(al)?|on-?call|remote(ly)?|work (from|at|out of)|time ?zone|overlap|working hours|full[- ]time|part[- ]time|contract|fixed[- ]term|salary|compensation|\bpay\b|budget|\brange\b|stipend|\bstart\b|\bjoin\b|immediate|background|drug (test|screen)|assessment|coding (test|challenge)|interview|reference|notice|this (role|position|job|opportunity)|contact(ed)?/i;
const AGAINST =
  /\b(unable|unwilling|cannot|can.t|not (be )?(able|willing)|without|prevent|restrict|limit(ation|ed)?|object|except|unless|concern)/i;
const TIES =
  /\brelative|family member|relat(ed|ion(ship)?) (to|with)|(spouse|friend|partner).{0,40}(work|employ)|conflicts? of interest|politically exposed|(government|public) (official|office|employee|servant)|(relative|anyone|someone|anybody).{0,30}(who )?(work|employ)/i;
const BOUND =
  /non-?compete|non-?solicit|restrictive (covenant|agreement)|(agreement|contract|obligation)s?.{0,80}(prevent|restrict|limit|prohibit|affect|interfere|conflict)|(bound by|subject to|party to).{0,60}(agreement|restriction|covenant|contract)/i;

const days = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A date the way this box wants it. */
export function dateFor(f: Pick<ApplyField, 'type' | 'label'>, iso: string): string {
  const [y, m, d] = iso.split('-') as [string, string, string];
  if (f.type === 'date') return iso;
  if (/m{1,2}[/.-]d{1,2}[/.-]y{2,4}/i.test(f.label)) return `${m}/${d}/${y}`;
  if (/d{1,2}([/.-])m{1,2}[/.-]y{2,4}/i.test(f.label)) return `${d}/${m}/${y}`;
  return iso;
}

/** The option that holds this many years ("1-3 years", "Less than 1 year", "5+"). */
export function yearsIn(n: number, options: string[]): string | null {
  const hits = options.flatMap((o) => {
    if (/^\W*(none|no (prior )?experience|fresher)/i.test(o)) return n < 0.5 ? [{ o, w: 0 }] : [];
    const [a, b] = (o.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    if (a === undefined) return [];
    const [lo, hi] =
      b !== undefined
        ? [a, b]
        : /<|less|below|under|up to/i.test(o)
          ? [0, a]
          : /\+|>|more|above|over|at least/i.test(o)
            ? [a, Infinity]
            : [a, a + 1];
    return lo <= n && n <= hi ? [{ o, w: hi - lo }] : [];
  });
  // where two ranges meet at my number, the lower one claims less
  return hits.sort((x, y) => x.w - y.w)[0]?.o ?? null;
}

const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const AT = `(?:(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?,? ?'?|(\\d{1,2})/)?(20\\d\\d|19\\d\\d))`;
const RANGE = new RegExp(
  `${AT}\\s*(?:–|—|-|to|until)\\s*(?:${AT}|(present|now|ongoing|current|today|till date))`,
  'gi',
);
/** When the job I have now (or had last) began and ended; `to` null = it goes on. */
export function lastJob(sections: Section[]): { from: [string, string]; to: [string, string] | null } | null {
  const full = (m?: string) => (m ? (LONG[MON.indexOf(m.slice(0, 3).toLowerCase())] ?? '') : '');
  for (const s of sections) {
    if (s.careful || !/experience|employment|internship|work history/i.test(`${s.path} ${s.title}`)) continue;
    if (/education|project|volunteer/i.test(s.title)) continue;
    const m = [...`${s.title}\n${s.text.slice(0, 500)}`.matchAll(RANGE)][0];
    if (!m) continue;
    const month = (word?: string, num?: string) => full(word) || (num ? (LONG[Number(num) - 1] ?? '') : '');
    return { from: [month(m[1], m[2]), m[3]!], to: m[7] ? null : [month(m[4], m[5]), m[6]!] };
  }
  return null;
}
const LONG = 'January February March April May June July August September October November December'.split(
  ' ',
);
/** "Start date month", "End date year": of the job when my employer is asked for on the same page, else of no known thing. */
export const datePart = (label: string): { end: boolean; year: boolean } | null => {
  const m = /^(start|end|from|to)( date)?[ -]*(month|year)\W*$/i.exec(label.trim());
  return m ? { end: /end|to/i.test(m[1]!), year: /year/i.test(m[3]!) } : null;
};

/** Years worked, from the dates under my jobs; the same month at two employers counts once. */
export function workedYears(sections: Section[], today: string): number | null {
  const months = new Set<number>();
  let any = false;
  const [ty, tm] = today.split('-').map(Number) as [number, number];
  for (const s of sections) {
    if (s.careful || !/experience|employment|internship|work history/i.test(`${s.path} ${s.title}`)) continue;
    if (/education|project|volunteer/i.test(s.title)) continue;
    const m = [...`${s.title}\n${s.text.slice(0, 500)}`.matchAll(RANGE)][0];
    if (!m) continue;
    const at = (mon?: string, num?: string, y?: string, end = false) =>
      Number(y) * 12 + (mon ? MON.indexOf(mon.toLowerCase()) : num ? Number(num) - 1 : end ? 11 : 0);
    const from = at(m[1], m[2], m[3]);
    const to = m[7] ? ty * 12 + tm - 1 : at(m[4], m[5], m[6], true);
    if (to < from || to - from > 600) continue;
    any = true;
    for (let k = from; k <= Math.min(to, ty * 12 + tm - 1); k++) months.add(k);
  }
  return any ? Math.round((months.size / 12) * 10) / 10 : null;
}

/** A question for all my years at work, not for years with one tool. */
export const allYears = (label: string) =>
  /years?/i.test(label) &&
  /experience/i.test(label) &&
  !/experience (with|in|using|on|as|of|working)\b|years? of (?!(total |overall |relevant |professional |full[- ]?time |work(ing)? |industry |related |prior )*(work )?experience)/i.test(
    label,
  );

/** What the rules can say without asking; null = no rule, AI or I must. */
export function obvious(f: ApplyField, k: Life): Sure | null {
  const label = clean(f.label);
  if (onlyMe(label) || f.type === 'file') return null;
  const give = (value: string | null, from: string): Sure | null => (value ? { value, from } : null);
  const yn = (yes: boolean, from: string) => give(sayIn(f, yes), from);
  const lands = k.lands.length ? k.lands : k.home ? [k.home] : [];
  const text = !f.options.length && ['text', 'textarea'].includes(f.type);

  // signing and dating it
  if (/\binitials\b/i.test(label) && text && k.name)
    return give(
      k.name
        .split(/\s+/)
        .map((w) => w[0])
        .join(''),
      'Your initials',
    );
  if (
    /^\W*(electronic |e-?|digital )?signature\b|sign here|type your (full |legal )*name|full name as signature/i.test(
      label,
    ) &&
    text &&
    k.name
  )
    return give(k.name, 'Your name, to sign');
  if (
    /^(today.?s |current |signature )?date( signed| of signature)?\b(?!.*(birth|start|avail|grad|join))/i.test(
      label,
    ) &&
    (text || f.type === 'date')
  )
    return give(dateFor(f, k.today), 'Today');

  // of age
  if (
    /\b(18|eighteen)\b.{0,25}(years|older|of age|or over|or above|\+)|(over|above|least|age of).{0,12}\b(18|eighteen)\b|legal (working )?age/i.test(
      label,
    )
  ) {
    const y = /\b(19|20)\d\d\b/.exec(k.born)?.[0];
    if (y && Number(k.today.slice(0, 4)) - Number(y) < 19) return null;
    if (y || k.grown)
      return yn(
        !/\b(under|below|younger)\b/i.test(label),
        y ? 'From your date of birth' : 'From your education and work',
      );
    return null;
  }

  if (/^\W*if (yes|so|you|applicable|other|not)\b|please (explain|specify|elaborate) if/i.test(label))
    return f.required && text ? give('N/A', 'Nothing to explain') : null;
  // may I work there: my own country yes, another one no, and never a yes that is not so
  if (SPONSOR.test(label) || RIGHT.test(label)) {
    const land = landOf(label, k.home) || k.job.country;
    if (!land || !lands.length) return null;
    const may = lands.includes(land);
    const where = COUNTRIES[land] ?? land;
    const from = k.lands.length ? `Your countries: ${where}` : `You live in ${COUNTRIES[k.home] ?? k.home}`;
    const both = SPONSOR.test(label);
    const without = /without.{0,40}(sponsor|visa)|not (require|need)/i.test(label);
    const plain = sayIn(f, both && !without ? !may : may);
    // a citizen or not is more than where I live
    if (plain && /citizen|permanent resident|green card/i.test(label)) return null;
    if (plain || !f.options.length) return give(plain, from);
    // "EU citizenship / a work permit / I need sponsorship": what I lack is never chosen
    const needy = f.options.filter(
      (o) => /sponsor|need|require|\bno\b/i.test(o) && !/(not|n.t|no) (need|require)|without/i.test(o),
    );
    return !may && needy.length === 1 ? give(needy[0]!, from) : null;
  }

  // rare ties
  if (TIES.test(label) && !/willing|able to|agree/i.test(label)) return yn(false, 'Assumed: no such tie');
  if (BOUND.test(label) && aboutMe(label)) return yn(false, 'Assumed: nothing holds you back');
  const them =
    /\b(us|here|our (company|organi[sz]ation|team|group)|(this|the) (company|organi[sz]ation|employer|firm)|any of (its|our)|subsidiar|affiliate)/i.test(
      label,
    ) ||
    (!!k.job.company && ` ${norm(label)} `.includes(` ${norm(k.job.company)} `));
  if (
    them &&
    /\b(ever|previously|before|past|prior|already|have you|did you)\b/i.test(label) &&
    aboutMe(label)
  ) {
    const same = (e: string) =>
      !!k.job.company && (norm(e) === norm(k.job.company) || norm(e).startsWith(`${norm(k.job.company)} `));
    if (/\b(appl(y|ied)|interview(ed)?)\b/i.test(label))
      return yn(k.applied.some(same), 'From what ORVYN sent');
    if (/\b(work(ed)?|employ(ed|ee)?|contract(or|ed)?|intern(ed)?)\b/i.test(label))
      return yn(k.employers.some(same), 'From your work history');
  }
  if (
    /\b(were|have|did) (you|any(one|body)|some(one|body)).{0,30}refer(red)?\b|employee referral/i.test(
      label,
    ) &&
    !/reference/i.test(label)
  )
    return yn(false, 'Assumed: nobody referred you');

  // a school's or a job's own dates are no question about when I can start
  if (/\b(month|year)$/i.test(label.replace(/[*?:.\s]+$/, ''))) return null;
  // when I can start
  if (/\b(start|join(ing)?|availab)/i.test(label) && f.type === 'date')
    return give(
      days(k.today, k.notice ?? 30),
      k.notice === null ? 'Assumed: in a month' : 'From your notice period',
    );
  if (
    /notice period|(how soon|when|earliest).{0,30}(start|join|available)|(start|joining) date/i.test(label) &&
    text
  )
    return give(
      k.notice === null ? 'Within 30 days' : k.notice ? `In ${k.notice} days` : 'Immediately',
      k.notice === null ? 'Assumed: in a month' : 'From your notice period',
    );

  // all my years at work
  if (allYears(label) && k.years !== null && !/^\W*do you\b/i.test(label)) {
    if (f.options.length) return give(yearsIn(k.years, f.options), 'Counted from your work dates');
    if (f.type === 'number' || text) return give(String(Math.round(k.years)), 'Counted from your work dates');
  }

  // being willing is what applying means
  if (
    // a question, not a heading that happens to have such words
    (f.type === 'checkbox' || f.options.length > 0 || /\?\s*(\(.*\)|\*)?\s*$/.test(label)) &&
    WILL.test(label) &&
    TOPIC.test(label) &&
    !AGAINST.test(label) &&
    !/experience|years|fluent|proficien|skill/i.test(label)
  ) {
    // "can you work in Germany" is about a right, "will you move to Germany" is not
    if (
      /\bable\b|\bcan\b/i.test(label) &&
      landIn(label) &&
      !lands.includes(landIn(label)) &&
      !/relocat/i.test(label)
    )
      return null;
    return yn(true, 'Assumed: you want this job');
  }
  if (
    /(expected|desired|target).{0,20}(salary|compensation|ctc|pay|package)|(salary|compensation|pay).{0,20}(expectation|requirement)/i.test(
      label,
    ) &&
    text &&
    f.required &&
    !/number|numeric|digits/i.test(label)
  )
    return give(
      'Open; in line with the range for this role',
      'Assumed: no figure is set in your preferences',
    );

  // the consent every application needs
  if (
    f.required &&
    f.type === 'checkbox' &&
    /\b(i|we) (hereby )?(understand|acknowledge|agree|confirm|consent|accept|certify|declare|have read)\b/i.test(
      label,
    ) &&
    !/experience|years|citizen|degree|licen[sc]e|clearance|authori[sz]ed to work|resid|sponsor|arbitrat|waive/i.test(
      label,
    )
  )
    return yn(true, 'Assumed: you want this job');
  return null;
}
