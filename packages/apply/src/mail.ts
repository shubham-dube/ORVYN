import type { ApplyMailKind } from '@orvyn/contracts';
import { norm } from './text';

/** Hiring systems that write on an employer's behalf. */
export const HIRING_SENDERS = [
  'greenhouse-mail.io',
  'us.greenhouse-mail.io',
  'eu.greenhouse-mail.io',
  'greenhouse.io',
  'hire.lever.co',
  'lever.co',
  'ashbyhq.com',
  'workablemail.com',
  'workable.com',
  'myworkday.com',
  'myworkdayjobs.com',
  'smartrecruiters.com',
  'icims.com',
  'successfactors.com',
  'successfactors.eu',
  'oraclecloud.com',
  'taleo.net',
  'eightfold.ai',
  'teamtailor-mail.com',
  'recruitee.com',
  'bamboohr.com',
  'jobvite.com',
  'hackerrank.com',
  'hackerrankforwork.com',
  'hackerearth.com',
  'codility.com',
  'codesignal.com',
  'testgorilla.com',
  'calendly.com',
  'goodtime.io',
  'modernloop.io',
  'keka.com',
  'darwinbox.in',
  'zohorecruit.com',
  'zohorecruit.in',
];
export const MAIL_SUBJECTS = [
  'interview',
  'assessment',
  'application',
  'shortlisted',
  'coding challenge',
  'online test',
  'offer letter',
  'job offer',
  'next steps',
];

