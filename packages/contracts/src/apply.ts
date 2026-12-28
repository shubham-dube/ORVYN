import { z } from 'zod';

/** Apply (spec 0036): job links in, applications filled in my own Chrome, sent by me or by my rules. */
export const APPLY_STATES = [
  'queued',
  'filling',
  'needs_me',
  'ready',
  'sending',
  'submitted',
  'skipped',
] as const;
export type ApplyState = (typeof APPLY_STATES)[number];

/** What an application waits for me for. */
export const APPLY_NEEDS = [
  'question',
  'legal',
  'promise',
  'captcha',
  'login',
  'vault',
  'account',
  'code',
  'warning',
  'stuck',
  'unknown',
  'tab',
  'unconfirmed',
] as const;
export type ApplyNeed = (typeof APPLY_NEEDS)[number];

export const APPLY_PLATFORMS = {
  greenhouse: 'Greenhouse',
  lever: 'Lever',
  ashby: 'Ashby',
  workable: 'Workable',
  gforms: 'Google Forms',
  workday: 'Workday',
  smartrecruiters: 'SmartRecruiters',
  oracle: 'Oracle',
  eightfold: 'Eightfold',
  successfactors: 'SuccessFactors',
  icims: 'iCIMS',
  linkedin: 'LinkedIn',
  own: 'Own site',
} as const;
export type ApplyPlatform = keyof typeof APPLY_PLATFORMS;
const Platform = z.enum(Object.keys(APPLY_PLATFORMS) as [ApplyPlatform, ...ApplyPlatform[]]);

/** The kinds of agreement a form asks for, most binding first. */
export const APPLY_LEGAL = [
  'arbitration',
  'background',
  'covenant',
  'marketing',
  'terms',
  'privacy',
] as const;
export type ApplyLegal = (typeof APPLY_LEGAL)[number];
const Stand = z.enum(['agree', 'ask']);

export const ApplySettings = z.object({
  mode: z.enum(['review', 'auto', 'paused']).default('review'),
  /** seconds between "every rule passed" and sending */
  waitSec: z.number().int().min(10).max(3600).default(60),
  /** AI answers that may be sent without me reading them */
  aiUnread: z.enum(['none', 'short', 'any']).default('none'),
  /** clean applications in a row before a platform is worth trusting */
  trust: z.number().int().min(1).max(50).default(10),
  /** platforms that may send by themselves */
  auto: z.record(Platform, z.boolean()).default({}),
  aiWrites: z.enum(['always', 'asked', 'never']).default('always'),
  /** what must be true of anyone who wants the job: answered and marked, or asked */
  obvious: z.enum(['answer', 'ask']).default('answer'),
  length: z.enum(['short', 'normal', 'long']).default('normal'),
  legal: z
    .object({
      arbitration: Stand.default('ask'),
      background: Stand.default('agree'),
      covenant: Stand.default('ask'),
      marketing: Stand.default('agree'),
      terms: Stand.default('agree'),
      privacy: Stand.default('agree'),
    })
    .default({}),
  /** when one needs me: go on with other links, or wait */
  whenStuck: z.enum(['next', 'wait']).default('next'),
  perDay: z.number().int().min(1).max(100).default(25),
  perCompany: z.number().int().min(1).max(10).default(2),
  linkedinPerDay: z.number().int().min(0).max(50).default(20),
  /** my hours, on my clock; null = any time */
  hours: z
    .object({ from: z.number().int().min(0).max(23), to: z.number().int().min(1).max(24) })
    .nullable()
    .default(null),
  accounts: z.enum(['make', 'ask']).default('make'),
  /** read my mail for answers from employers */
  mail: z.boolean().default(true),
});
export type ApplySettings = z.infer<typeof ApplySettings>;
export const ApplySettingsPatch = ApplySettings.partial();
export type ApplySettingsPatch = z.infer<typeof ApplySettingsPatch>;

// ------------------------------------------------------------------ what it knows about me

