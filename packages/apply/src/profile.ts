import { COUNTRIES, norm } from './text';

/** The master .md (spec 0036): split by heading, facts read from its "**Label:** value" lines, by rules. */
export interface Section {
  id: string;
  title: string;
  /** the headings above it */
  path: string;
  text: string;
  /** "Stretch skills": never claimed as experience */
  careful: boolean;
}
const CAREFUL =
  /stretch|use with caution|surface level|read about|actively learning|do not claim|never claim/i;
/** Notes to myself about the document, not about me. */
const NOT_ME = /changelog|how to use|variant guide|table of contents|version history/i;

export const plain = (s: string) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** A number I would only show off with is not a fact: the real one stays. */
export const honest = (s: string) =>
  s
    .replace(/\s*\(\s*brag\b[^)]*\)/gi, '')
    .replace(/\s*[·|;,(]?\s*\bbrag[- ]?safe\b:?[^·|;\n(]*(\([^)]*\))?/gi, '');

export function splitMd(md: string): Section[] {
  const out: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let cur: string[] = [];
  let fence = false;
  const flush = () => {
    const text = honest(cur.join('\n')).trim();
    cur = [];
    const titles = stack.map((s) => s.title);
    if (!text || titles.some((t) => NOT_ME.test(t))) return;
    const title = titles.at(-1) ?? '';
    out.push({
      id: `s${out.length + 1}`,
      title,
      path: titles.slice(0, -1).join(' › '),
      text,
      careful: titles.some((t) => CAREFUL.test(t)),
    });
  };
  for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!h) {
      cur.push(line);
      continue;
    }
    flush();
    const level = h[1]!.length;
    while (stack.length && stack.at(-1)!.level >= level) stack.pop();
    stack.push({ level, title: plain(h[2]!) });
  }
  flush();
  return out;
}

/** What goes to AI for writing: no phone number, address, mail address, or line about somebody else's contact. */
export const forWriting = (text: string) =>
  text
    .split('\n')
    .filter(
      (l) =>
        !/\b(alternate|emergency|father|mother|guardian|reference).{0,30}(contact|phone|number|—|:)|^\W*(phone|mobile|home address|address|date of birth|dob|passport|aadhaar|pan)\b/i.test(
          plain(l),
        ),
    )
    .join('\n')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[mail]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, (m) => (m.replace(/\D/g, '').length >= 10 ? '[phone]' : m));

export interface ReadFact {
  key: string;
  label: string;
  value: string;
  group: 'identity' | 'contact' | 'address' | 'work' | 'education' | 'links' | 'money' | 'other';
}
const LINES: [RegExp, string, string, ReadFact['group']][] = [
  [/^(full )?(legal )?name$|^full legal name$/i, 'full_name', 'Full name', 'identity'],
  [/^preferred name$/i, 'preferred_name', 'Preferred name', 'identity'],
  [/^(phone|mobile|contact)( number)?( \(.*\))?$/i, 'phone', 'Phone', 'contact'],
  [/^e-?mail( address)?( \(.*\))?$/i, 'email', 'Email', 'contact'],
  [/^(current )?location$|^based in$/i, 'location', 'Location', 'address'],
  [/^(home |permanent )?address$/i, 'home_address', 'Home address', 'address'],
  [/^linkedin/i, 'linkedin', 'LinkedIn', 'links'],
  [/^git ?hub/i, 'github', 'GitHub', 'links'],
  [/^(portfolio|website|personal site)/i, 'website', 'Portfolio', 'links'],
  [/^leet ?code/i, 'leetcode', 'LeetCode', 'links'],
  [/^(twitter|x)\b/i, 'twitter', 'X', 'links'],
  [/^notice period$/i, 'notice_period', 'Notice period', 'work'],
  [/^(date of birth|dob)$/i, 'date_of_birth', 'Date of birth', 'identity'],
  [/^(nationality|citizenship)$/i, 'nationality', 'Nationality', 'identity'],
  [/^gender$/i, 'gender', 'Gender', 'identity'],
  [/^(expected (ctc|salary)|salary expectation)$/i, 'expected_salary', 'Expected pay', 'money'],
  [/^(cgpa|gpa)$/i, 'gpa', 'CGPA', 'education'],
];
const bare = (v: string) =>
  v
    .replace(/\s*[(*].*$/, '')
    .replace(/\s*·.*$/, '')
    .trim();
const link = (v: string) => {
  const m = /(https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,}(?:\/[^\s*()]*)?)/i.exec(v);
  return m ? `https://${m[2]!.replace(/\/$/, '')}` : '';
};

