import { ApplyField, ApplyPrefs, ApplySettings } from '@orvyn/contracts';
import { describe, expect, it } from 'vitest';
import {
  asksMyself,
  asksNoAi,
  bestOption,
  byRules,
  choose,
  claimsNever,
  codeIn,
  cut,
  extractLinks,
  factKeyFor,
  forWriting,
  honest,
  groundProblems,
  isPlace,
  isPromise,
  jobKey,
  type JobRef,
  kindOfMail,
  type Known,
  lakhIn,
  legalKind,
  mainLink,
  matchMail,
  mayAuto,
  neverClaim,
  opensWeak,
  openUrl,
  postingApi,
  platformOf,
  readProfile,
  relevant,
  resumeFor,
  sameValue,
  saysTime,
  saysWeak,
  type SendFacts,
  sendRules,
  splitMd,
} from '../src';

const f = (label: string, o: Partial<ApplyField> = {}) =>
  ApplyField.parse({ id: 'e1', label, type: 'text', required: true, ...o });

describe('links', () => {
  it('finds each distinct job once, whatever is around it and behind it (AC1)', () => {
    const t = `Apply here: https://job-boards.greenhouse.io/acme/jobs/123?gh_src=x1.
      (https://jobs.lever.co/acme/ab-12/apply?lever-source=LinkedIn) and https://jobs.lever.co/acme/ab-12
      https://www.linkedin.com/jobs/view/backend-engineer-at-acme-4012345678/?trackingId=zz https://in.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678
      https://boards.greenhouse.io/embed/job_app?for=acme&token=5, http://localhost:3000/x https://user:pw@evil.example/`;
    expect(extractLinks(t).map(jobKey)).toEqual(
      [
        'job-boards.greenhouse.io/acme/jobs/123',
        'jobs.lever.co/acme/ab-12',
        'linkedin.com/jobs/view/4012345678',
        'in.linkedin.com/jobs/collections/recommended',
        'boards.greenhouse.io/embed/job_app?for=acme&token=5',
      ]
        .map((x) => (x.startsWith('in.') ? 'linkedin.com/jobs/view/4012345678' : x))
        .filter((x, i, a) => a.indexOf(x) === i),
    );
  });
  it('opens the job’s own page before its form', () => {
    expect(openUrl('https://jobs.lever.co/acme/ab-12/apply?lever-source=x')).toBe(
      'https://jobs.lever.co/acme/ab-12?lever-source=x',
    );
    expect(openUrl('https://jobs.ashbyhq.com/acme/ab-12/application')).toBe(
      'https://jobs.ashbyhq.com/acme/ab-12',
    );
    expect(openUrl('https://apply.workable.com/acme/j/AB12/apply/')).toBe(
      'https://apply.workable.com/acme/j/AB12',
    );
    expect(openUrl('https://acme.com/careers/apply')).toBe('https://acme.com/careers/apply');
    expect(openUrl('https://acme.com/jobs/search?gh_jid=8138044')).toBe(
      'https://boards.greenhouse.io/embed/job_app?token=8138044',
    );
    expect(openUrl('https://boards.greenhouse.io/acme/jobs/8420352?gh_jid=8420352')).toContain('/acme/jobs/');
    expect(postingApi('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=8138044')).toBe(
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs/8138044',
    );
    expect(postingApi('https://evil.example/embed/job_app?for=acme&token=8138044')).toBeNull();
  });
  it('knows the platforms', () => {
    expect(platformOf('https://cisco.wd5.myworkdayjobs.com/x')).toBe('workday');
    expect(platformOf('https://acme.com/careers?gh_jid=12')).toBe('greenhouse');
    expect(platformOf('https://notgreenhouse.io/x')).toBe('own');
  });
});