export const APPLY_ABOUT = ['gender', 'race', 'veteran', 'disability', 'orientation', 'pronouns'] as const;
export const ApplyPrefs = z.object({
  /** pay by the job's country (ISO, two letters); '*' = anywhere else */
  pay: z
    .array(
      z.object({
        country: z.string().regex(/^([A-Z]{2}|\*)$/),
        /** as I would say it: "₹18 lakh a year" */
        text: z.string().trim().min(1).max(80),
        /** a year, in whole units, for boxes that take only a number */
        amount: z.number().int().min(0).max(1_000_000_000).nullable().default(null),
      }),
    )
    .max(10)
    .default([]),
  notice: z.string().max(80).default(''),
  /** open to relocating, in my words ("Yes, anywhere in India or abroad"); '' = ask */
  relocate: z.string().max(120).default(''),
  /** countries I may work in without sponsorship; [] = ask */
  workCountries: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .max(20)
    .default([]),
  workMode: z.string().max(120).default(''),
  heard: z.string().max(80).default('Company website'),
  /** '' = "prefer not to say" */
  about: z.record(z.enum(APPLY_ABOUT), z.string().max(80)).default({}),
  /** how I like to sound, in my words */
  voice: z.string().max(600).default(''),
});
export type ApplyPrefs = z.infer<typeof ApplyPrefs>;

export const ApplyResume = z.object({
  fileId: z.string().uuid(),
  name: z.string().min(1).max(120),
  /** words in a job title that ask for this one: "backend, sde"; '' = everything else */
  roles: z.string().max(200).default(''),
});
export type ApplyResume = z.infer<typeof ApplyResume>;

export const ApplyMdRequest = z.object({
  name: z.string().max(200).default('profile.md'),
  text: z.string().min(20).max(200_000),
});
export type ApplyMdRequest = z.infer<typeof ApplyMdRequest>;
export interface ApplyFactChange {
  key: string;
  label: string;
  from: string | null;
  to: string;
}
export interface ApplyClash {
  key: string;
  label: string;
  values: string[];
}
export interface ApplyProfileView {
  md: { name: string; at: string; chars: number; facts: number; sections: number; careful: number } | null;
  /** read from the last upload, waiting for my yes */
  draft: { name: string; changes: ApplyFactChange[]; gone: { key: string; label: string }[] } | null;
  clashes: ApplyClash[];
  facts: { key: string; label: string; value: string }[];
  /** never said to be mine */
  never: string[];
  prefs: ApplyPrefs;
  resumes: ApplyResume[];
  /** what a first run still lacks, in plain words */
  missing: string[];
}
export const ApplySettleRequest = z.object({ key: z.string().max(60), value: z.string().max(5000) });
export type ApplySettleRequest = z.infer<typeof ApplySettleRequest>;
export const ApplyFactRequest = z.object({
  key: z.string().regex(/^[a-z0-9_.]{1,60}$/),
  label: z.string().trim().min(1).max(120),
  value: z.string().trim().max(5000),
});
export type ApplyFactRequest = z.infer<typeof ApplyFactRequest>;

export const APPLY_SCOPES = ['all', 'country', 'example', 'ask'] as const;
export type ApplyScope = (typeof APPLY_SCOPES)[number];
export const ApplyAnswerInput = z.object({
  q: z.string().trim().min(2).max(600),
  a: z.string().trim().min(1).max(5000),
  scope: z.enum(APPLY_SCOPES).default('all'),
  /** for scope 'country' */
  country: z.string().max(2).default(''),
});
export type ApplyAnswerInput = z.infer<typeof ApplyAnswerInput>;
export interface ApplyLearned extends ApplyAnswerInput {
  id: string;
  uses: number;
  company: string;
  at: string;
}

// ------------------------------------------------------------------ applications, as I see them