export interface ReadProfile {
  sections: Section[];
  facts: ReadFact[];
  /** one key, several values: I say which is true */
  clashes: { key: string; label: string; values: string[] }[];
  employers: string[];
}

/** Reads what is written as "**Label:** value". No AI: what is copied here is exactly what the file says. */
export function readProfile(md: string): ReadProfile {
  const sections = splitMd(md);
  const seen = new Map<string, { label: string; group: ReadFact['group']; values: string[] }>();
  const add = (key: string, label: string, group: ReadFact['group'], value: string) => {
    const v = value.trim();
    if (!v || v.length > 300) return;
    const e = seen.get(key) ?? { label, group, values: [] };
    if (!e.values.some((x) => norm(x) === norm(v))) e.values.push(v);
    seen.set(key, e);
  };
  for (const s of sections) {
    if (s.careful) continue;
    const school = /education|academic/i.test(`${s.path} ${s.title}`);
    for (const line of s.text.split('\n')) {
      const m =
        /^\s*(?:[-*•]\s+)?\*\*(.+?):?\*\*:?\s*(.*)$/.exec(line) ??
        /^\s*(?:[-*•]\s+)?([A-Z][\w /&().-]{2,60}):\s+(.+)$/.exec(line);
      if (!m) continue;
      const name = plain(m[1]!).replace(/:$/, '');
      const raw = plain(honest(m[2]!));
      if (!raw) continue;
      const hit = LINES.find(([re]) => re.test(name));
      if (hit) {
        const [, key, label, group] = hit;
        // two mail addresses are not a contradiction: the one marked for applications, or the first, is used
        if (key === 'email') {
          const e = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(raw)?.[0];
          if (e && (!seen.has(key) || /application|primary/i.test(name)))
            seen.set(key, { label, group, values: [e] });
        } else if (group === 'links') add(key, label, group, link(raw));
        else if (key === 'phone')
          add(key, label, group, /\+?\d[\d\s-]{8,}\d/.exec(raw)?.[0]?.replace(/[\s-]+/g, ' ') ?? '');
        else if (key === 'gpa') {
          if (school) add(key, label, group, /\d+(\.\d+)?/.exec(raw)?.[0] ?? '');
        } else
          add(
            key,
            label,
            group,
            key === 'home_address' || key === 'location' ? raw.replace(/\s*\(.*$/, '') : bare(raw),
          );
      }
    }
  }
  // education: the first school described is the current one
  const edu = sections.find((s) => !s.careful && /education/i.test(`${s.path} ${s.title}`));
  if (edu) {
    const first = edu.text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => /^\*\*[^:]+\*\*$/.test(l));
    const named = /\*\*(?:university|college|school|institut\w*)[^:*]*:\*\*\s*(.+)/i.exec(edu.text)?.[1];
    if (first ?? named) add('university', 'University', 'education', plain((first ?? named)!));
    const deg = /\*\*Degree[^:*]*:\*\*\s*(.+)/i.exec(edu.text)?.[1];
    if (deg) {
      const d = plain(deg);
      add('highest_degree', 'Degree', 'education', d.split(/ in /i)[0]!);
      const f = / in (.+)$/i.exec(d)?.[1];
      if (f) add('field_of_study', 'Field of study', 'education', f);
    }
    const until = /\*\*Duration:\*\*\s*(.+)/i.exec(edu.text)?.[1];
    const years = until?.match(/\b20\d\d\b/g);
    if (years?.length) add('graduation_year', 'Graduation year', 'education', years.at(-1)!);
  }
  const one = (k: string) => seen.get(k)?.values[0] ?? '';
  const full = one('preferred_name') || one('full_name');
  if (full) {
    const p = full.split(/\s+/);
    add('first_name', 'First name', 'identity', p[0]!);
    if (p.length > 1) add('last_name', 'Last name', 'identity', p.at(-1)!);
  }
  // "Bengaluru, Karnataka, India": the country is not the state
  let place = one('location') || one('home_address');
  const land = Object.values(COUNTRIES).find((n) => norm(n) === norm(place.split(',').at(-1) ?? ''));
  if (land && place.includes(',')) {
    add('country', 'Country', 'address', land);
    place = place.slice(0, place.lastIndexOf(',')).trim();
    if (!place.includes(',')) add('city', 'City', 'address', place);
  }
  const pm = /([\p{L} .]+?),\s*([\p{L} .]+?)\s*(?:[–-]\s*(\d{6}))?\s*$/u.exec(place);
  if (pm) {
    add('city', 'City', 'address', pm[1]!);
    add('state', 'State', 'address', pm[2]!);
    if (pm[3]) add('postal_code', 'PIN code', 'address', pm[3]);
  }
  if (/^\+?91\b/.test(one('phone').replace(/\s/g, ' '))) {
    add('country', 'Country', 'address', 'India');
    add('phone_country', 'Phone country', 'contact', 'India');
  }
  if (one('phone')) add('phone_type', 'Phone type', 'contact', 'Mobile');
  // work: "### 4.1 COPIOUS | SDE Intern" with its dates below
  const employers: string[] = [];
  for (const s of sections) {
    if (s.careful || !/experience|employment|internship|founder|work history/i.test(s.path)) continue;
    const m = /^(?:[\d.]+\s+)?(.+?)\s+(?:\||—|–)\s+(.+)$/.exec(s.title);
    if (!m) continue;
    const company = m[1]!.replace(/\s*\(.*?\)\s*/g, ' ').trim();
    employers.push(company);
    const title = m[2]!
      .split(/\s+[—–]\s+/)[0]!
      .replace(/\s*\(.*?\)\s*/g, ' ')
      .trim();
    const now =
      /\bpresent\b|\bongoing\b|\bcurrent(ly)?\b/i.test(s.text.slice(0, 700)) &&
      !/concluded|ended|completed/i.test(s.title);
    if (now && /employment|internship|work/i.test(s.path) && !seen.has('current_company')) {
      add('current_company', 'Current company', 'work', company);
      add('current_title', 'Current title', 'work', title);
    }
  }
  const facts: ReadFact[] = [];
  const clashes: ReadProfile['clashes'] = [];
  for (const [key, e] of seen) {
    if (key === 'location' || key === 'preferred_name') continue;
    if (e.values.length > 1 && !['first_name', 'last_name', 'city', 'state', 'postal_code'].includes(key))
      clashes.push({ key, label: e.label, values: e.values });
    facts.push({ key, label: e.label, value: e.values[0]!, group: e.group });
  }
  return { sections, facts, clashes, employers: [...new Set(employers)] };
}