export interface ReadMail {
  from: string;
  subject: string;
  text: string;
  at: string;
}
export const senderOf = (from: string) => {
  const email = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  return {
    email,
    host: email.split('@')[1] ?? '',
    name: from
      .replace(/<[^>]*>/, '')
      .replace(/"/g, '')
      .trim(),
  };
};
export const hostIn = (host: string, list: readonly string[]) =>
  list.some((d) => host === d || host.endsWith(`.${d}`));

const MONEY =
  /\b(registration|processing|security|training|refundable|onboarding|verification|document(ation)?) (fee|deposit|charge|amount)|pay (rs|inr|₹|\$)|(send|share|provide).{0,40}\b(otp|one[- ]time (code|password)|bank (account )?details|card number|cvv|upi pin)|gift cards?|western union/i;
const REJECT =
  /(not (be )?(moving|move|proceed|progress|go(ing)?|continu\w*) (forward|ahead|further|with)|decided (not to|to (move|proceed|go|pursue).{0,30}(other|another))|(will|are|have) not (be )?(select|shortlist|progress)|unfortunately.{0,200}(application|candidat|position|role|other|time)|position has (been|already) (filled|closed)|other (candidates|applicants) (whose|who|that)|regret to inform|not (been )?(selected|shortlisted|successful)|no longer (under consideration|being considered))/is;
const OFFER =
  /(pleased|happy|delighted|excited|thrilled) to (offer|extend).{0,60}(you|offer|position|role)|offer letter|letter of offer|job offer|formal offer/i;
const TEST =
  /(online|coding|technical|skills?|take[- ]home|aptitude|programming) (test|assessment|challenge|assignment|exercise)|hacker ?rank|hacker ?earth|codility|codesignal|test ?gorilla|complete (the|this|your|an) (assessment|test|assignment|challenge)/i;
const INTERVIEW =
  /(schedule|book|arrange|set up|invite you|invitation|confirm(ed|ing)?|choose|pick|select|reschedul\w*).{0,80}\b(interview|call|chat|conversation|slot|time)\b|\binterview\b.{0,80}(invit|schedul|confirm|with|on|at|round|details)|(phone|video|technical|hr|first|final|screening|intro\w*|recruiter) (interview|screen|call|round)|calendly\.com/i;
const RECEIVED =
  /(thank(s| you) for (applying|your (application|interest|submission))|(we('ve| have)?|has been) (received|submitted).{0,40}(application|resume)|application (was |has been |is )?(received|submitted|confirmation|sent)|received your application|successfully (applied|submitted))/i;
const QUESTION =
  /(could|can|would) you (please )?(share|send|confirm|provide|let (us|me) know|reply|clarify)|please (reply|respond|share|confirm|provide|send)|(we|i) (need|require).{0,40}from you/i;

/** What the mail is, by rules. null = the rules can't place it (AI reads it, as data). Only what is certain is said here. */
export function kindOfMail(m: ReadMail): ApplyMailKind | null {
  const s = m.subject;
  const all = `${s}\n${m.text}`;
  if (MONEY.test(all)) return 'fake';
  if (REJECT.test(all) && !OFFER.test(s)) return 'rejection';
  if (OFFER.test(all)) return /offer/i.test(s) || /offer letter/i.test(all) ? 'offer' : null;
  // "Thank you for applying. If we like it we will schedule an interview": what will be is not what is
  const now = all.replace(
    /[^.!?\n]*\b(if|should|may|might|in case|whether|once we|after we)\b[^.!?\n]*[.!?\n]/gi,
    ' ',
  );
  const got = RECEIVED.test(all);
  if (TEST.test(now)) return got && !TEST.test(s) ? null : 'test';
  if (INTERVIEW.test(now) && !(got && !INTERVIEW.test(s) && !/interview/i.test(s)))
    return /interview|call|chat|slot|time/i.test(now) ? 'interview' : null;
  if (got) return 'confirmation';
  if (QUESTION.test(now)) return null;
  return null;
}

export interface JobRef {
  id: string;
  company: string;
  role: string;
  /** hosts this application lives on */
  hosts: string[];
  at: string;
  state: string;
}
const LEGAL_END =
  / (inc|llc|ltd|limited|pvt|private|gmbh|corp|corporation|co|technologies|technology|labs|solutions)( .*)?$/;
const shortName = (c: string) => norm(c).replace(LEGAL_END, '');
/** Whose application this mail is about; null unless one fits clearly better than the others. */
export function matchMail(m: ReadMail, jobs: JobRef[]): JobRef | null {
  const { host, name, email } = senderOf(m.from);
  const head = ` ${norm(`${name} ${m.subject}`)} `;
  const body = ` ${norm(m.text.slice(0, 6000))} `;
  const hostWord = norm(host.split('.').slice(-2)[0] ?? '');
  const shared = hostIn(host, HIRING_SENDERS);
  const scored = jobs
    .map((j) => {
      const c = shortName(j.company);
      if (c.length < 2) return { j, n: 0 };
      let n = 0;
      if (head.includes(` ${c} `)) n += 4;
      if (
        !shared &&
        hostWord &&
        (hostWord === c.replace(/ /g, '') || (c.length > 4 && hostWord.startsWith(c.replace(/ /g, ''))))
      )
        n += 4;
      if (
        email
          .split('@')[0]!
          .replace(/[^a-z0-9]/g, '')
          .includes(c.replace(/ /g, '')) &&
        c.length > 3
      )
        n += 3;
      if (body.includes(` ${c} `)) n += c.length > 3 ? 2 : 1;
      const r = norm(j.role);
      if (n && r.length > 3 && (head.includes(` ${r} `) || body.includes(` ${r} `))) n += 2;
      if (n && Date.parse(j.at) > Date.parse(m.at) + 3_600_000) n = 0; // it was not sent yet
      return { j, n };
    })
    .filter((x) => x.n >= 3)
    .sort((a, b) => b.n - a.n || b.j.at.localeCompare(a.j.at));
  if (!scored.length) return null;
  const top = scored[0]!;
  const rival = scored[1];
  // two applications at one employer and no role named: the newest; two employers equally likely: nobody's
  if (rival && rival.n === top.n && shortName(rival.j.company) !== shortName(top.j.company)) return null;
  return top.j;
}

/** The sign-in or verification code in a mail, or the link that verifies; only when the mail is about that. */
export function codeIn(m: ReadMail, hosts: string[]): { code: string | null; link: string | null } {
  const all = `${m.subject}\n${m.text}`;
  if (
    !/(verif|confirm|activat|security|one[- ]time|sign[- ]?in|log[- ]?in|passcode|\bcode\b|\botp\b)/i.test(
      all,
    )
  )
    return { code: null, link: null };
  const near =
    /(?:code|passcode|otp|pin)[^\n\d]{0,60}?\b(\d{4,8})\b/i.exec(all)?.[1] ??
    /\b(\d{4,8})\b[^\n\d]{0,40}(?:is your|code|passcode)/i.exec(all)?.[1] ??
    /(?:code|passcode)\s*(?:is|:)?\s*\n\s*([A-Z0-9]{5,8})\b/.exec(all)?.[1] ??
    null;
  const link =
    [...all.matchAll(/https:\/\/[^\s<>"')\]]+/g)]
      .map((x) => x[0].replace(/[.,;]+$/, ''))
      .find((u) => {
        try {
          const h = new URL(u).hostname;
          return (
            hostIn(h, hosts) && /(verif|confirm|activat|validate|token)/i.test(u) && !/unsubscribe/i.test(u)
          );
        } catch {
          return false;
        }
      }) ?? null;
  return { code: near, link };
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
/** Does the mail itself say this day and time? A time AI made up is never shown (ADR-0032). `iso` has its own offset. */
export function saysTime(text: string, iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return false;
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  const [mo, d, h, mi] = [Number(m[2]), Number(m[3]), Number(m[4]), m[5]!];
  const mon = MONTHS[mo - 1]!;
  const day =
    new RegExp(`\\b0?${d}(st|nd|rd|th)?( of)?[ ,.-]+${mon}`).test(t) ||
    new RegExp(`\\b${mon}[a-z]*\\.?[ ,]+0?${d}(st|nd|rd|th)?\\b`).test(t) ||
    new RegExp(`\\b0?${d}[/.-]0?${mo}[/.-](${m[1]}|${m[1]!.slice(2)})\\b`).test(t) ||
    new RegExp(`\\b0?${mo}/0?${d}/(${m[1]}|${m[1]!.slice(2)})\\b`).test(t) ||
    t.includes(`${m[1]}-${m[2]}-${m[3]}`);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ap = h < 12 ? 'a' : 'p';
  const time =
    new RegExp(`\\b0?${h12}[:.]${mi} ?${ap}\\.?m`).test(t) ||
    (mi === '00' && new RegExp(`\\b0?${h12} ?${ap}\\.?m`).test(t)) ||
    new RegExp(`\\b0?${h}[:.]${mi}\\b(?! ?[ap]\\.?m)`).test(t) ||
    // "4:00 - 4:30 PM"
    new RegExp(`\\b0?${h12}([:.]${mi})? ?(-|–|to) ?\\d{1,2}([:.]\\d{2})? ?${ap}\\.?m`).test(t);
  return day && time;
}
/** The day alone, for "by Sunday 3 January". */
export const saysDay = (text: string, date: string) => saysTime(`${text} 12:00`, `${date}T12:00`);

const ASIDE =
  /unsubscribe|privacy|preferences|terms|linkedin\.com\/company|facebook|twitter|instagram|\.(png|jpe?g|gif)\b/i;
/** The one link that matters in an interview or test mail; shown with its host, never opened for me. */
export function mainLink(text: string, kind: ApplyMailKind): string | null {
  const urls = [...text.matchAll(/https:\/\/[^\s<>"')\]]+/g)]
    .map((x) => x[0].replace(/[.,;]+$/, ''))
    .filter((u) => !ASIDE.test(u) && u.length < 1500);
  const good =
    kind === 'test'
      ? /hackerrank|hackerearth|codility|codesignal|testgorilla|assessment|test|challenge/i
      : /meet\.google|zoom\.us|teams\.(microsoft|live)|calendly|webex|goodtime|modernloop|interview|schedul|book/i;
  return urls.find((u) => good.test(u)) ?? null;
}