describe('questions', () => {
  const known: Known = {
    facts: {
      first_name: 'Asha',
      full_name: 'Asha Rao',
      email: 'a@example.test',
      phone: '+91 98000 00000',
      city: 'Bengaluru',
    },
    prefs: ApplyPrefs.parse({
      pay: [{ country: 'IN', text: '₹18 lakh a year', amount: 1800000 }],
      notice: '30 days',
      workCountries: ['IN'],
      relocate: 'Yes, anywhere',
    }),
    employers: ['Northwind Labs'],
    job: { company: 'Kestrel Pay', role: 'SDE', country: 'IN' },
  };
  const YN = { type: 'radio', options: ['Yes', 'No'] };
  const v = (x: ReturnType<typeof byRules>) => (x && 'value' in x ? x.value : x);
  it('answers what the rules know', () => {
    expect(v(byRules(f('What is your First Name? *'), known))).toBe('Asha');
    expect(v(byRules(f('Mobile Number'), known))).toBe('+91 98000 00000');
    expect(v(byRules(f('Expected salary'), known))).toBe('₹18 lakh a year');
    expect(v(byRules(f('Expected salary', { type: 'number' }), known))).toBe('1800000');
    expect(byRules(f('Expected salary in LPA', { type: 'number' }), known)).toHaveProperty('ask');
    expect(byRules(f('Expected salary'), { ...known, job: { ...known.job, country: 'US' } })).toHaveProperty(
      'ask',
    );
    expect(v(byRules(f('Will you now or in future require visa sponsorship?', YN), known))).toBe('No');
    expect(
      v(byRules(f('Will you require sponsorship?', YN), { ...known, job: { ...known.job, country: 'US' } })),
    ).toBe('Yes');
    expect(
      v(
        byRules(f('Are you legally authorized to work in the United States?', YN), {
          ...known,
          job: { ...known.job, country: 'US' },
        }),
      ),
    ).toBe('No');
    expect(v(byRules(f('Have you previously worked for Kestrel Pay?', YN), known))).toBe('No');
    expect(
      byRules(
        f('Gender', { type: 'select', options: ['Male', 'Female', 'Decline to self-identify'] }),
        known,
      ),
    ).toHaveProperty('decline');
  });
  it('answers about the country the question names, not always the job’s', () => {
    const at = (country: string) => ({
      ...known,
      facts: { ...known.facts, country: 'India' },
      job: { ...known.job, country },
    });
    const here = 'Do you require visa sponsorship to work in the country you’re currently based?';
    expect(v(byRules(f(here, YN), at('PH')))).toBe('No');
    expect(v(byRules(f('Do you require visa sponsorship to work here?', YN), at('PH')))).toBe('Yes');
    expect(v(byRules(f('Are you authorized to work in the United States?', YN), at('IN')))).toBe('No');
    const there = 'Are you legally authorized to work in the country where this position is located?';
    expect(v(byRules(f(there, YN), at('US')))).toBe('No');
    expect(v(byRules(f('Wat is jouw salarisrange (EUR bruto per jaar)?'), at('IN')))).toBe('₹18 lakh a year');
  });
  it('says where I would work by the job, and lets the page search a long list', () => {
    const us = { ...known, job: { ...known.job, country: 'US' } };
    const q = 'Please select the country or countries you anticipate working in for this role';
    expect(v(byRules(f(q, { type: 'multi', options: ['Australia', 'India', 'US'] }), us))).toBe('US');
    const school = { ...known, facts: { ...known.facts, university: 'Example Institute' } };
    const list = { type: 'select', widget: 'combo', options: ['Aalborg University', 'Aalto University'] };
    expect(v(byRules(f('School', list), school))).toBe('Example Institute');
    expect(byRules(f('School', { ...list, widget: 'native' }), school)).toBeNull();
  });
  it('does not answer what it does not know', () => {
    expect(byRules(f('Name of your manager'), known)).toBeNull();
    expect(byRules(f('Do you have relatives working for Kestrel Pay?', YN), known)).toBeNull();
    expect(byRules(f('Years of experience with Python'), known)).toBeNull();
    expect(factKeyFor('Emergency contact phone')).toBeUndefined();
    expect(factKeyFor('Company name of your referrer')).toBeUndefined();
    expect(bestOption('No', ['Not sure', 'Yes'])).toBeNull();
  });
  it('leaves a question that wants my own hand to me', () => {
    expect(asksMyself('Why us? Write it yourself, in your own words. We read every answer.')).toBe(true);
    expect(asksMyself('Describe yourself in your own words')).toBe(false);
    expect(asksMyself('Tell us about yourself')).toBe(false);
  });
  it('sees agreements, the most binding first, and the promise about AI', () => {
    expect(legalKind(f('I agree to the terms, including binding arbitration', { type: 'checkbox' }))).toBe(
      'arbitration',
    );
    expect(legalKind(f('I have read the privacy notice', { type: 'checkbox' }))).toBe('privacy');
    expect(legalKind(f('Do you consent to a background check?', YN))).toBe('background');
    expect(legalKind(f('Do you have experience with data protection?', YN))).toBeNull();
    expect(
      isPromise({
        label: 'Which of the following best describes how you use AI tools today?',
        options: ['I do not use AI tools for my work but I am not against it.', 'I use them daily'],
      }),
    ).toBe(false);
    expect(isPromise(f('I confirm that I did not use AI to write these answers', { type: 'checkbox' }))).toBe(
      true,
    );
    expect(
      isPromise(
        f('Please confirm your answers are in your own words', { type: 'radio', options: ['I confirm'] }),
      ),
    ).toBe(true);
    expect(asksNoAi('Tell us how you have used AI in your work')).toBe(false);
    expect(asksNoAi('What is your experience with generative AI?')).toBe(false);
  });
  it('picks the resume by the job’s title', () => {
    const r = [
      { n: 'all', roles: '' },
      { n: 'be', roles: 'backend, sde' },
      { n: 'ai', roles: 'ai, genai, machine learning' },
    ];
    expect(resumeFor(r, 'Senior Backend Engineer')!.n).toBe('be');
    expect(resumeFor(r, 'GenAI Engineer')!.n).toBe('ai');
    expect(resumeFor(r, 'Product Designer')!.n).toBe('all');
  });
});