export type ApplySource = 'you' | 'fact' | 'pref' | 'learned' | 'resume' | 'ai' | 'assumed' | 'rule' | 'page';
export interface ApplyAnswerView {
  key: string;
  label: string;
  type: string;
  options: string[];
  value: string;
  source: ApplySource;
  /** "My details", "Same as “Notice period?”, answered 12 Dec" */
  from: string;
  /** written by AI in its own words, or picked by AI */
  ai: 'wrote' | 'picked' | null;
  long: boolean;
  /** the parts of my profile an AI answer rests on */
  refs: string[];
  required: boolean;
  edited: boolean;
}
export interface ApplyQuestionView {
  key: string;
  label: string;
  type: string;
  options: string[];
  why: string;
  legal: ApplyLegal | null;
  /** AI could write this one */
  canWrite: boolean;
}
export interface ApplyWant {
  need: string;
  have: string | null;
}
export interface ApplyRow {
  id: string;
  url: string;
  platform: ApplyPlatform;
  company: string;
  role: string;
  location: string;
  state: ApplyState;
  need: ApplyNeed | null;
  reason: string;
  /** "3 of 5" when the site says so */
  step: string;
  questions: number;
  aiLong: number;
  aiShort: number;
  sendAt: string | null;
  sentBy: 'me' | 'rules' | null;
  confirmed: boolean;
  submittedAt: string | null;
  updatedAt: string;
  createdAt: string;
  /** the newest thing the employer said by mail */
  reply: ApplyMailKind | null;
}
export interface ApplyView extends ApplyRow {
  answers: ApplyAnswerView[];
  open: ApplyQuestionView[];
  wants: ApplyWant[];
  says: string;
  /** each auto-send rule and whether it passed */
  rules: ApplyRule[];
  mails: ApplyMailView[];
  log: { at: string; text: string }[];
}
export interface ApplyRule {
  key: string;
  ok: boolean;
  text: string;
  /** can be changed in Settings */
  mine: boolean;
}

export const APPLY_MAIL_KINDS = [
  'confirmation',
  'interview',
  'test',
  'question',
  'offer',
  'rejection',
  'fake',
  'other',
] as const;
export type ApplyMailKind = (typeof APPLY_MAIL_KINDS)[number];
export interface ApplyMailView {
  id: string;
  applicationId: string | null;
  kind: ApplyMailKind;
  company: string;
  subject: string;
  from: string;
  line: string;
  /** the interview's or the deadline's time, only when the mail says it */
  when: string | null;
  link: string | null;
  linkHost: string;
  at: string;
  seen: boolean;
  addedToToday: boolean;
}

export interface ApplySuggestion {
  platform: ApplyPlatform;
  name: string;
  streak: number;
}
export interface ApplyHome {
  mode: ApplySettings['mode'];
  items: ApplyRow[];
  mails: ApplyMailView[];
  sentToday: number;
  sentByRules: number;
  perDay: number;
  aiTodayUsd: number;
  aiCapUsd: number;
  /** when Chrome last asked for work; null = never */
  chromeAt: string | null;
  /** why nothing more is started just now, in plain words; '' = nothing holds it */
  waiting: string;
  /** nothing can start before this is done */
  setup: string[];
  suggest: ApplySuggestion[];
}
export interface ApplyNumbers {
  days: number;
  links: number;
  sent: number;
  byRules: number;
  replies: number;
  interviews: number;
  aiUsd: number;
  /** seconds I spent answering or reading, per application sent */
  mySeconds: number;
  bySite: {
    platform: ApplyPlatform;
    name: string;
    links: number;
    /** 0–100: reached Ready with no question */
    alone: number;
    questions: number;
    changed: number;
    replies: number;
    aiUsd: number;
    streak: number;
    auto: boolean;
  }[];
  stops: { need: ApplyNeed; n: number }[];
  suggest: ApplySuggestion[];
}

export const ApplyBatchRequest = z.object({
  text: z.string().min(4).max(60_000),
  /** one press of Start lets the Vault fill logins, and make accounts, for these links */
  signIn: z.boolean().default(true),
});
export type ApplyBatchRequest = z.infer<typeof ApplyBatchRequest>;
export interface ApplyBatchReply {
  added: number;
  already: number;
  /** nothing that looks like a link */
  none: boolean;
}
const Key = z.string().min(1).max(400);
export const ApplyAnswerRequest = z.object({
  answers: z
    .array(z.object({ key: Key, value: z.string().max(6000) }))
    .min(1)
    .max(60),
  remember: z.boolean().default(true),
  /** seconds the question was on my screen */
  took: z.number().min(0).max(3600).default(0),
});
export type ApplyAnswerRequest = z.infer<typeof ApplyAnswerRequest>;
export const ApplyEditRequest = z.object({ key: Key, value: z.string().max(6000) });
export type ApplyEditRequest = z.infer<typeof ApplyEditRequest>;
export const ApplyRewriteRequest = z.object({
  key: Key,
  how: z.enum(['shorter', 'again', 'longer', 'write']).default('again'),
});
export type ApplyRewriteRequest = z.infer<typeof ApplyRewriteRequest>;

// ------------------------------------------------------------------ the extension's half