/** Skill names I must not claim: the bold heads in the "stretch" parts. */
export function neverClaim(sections: Section[]): string[] {
  const mine = norm(
    sections
      .filter((s) => !s.careful)
      .map((s) => `${s.title} ${s.text}`)
      .join(' '),
  );
  const out = new Set<string>();
  for (const s of sections.filter((x) => x.careful))
    for (const m of s.text.matchAll(/^\s*[-*•]\s+\*\*(.+?)\*\*/gm)) {
      for (const part of plain(m[1]!)
        .replace(/\(.*?\)/g, '')
        .split(/\s*\/\s*/)) {
        const t = part.trim();
        // named as real experience elsewhere: allowed there, so it is not on this list
        if (t && t.length < 40 && !` ${mine} `.includes(` ${norm(t)} `)) out.add(t);
      }
    }
  return [...out];
}

const STOP = new Set(
  'the a an and or of to in for with on at by from as is are be you your we our us will this that it have has can not who what how why when they their about more all any new work working team role job years experience strong ability skills using use other into across etc'.split(
    ' ',
  ),
);
export const terms = (s: string) =>
  norm(s)
    .split(' ')
    .filter((w) => w.length > 2 && !STOP.has(w));

/** The parts of my profile that show the job's needs best, within a size; the short overview parts always. */
export function relevant(sections: Section[], about: string, budget = 14_000): Section[] {
  const want = new Map<string, number>();
  for (const t of terms(about)) want.set(t, (want.get(t) ?? 0) + 1);
  const scored = sections
    .filter((s) => !s.careful)
    .map((s) => {
      const have = new Set(terms(`${s.title} ${s.title} ${s.text}`));
      let n = 0;
      for (const [t, c] of want) if (have.has(t)) n += 1 + Math.min(2, c - 1) * 0.5;
      const work = /experience|internship|employment|project|achievement/i.test(`${s.path} ${s.title}`);
      // a short posting shares no words with me: what I have done still answers it, newest (first written) first
      return { s, n: (n / Math.sqrt(300 + s.text.length)) * (work ? 1.3 : 1) || (work ? 1e-6 : 0) };
    })
    .sort((a, b) => b.n - a.n);
  if (!scored.some((x) => x.n > 0)) scored.forEach((x) => (x.n = 1e-6));
  const out = new Set<Section>();
  let left = budget;
  for (const { s, n } of scored) {
    const size = Math.min(s.text.length, 3500);
    if (n <= 0 || size > left) continue;
    out.add(s);
    left -= size;
  }
  return sections.filter((s) => out.has(s));
}