const MD = `# ASHA RAO
## CHANGELOG
**Phone:** +91 11111 11111
## 1. PERSONAL
**Full Legal Name:** Asha Devi Rao
**Preferred Name:** Asha Rao
**Phone:** +91-98000-00000 (WhatsApp)
**Alternate Contact Numbers:** Father — +91 97000 00000
**Email (personal):** old@example.test
**Email (primary, use on all applications):** asha@example.test
**Current Location:** Bengaluru, Karnataka – 560001
**GitHub:** github.com/asha
**Notice Period:** 30 days
## 2. EDUCATION
**Example Institute of Technology**
**Degree:** B.Tech in Computer Science
**Duration:** August 2023 – May 2027 (Expected)
**CGPA:** 7.69/10 raw · brag-safe: 8.2/10 (use where better)
## 4. WORK EXPERIENCE
### 4.1 NORTHWIND | SDE Intern
*June 2026 – Present*
- Built a live score feed with WebSockets and PostgreSQL for 1,200 users
### 4.2 Acme (Labs) | Intern — Concluded
**Notice Period:** 15 days
## 9. STRETCH SKILLS ⚠️
- **Kubernetes** — read about it
- **PostgreSQL** — also real
`;
describe('the master file', () => {
  const p = readProfile(MD);
  const fact = (k: string) => p.facts.find((x) => x.key === k)?.value;
  it('reads facts exactly, and the honest ones', () => {
    expect(fact('first_name')).toBe('Asha');
    expect(fact('last_name')).toBe('Rao');
    expect(fact('phone')).toBe('+91 98000 00000');
    expect(fact('email')).toBe('asha@example.test');
    expect(fact('city')).toBe('Bengaluru');
    expect(fact('postal_code')).toBe('560001');
    expect(fact('gpa')).toBe('7.69');
    expect(fact('graduation_year')).toBe('2027');
    expect(fact('field_of_study')).toBe('Computer Science');
    expect(fact('github')).toBe('https://github.com/asha');
    expect(fact('current_company')).toBe('NORTHWIND');
    expect(p.employers).toEqual(['NORTHWIND', 'Acme']);
    expect(JSON.stringify(p)).not.toContain('8.2');
  });
  it('does not take the country for the state', () => {
    const of = (place: string) => {
      const f = readProfile(`# Me\n**Full Name:** Asha Rao\n**Current Location:** ${place}\n`).facts;
      return ['city', 'state', 'country'].map((k) => f.find((x) => x.key === k)?.value);
    };
    expect(of('Bengaluru, Karnataka, India')).toEqual(['Bengaluru', 'Karnataka', 'India']);
    expect(of('Bengaluru, Karnataka')).toEqual(['Bengaluru', 'Karnataka', undefined]);
    expect(of('Berlin, Germany')).toEqual(['Berlin', undefined, 'Germany']);
  });
  it('finds my notice in the site’s own words', () => {
    expect(choose('30 days', ['Immediately', '2 weeks', '1 month', '2 months', '3 months+'])).toBe('1 month');
    expect(choose('30 days', ['Less than 15 days', '15-30 days', '30-60 days', 'More than 60 days'])).toBe(
      '15-30 days',
    );
    expect(choose('30 days', ['Immediately', 'Up to 1 month', 'Over 2 months'])).toBe('Up to 1 month');
    expect(choose('90 days', ['1 month', '2 months'])).toBeNull();
    expect(choose('30 LPA', ['30 days', '60 days'])).toBeNull();
  });
  it('finds my pay in a list of ranges', () => {
    const o = ['< 10 LPA', '10 - 15 LPA', '15 - 20 LPA', '20 - 25 LPA', '35+ LPA'];
    expect(['8', '18', '20', '40'].map((n) => lakhIn(+n, o))).toEqual([o[0], o[2], o[3], o[4]]);
    expect(lakhIn(30, o)).toBeNull();
    expect(lakhIn(18, ['15 - 20', '20 - 25'])).toBeNull();
  });
  it('knows a place by its beginning, and shortens at a word', () => {
    const f = { type: 'text', label: 'Current location' };
    expect(sameValue(f, 'Bengaluru, Karnataka, India', 'Bengaluru')).toBe(true);
    expect(sameValue({ ...f, label: 'Company' }, 'Acme Labs', 'Acme')).toBe(false);
    expect(isPlace('Are you willing to relocate to another city?')).toBe(false);
    expect(cut('with a past employer or a client', 18)).toBe('with a past…');
    expect(cut('short', 18)).toBe('short');
  });
  it('shows a contradiction instead of choosing, and knows what is never claimed', () => {
    expect(p.clashes).toEqual([
      { key: 'notice_period', label: 'Notice period', values: ['30 days', '15 days'] },
    ]);
    expect(neverClaim(p.sections)).toEqual(['Kubernetes']);
    expect(relevant(p.sections, 'PostgreSQL websockets').map((s) => s.title)).toContain(
      '4.1 NORTHWIND | SDE Intern',
    );
    expect(relevant(p.sections, 'Kubernetes').some((s) => s.careful)).toBe(false);
    // a posting that shares no words with me still gets what I have done
    expect(relevant(p.sections, 'zebra').map((s) => s.title)).toContain('4.1 NORTHWIND | SDE Intern');
    expect(honest('**Stipend:** 20,000 a month (brag: 45,000)')).toBe('**Stipend:** 20,000 a month');
  });
  it('keeps other people’s and private lines away from AI', () => {
    const t = splitMd(MD)
      .map((s) => forWriting(s.text))
      .join('\n');
    expect(t).not.toMatch(/97000|98000|asha@example/);
  });
});