export const ApplyField = z.object({
  id: z.string().max(60),
  label: z
    .string()
    .max(1200)
    .transform((s) => s.slice(0, 600)),
  type: z.string().max(20),
  widget: z.string().max(20).default(''),
  options: z.array(z.string().max(300)).max(400).default([]),
  required: z.boolean().default(false),
  invalid: z.boolean().default(false),
  max: z.number().int().min(0).default(0),
  value: z.string().max(12_000).default(''),
});
export type ApplyField = z.infer<typeof ApplyField>;
export const APPLY_PAGE_KINDS = [
  'form',
  'job',
  'chooser',
  'login',
  'signup',
  'code',
  'captcha',
  'warning',
  'done',
  'closed',
  'other',
] as const;
export const ApplyPage = z.object({
  url: z.string().max(4000),
  title: z.string().max(400).default(''),
  kind: z.enum(APPLY_PAGE_KINDS),
  step: z.string().max(200).default(''),
  heads: z.array(z.string().max(300)).max(12).default([]),
  /** what the page says, for the job description */
  text: z.string().max(20_000).default(''),
  fields: z.array(ApplyField).max(200).default([]),
  buttons: z
    .array(z.object({ n: z.number().int(), text: z.string().max(80) }))
    .max(60)
    .default([]),
  errors: z.array(z.string().max(300)).max(12).default([]),
});
export type ApplyPage = z.infer<typeof ApplyPage>;

export const ApplyNextRequest = z.object({
  /** applications whose tab is still open here */
  open: z.array(z.string().uuid()).max(60).default([]),
  /** the Vault is open in this Chrome */
  vault: z.boolean().default(false),
});
export type ApplyNextRequest = z.infer<typeof ApplyNextRequest>;
export interface ApplyWork {
  id: string;
  url: string;
  /** the link as I pasted it, tried when `url` leads nowhere */
  link?: string;
  platform: ApplyPlatform;
  state: ApplyState;
  signIn: boolean;
  makeAccounts: boolean;
  /** for a new account */
  email: string;
  /** a send permit was used before: never press Submit again, only look */
  spent: boolean;
  /** "sending": when; the permit is asked for then */
  sendAt: string | null;
  /** answers I changed after the page was filled */
  edits: { label: string; type: string; value: string }[];
}
export interface ApplyNext {
  mode: ApplySettings['mode'];
  work: ApplyWork | null;
  /** tabs to keep an eye on: did I sign in, change something, or send it myself? */
  watch: { id: string; state: ApplyState; need: ApplyNeed | null }[];
  /** ask again in this many seconds */
  again: number;
}
export type ApplyFill = {
  id: string;
  /** the question's name on this application */
  key: string;
  label: string;
  /** '' with nothing else = only read this list's options for me */
  value: string;
  /** settles near matches in a list: my state, my country */
  hint?: string;
  /** other words for the same, tried in a list that shows nothing until something is typed */
  also?: string[];
  values?: string[];
  decline?: boolean;
  file?: { fileId: string; name: string };
};
export type ApplyPlan =
  | { pending: true }
  | { pending: false; stop: null; fills: ApplyFill[] }
  | { pending: false; stop: { need: ApplyNeed; reason: string }; fills: [] };