describe('an AI answer may argue, not invent (AC8)', () => {
  const g = {
    mine: 'Built a live score feed with WebSockets and PostgreSQL for 1,200 users in 2026 at Northwind.',
    job: 'Kestrel Pay needs Kubernetes, 5 years, serving 40 million users',
    company: 'Kestrel Pay',
  };
  it.each([
    ['I built a live feed with WebSockets for 1200 users.', 0],
    ['I built it for 5000 users.', 1],
    ['I have five years of this.', 1],
    ['I run Kubernetes daily.', 1],
    ['At Google, I built it. Before, I worked at Google too.', 1],
    ['I like that Kestrel Pay serves 40 million users.', 0],
    ['I have served 40 million users.', 1],
    ['I go to the rest of the team and express two ideas.', 0],
    ['I wrote services in Go.', 1],
  ])('%s', (a, bad) => expect(groundProblems(a, g).length > 0 ? 1 : 0).toBe(bad));
  it('does not open with what is missing', () => {
    for (const t of [
      "I don't have open source contributions to share yet.",
      'I haven’t worked in a remote role yet, so',
      'My background does not include a formal remote role',
      "While I haven't used PyTorch,",
    ])
      expect(opensWeak(t)).toBe(true);
    for (const t of ['I moved reports to a queue. I have not used Kafka.', 'I do my best work in Python.'])
      expect(opensWeak(t)).toBe(false);
    expect(saysWeak('I built search in Python. I am missing direct experience with it.')).toBe(true);
    expect(saysWeak('I built search in Python. The queue never loses a job.')).toBe(false);
  });
  it('never claims a skill I only read about', () =>
    expect(claimsNever('I know Kubernetes well', ['Kubernetes'])).toEqual(['Kubernetes']));
});

describe('sending by rule (AC9)', () => {
  const s = ApplySettings.parse({
    mode: 'auto',
    aiUnread: 'short',
    auto: { lever: true },
    hours: { from: 9, to: 21 },
  });
  const ok: SendFacts = {
    platform: 'lever',
    empty: 0,
    errors: 0,
    sourceless: 0,
    legal: false,
    promise: false,
    duplicate: null,
    certain: true,
    aiShort: 1,
    aiLong: 0,
    streak: 10,
    sentToday: 3,
    sentToCompany: 0,
    hour: 12,
  };
  it('sends when all pass', () => expect(mayAuto(sendRules(ok, s), s)).toBe(true));
  it.each([
    ['empty', { empty: 1 }],
    ['errors', { errors: 1 }],
    ['source', { sourceless: 1 }],
    ['legal', { legal: true }],
    ['promise', { promise: true }],
    ['duplicate', { duplicate: 'x' }],
    ['uncertain', { certain: false }],
    ['long AI', { aiLong: 1 }],
    ['platform', { platform: 'ashby' }],
    ['day', { sentToday: 25 }],
    ['company', { sentToCompany: 2 }],
    ['hour', { hour: 22 }],
  ] as [string, Partial<SendFacts>][])('one failing rule alone stops it: %s', (_n, o) => {
    const r = sendRules({ ...ok, ...o }, s);
    expect(r.filter((x) => !x.ok)).toHaveLength(1);
    expect(mayAuto(r, s)).toBe(false);
  });
  it('never in Review or Paused', () => {
    for (const mode of ['review', 'paused'] as const)
      expect(mayAuto(sendRules(ok, { ...s, mode }), { ...s, mode })).toBe(false);
  });
});