export const ApplyPageRequest = z.object({
  page: ApplyPage,
  /** the same page is asked about again while the answer is being worked out */
  poll: z.boolean().default(false),
});
export type ApplyPageRequest = z.infer<typeof ApplyPageRequest>;
export const ApplyFilledRequest = z.object({
  page: ApplyPage,
  results: z
    .array(
      z.object({
        key: z.string().max(400),
        ok: z.boolean(),
        /** what the page shows now */
        value: z.string().max(12_000).default(''),
        why: z.string().max(300).default(''),
        options: z.array(z.string().max(300)).max(400).default([]),
      }),
    )
    .max(200),
});
export type ApplyFilledRequest = z.infer<typeof ApplyFilledRequest>;
export interface ApplyGo {
  go: boolean;
  /** the plan again: answers opened new questions */
  more: boolean;
  /** answers the page would not take by its structure: the pilot puts them in */
  pilot?: { key: string; label: string; value: string }[];
}
export const ApplyLastRequest = z.object({
  page: ApplyPage,
  /** the words on the one button that sends it; '' = not certain */
  submit: z.string().max(80),
  /** found by looking, not by its words: fine for my own Submit, not for sending by rule */
  guess: z.boolean().default(false),
});
export type ApplyLastRequest = z.infer<typeof ApplyLastRequest>;
export const ApplyPermitRequest = z.object({ page: ApplyPage });
export type ApplyPermitRequest = z.infer<typeof ApplyPermitRequest>;
export type ApplyPermit = { permit: string; until: string } | { permit: null; reason: string };
export const ApplySentRequest = z.object({
  /** the site said it has the application */
  confirmed: z.boolean(),
  /** I pressed it myself, in the tab */
  byMe: z.boolean().default(false),
  /** it was never pressed (the page had changed): back to me */
  pressed: z.boolean().default(true),
  /** the form is still there and shows what is wrong: it was not taken */
  refused: z.boolean().default(false),
  says: z.string().max(400).default(''),
});
export type ApplySentRequest = z.infer<typeof ApplySentRequest>;
export const ApplyStopRequest = z.object({
  need: z.enum(APPLY_NEEDS).nullable(),
  reason: z.string().max(400),
  /** closed: no such job any more */
  skipped: z.boolean().default(false),
});
export type ApplyStopRequest = z.infer<typeof ApplyStopRequest>;
export const ApplyChangedRequest = z.object({ page: ApplyPage });
export type ApplyChangedRequest = z.infer<typeof ApplyChangedRequest>;
export const ApplyWayRequest = z.object({ page: ApplyPage });
export type ApplyWayRequest = z.infer<typeof ApplyWayRequest>;
export interface ApplyWay {
  n: number | null;
}

/** What the pilot is asked to get done (spec 0036, "The pilot"). */
export const APPLY_GOALS = ['open', 'go', 'set', 'login', 'sent'] as const;
export type ApplyGoal = (typeof APPLY_GOALS)[number];
export const ApplyThing = z.object({
  n: z.number().int().min(0),
  /** button, link, box, tick, choice, option, file, thing */
  is: z.string().max(12),
  text: z.string().max(160),
  value: z.string().max(200).default(''),
  /** switched off, chosen, or could send the form */
  off: z.boolean().default(false),
  on: z.boolean().default(false),
  sends: z.boolean().default(false),
  /** it is in the picture */
  seen: z.boolean().default(true),
});
export type ApplyThing = z.infer<typeof ApplyThing>;
export const ApplyStepRequest = z.object({
  page: ApplyPage,
  things: z.array(ApplyThing).max(160),
  /** a picture of the tab, small; never of a page with a password or a code box */
  shot: z
    .string()
    .max(1_600_000)
    .regex(/^data:image\/(jpeg|png|webp);base64,/)
    .nullable()
    .default(null),
  goal: z.enum(APPLY_GOALS),
  /** goal "set": the answer the page did not take */
  set: z
    .object({ label: z.string().max(600), value: z.string().max(6000) })
    .nullable()
    .default(null),
  /** what went wrong, in the hand's words */
  trouble: z.string().max(600).default(''),
  /** what was done already on this page */
  past: z.array(z.string().max(200)).max(20).default([]),
  /** the same step is asked about again while it is being worked out */
  turn: z.string().max(60),
});
export type ApplyStepRequest = z.infer<typeof ApplyStepRequest>;
export type ApplyStep =
  | { pending: true }
  | { pending: false; act: 'press'; n: number }
  | { pending: false; act: 'type'; n: number; text: string }
  | { pending: false; act: 'key'; key: 'Enter' | 'Escape' | 'ArrowDown' | 'Tab' }
  | { pending: false; act: 'scroll'; down: boolean }
  /** this one sends it: only marked, pressed later with a permit */
  | { pending: false; act: 'send'; n: number }
  /** refused: said to the pilot at the next step */
  | { pending: false; act: 'no'; why: string }
  | { pending: false; act: 'wait' | 'done' | 'closed' }
  | { pending: false; act: 'person'; need: ApplyNeed; why: string }
  | { pending: false; act: 'stuck'; why: string };
export const ApplyCodeRequest = z.object({ host: z.string().min(3).max(253) });
export type ApplyCodeRequest = z.infer<typeof ApplyCodeRequest>;
export interface ApplyCode {
  code: string | null;
  link: string | null;
}