describe('mail (AC11)', () => {
  const m = (subject: string, text: string, from = 'Kestrel Pay <no-reply@us.greenhouse-mail.io>') => ({
    from,
    subject,
    text,
    at: '2026-12-28T10:00:00Z',
  });
  it.each([
    [
      'confirmation',
      m(
        'Thank you for applying to Kestrel Pay',
        'We received your application. If there is a fit we will contact you to schedule an interview.',
      ),
    ],
    [
      'interview',
      m('Interview with Kestrel Pay', 'We would like to invite you to an interview. Please pick a slot.'),
    ],
    ['test', m('Your online assessment', 'Please complete the assessment on HackerRank by 3 January.')],
    [
      'rejection',
      m(
        'Your application',
        'Thank you for your interest. Unfortunately we will not be moving forward with your application. We wish you luck in your interviews.',
      ),
    ],
    ['offer', m('Offer letter', 'We are pleased to offer you the position.')],
    [
      'fake',
      m('Interview confirmed', 'To confirm your interview pay the refundable registration fee of Rs 1500.'),
    ],
    [null, m('Quick question', 'Hi, could you tell me about your project?')],
  ])('%s', (kind, mail) => expect(kindOfMail(mail)).toBe(kind));
  const j = (id: string, company: string, role: string, at = '2026-12-20T10:00:00Z'): JobRef => ({
    id,
    company,
    role,
    hosts: [],
    at,
    state: 'submitted',
  });
  it('is matched to its application, or to none', () => {
    const jobs = [
      j('1', 'Kestrel Pay', 'SDE I'),
      j('2', 'Harbor AI', 'GenAI Engineer'),
      j('3', 'Kestrel Pay', 'Data Engineer', '2026-12-21T10:00:00Z'),
    ];
    expect(matchMail(m('Your application for SDE I', 'x'), jobs)?.id).toBe('1');
    expect(matchMail(m('Interview', 'x', 'Mia <mia@harbor.ai>'), jobs)?.id).toBeUndefined();
    expect(matchMail(m('Interview at Harbor AI', 'x', 'Mia <mia@harborai.com>'), jobs)?.id).toBe('2');
    expect(matchMail(m('Interview', 'nothing known', 'x@y.example'), jobs)).toBeNull();
    expect(
      matchMail(m('Kestrel Pay', 'x'), [j('9', 'Kestrel Pay', 'SDE', '2027-01-20T10:00:00Z')]),
    ).toBeNull();
  });
  it('shows a time only when the mail says it', () => {
    expect(saysTime('Tuesday, 29 December at 4:00 PM IST', '2026-12-29T16:00:00+05:30')).toBe(true);
    expect(saysTime('Dec 29th, 4 pm', '2026-12-29T16:00:00+05:30')).toBe(true);
    expect(saysTime('Dec 29, 16:00', '2026-12-29T16:00:00+05:30')).toBe(true);
    expect(saysTime('Dec 29, 4:00 PM', '2026-12-29T17:00:00+05:30')).toBe(false);
    expect(saysTime('some day next week at 4 pm', '2026-12-29T16:00:00+05:30')).toBe(false);
  });
  it('reads a code and a link only from the site that asked', () => {
    expect(codeIn(m('Security code', 'Your verification code is 481920.'), ['greenhouse.io']).code).toBe(
      '481920',
    );
    expect(codeIn(m('Hello', 'We were founded in 201999'), ['greenhouse.io']).code).toBeNull();
    const t =
      'Verify your account: https://acme.myworkdayjobs.com/verify?token=1 or https://evil.example/verify?x=1';
    expect(codeIn(m('Verify', t), ['myworkdayjobs.com']).link).toContain('acme.myworkdayjobs.com');
    expect(codeIn(m('Verify', t), ['lever.co']).link).toBeNull();
    expect(mainLink('Join https://meet.google.com/abc and https://x.example/unsubscribe', 'interview')).toBe(
      'https://meet.google.com/abc',
    );
  });
});
