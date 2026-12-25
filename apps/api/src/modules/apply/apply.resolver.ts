import { Injectable, Logger } from '@nestjs/common';
import type { ApplyField, ApplyQuestionView, ApplyScope, ApplySettings, FillFact } from '@orvyn/contracts';
import {
  asksMyself,
  answerKey,
  bestOption,
  byRules,
  choose,
  claimsNever,
  declineIn,
  factKeyFor,
  fieldKey,
  forWriting,
  groundProblems,
  isLong,
  isPromise,
  type Known,
  legalKind,
  norm,
  opensWeak,
  saysWeak,
  plainLabel,
  relevant,
  resumeFor,
  type Section,
  wantsResume,
  worthWriting,
  yesIn,
} from '@orvyn/apply';
import { z } from 'zod';
import { AiBadAnswer, AiOff, AiPaused, AiService, ModelHttpError } from '../ai/ai.service';
import type { Ans, App, Blob, Learned, Profile } from './apply.store';

/** Questions whose answer is a fact about me that only I know: AI may find an earlier answer, never make one up. */
const ONLY_ME =
  /years? of|how many|how much|salary|compensation|\bctc\b|\bpay\b|sponsor|visa|authori[sz]|right to work|convict|criminal|felony|disabilit|veteran|gender|\brace\b|ethnic|relative|family member|referr|over 18|18 years|\bage\b|date of birth|passport|aadhaar|\bpan\b|notice period|relocat|start date|when can you|available|availability|previously (worked|applied|interviewed)|ever (worked|applied|been)|current(ly)? employ|signature|sign here|initials|password|ssn|social security|national id|emergency|bank|non-?compete|agree|consent|certify|confirm/i;
/** An answer that is only true for one country. */
const BY_COUNTRY =
  /sponsor|visa|authori[sz]|right to work|eligible to work|work permit|salary|compensation|\bctc\b|\bpay\b/i;
const ABOUT_THEM =
  /^why\b|\bwhy (do|are|would) you|interests? you (in|about)|excite|motivat|cover letter|this (role|position|company|job)|our (company|team|mission|product)|join us/i;

/** How far an answer I gave reaches (spec 0036: a fact everywhere; an answer about one employer is an example). */
export function scopeOf(q: string, a: string, company: string): ApplyScope {
  const l = norm(q);
  if ((company && ` ${l} `.includes(` ${norm(company)} `)) || ABOUT_THEM.test(q) || a.length > 280)
    return 'example';
  return BY_COUNTRY.test(q) ? 'country' : 'all';
}

/** Every field of a page with its name on this application; a label seen twice gets a number. */
export function keyed(fields: ApplyField[]): { key: string; f: ApplyField; dup: boolean }[] {
  const seen = new Map<string, number>();
  return fields.map((f) => {
    const k = fieldKey(f);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return { key: n > 1 ? `${k}#${n}` : k, f, dup: n > 1 };
  });
}

export interface Ctx {
  ownerId: string;
  app: App;
  blob: Blob;
  settings: ApplySettings;
  profile: Profile;
  sections: Section[];
  facts: FillFact[];
  bank: Learned[];
}
export interface Resolved {
  answers: Record<string, Ans>;
  open: Record<string, ApplyQuestionView>;
  /** lists whose options must be read first */
  look: string[];
  usedBank: string[];
}

const Match = z.object({
  items: z
    .array(
      z.object({
        i: z.number().int(),
        fact: z.string().nullish(),
        answer: z.number().int().nullish(),
      }),
    )
    .max(200),
});
const Wrote = z.object({
  items: z
    .array(
      z.object({
        i: z.number().int(),
        answer: z
          .union([z.string(), z.array(z.string())])
          .nullish()
          .transform((v) => (Array.isArray(v) ? v.join(' | ') : (v ?? ''))),
        refs: z.array(z.string()).default([]),
      }),
    )
    .max(60),
});
export const JobRead = z.object({
  company: z.string().max(200).default(''),
  role: z.string().max(200).default(''),
  location: z.string().max(200).default(''),
  country: z.string().max(60).nullish(),
  needs: z
    .array(z.object({ need: z.string().max(300), section: z.string().max(12).nullish() }))
    .max(20)
    .default([]),
});

interface Item {
  key: string;
  f: ApplyField;
  options: string[];
}
const HEARD = [
  'Career Site',
  'Careers page',
  'Company website',
  'Corporate website',
  'Job board',
  'Internet',
  'Other',
];
const WORDS = { short: 60, normal: 120, long: 200 } as const;

/** Which answer goes in which field (spec 0036, "How a field gets its answer"): rules first, AI last, me after that. */
@Injectable()
export class ApplyResolver {
  private readonly log = new Logger('apply');
  constructor(private readonly ai: AiService) {}

  /** AI that is paused, off or down is no error here: the question comes to me instead. */
  private async ask<T>(run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (e) {
      if (
        e instanceof AiPaused ||
        e instanceof AiOff ||
        e instanceof AiBadAnswer ||
        e instanceof ModelHttpError ||
        (e instanceof Error && ['TimeoutError', 'AbortError', 'TypeError'].includes(e.name))
      ) {
        this.log.warn(`AI: ${e.name} ${e.message.slice(0, 120)}`);
        return null;
      }
      throw e;
    }
  }

  /** Reads the job once: who, what, where, and what they want against what I have. */
  async job(c: Ctx, title: string) {
    const text = c.blob.job.text;
    if (text.length < 200) return null;
    const mine = relevant(c.sections, text, 9000);
    return this.ask(() =>
      this.ai.complete({
        ownerId: c.ownerId,
        task: 'apply.job',
        system: `Read a job page for a person who applies to it. Answer {"company","role","location","country","needs"}.
company: the employer (not the hiring website); role: the job's title as written; location as written; country: the ISO two-letter code of
the job's country, or null when the page does not say. needs: the 4 to 7 things this employer asks for that matter most, each
{"need": a few plain words, "section": the id of the part of the PERSON that shows it best, or null when none does}.
needs is [] when the page is only a form and does not describe the job; what the form asks for is no need.`,
        data: [
          { type: 'text', text: `PAGE TITLE: ${title}\nJOB PAGE\n${text.slice(0, 14_000)}` },
          {
            type: 'text',
            text: `PERSON\n${mine.map((s) => `[${s.id}] ${s.title}\n${forWriting(s.text).slice(0, 900)}`).join('\n\n')}`,
          },
        ],
        schema: JobRead,
        maxTokens: 1200,
      }),
    );
  }

  known(c: Ctx): Known {
    return {
      facts: Object.fromEntries(c.facts.map((f) => [f.key, f.value])),
      prefs: c.profile.prefs,
      employers: c.profile.employers,
      job: { company: c.app.company, role: c.app.role, country: c.app.country },
    };
  }

  async resolve(c: Ctx, fields: ApplyField[]): Promise<Resolved> {
    const out: Resolved = { answers: {}, open: {}, look: [], usedBank: [] };
    const known = this.known(c);
    const all = keyed(fields);
    const splitPhone = fields.some(
      (f, i) =>
        factKeyFor(f.label) === 'phone_country' ||
        (/^country$/i.test(plainLabel(f.label)) && factKeyFor(fields[i + 1]?.label ?? '') === 'phone'),
    );
    const left: Item[] = [];
    const base = (f: ApplyField, options: string[]): Omit<Ans, 'key' | 'value' | 'source' | 'from'> => ({
      label: f.label,
      type: f.type,
      options: options.slice(0, 60),
      ai: null,
      long: isLong(f),
      refs: [],
      required: f.required,
      edited: false,
      done: false,
      max: f.max,
    });
    const ask = (
      key: string,
      f: ApplyField,
      options: string[],
      why: string,
      legal: ApplyQuestionView['legal'] = null,
    ) => {
      out.open[key] = {
        key,
        label: f.label,
        type: f.type,
        options: options.slice(0, 200),
        why,
        legal,
        canWrite:
          !legal &&
          !c.blob.noAi &&
          !asksMyself(f.label) &&
          !f.options.length &&
          ['text', 'textarea'].includes(f.type) &&
          !ONLY_ME.test(f.label),
      };
    };

    for (const { key, f: raw, dup } of all) {
      const before = c.blob.answers[key];
      const options = raw.options.length ? raw.options : (c.blob.options[key] ?? []);
      const f = { ...raw, options };
      const give = (a: Pick<Ans, 'value' | 'source' | 'from'> & Partial<Ans>) => {
        out.answers[key] = { key, ...base(f, options), ...a };
      };
      // 0. what this application already has: mine, or worked out on an earlier try
      if (
        before &&
        (before.value || before.decline || before.file) &&
        !(c.blob.tries[key] && before.source !== 'you' && !before.done)
      ) {
        out.answers[key] = {
          ...before,
          options: options.length ? options.slice(0, 60) : before.options,
          required: f.required,
        };
        continue;
      }
      if (f.type === 'file') {
        const said = wantsResume(f.label);
        const r = said ? resumeFor(c.profile.resumes, c.app.role) : null;
        if (r)
          give({
            value: r.name,
            source: 'resume',
            from: r.roles ? `Resume for ${r.roles}` : 'Your resume',
            file: { fileId: r.fileId, name: r.name },
          });
        else if (f.required && !f.value)
          ask(key, f, [], said ? 'No resume is uploaded in ORVYN yet' : 'It wants a file I don’t have');
        continue;
      }
      // 1. promises and agreements: never guessed
      if (isPromise(f)) {
        if (f.required && !f.value)
          ask(
            key,
            f,
            options,
            'It asks you to promise that no AI helped. ORVYN never promises that for you.',
          );
        continue;
      }
      const legal = legalKind(f);
      if (legal) {
        const mine = c.settings.legal[legal] === 'agree';
        const yes = f.type === 'checkbox' ? 'yes' : yesIn(options);
        if (f.value) continue;
        if (mine && yes && (f.required || legal !== 'marketing'))
          give({ value: yes, source: 'pref', from: `Your standing answer: ${legal}` });
        else if (f.required)
          ask(
            key,
            f,
            options,
            mine ? 'It is not plain which choice agrees' : 'A legal agreement you answer yourself',
            legal,
          );
        continue;
      }
      // 2. my details and preferences
      const by = dup && !/^(email|phone)/.test(factKeyFor(f.label) ?? '') ? null : byRules(f, known);
      if (by && 'value' in by) {
        let value = by.value;
        if (splitPhone && factKeyFor(f.label) === 'phone')
          value = value.replace(/^\+\d{1,3}[\s-]+/, '').replace(/[\s-]/g, '');
        // the site filled it from my resume and means the same: leave it
        give({
          value,
          source: by.source,
          also:
            /hear|learn|find|to know|source|referral/i.test(f.label) && by.value === c.profile.prefs.heard
              ? HEARD
              : undefined,
          from: by.from,
          hint: ['city', 'university', 'state'].includes(factKeyFor(f.label) ?? '')
            ? [known.facts.state, known.facts.country].filter(Boolean).join('|')
            : undefined,
        });
        continue;
      }
      if (by && 'decline' in by) {
        const o = options.length ? declineIn(options) : null;
        give({ value: o ?? 'Prefer not to say', source: 'pref', from: by.from, decline: true });
        continue;
      }
      if (by && 'leave' in by) continue;
      if (f.type === 'select' && !options.length && (f.required || !c.blob.tries[key])) {
        if (f.required && !(key in c.blob.options)) {
          out.look.push(key);
          continue;
        }
      }
      // 3. exactly this question, answered before
      const hit = this.exact(c, f);
      if (hit) {
        give({
          value: hit.value,
          source: 'learned',
          from: `You answered this on ${hit.row.at.slice(0, 10)}`,
        });
        out.usedBank.push(hit.row.id);
        continue;
      }
      if (f.value) {
        if (f.required) give({ value: f.value, source: 'page', from: 'It was already there', done: true });
        continue;
      }
      if (by && 'ask' in by) {
        ask(key, f, options, by.ask);
        continue;
      }
      if (f.required || (worthWriting(f) && c.settings.aiWrites === 'always' && !c.blob.noAi))
        left.push({ key, f, options });
    }
    if (!left.length) return out;

    // 4. the same question in other words: AI sees labels and names, never a value
    const rest = await this.match(c, left, out, base);
    // 5. an answer written or chosen for this job
    const writes = c.settings.aiWrites === 'always' && !c.blob.noAi && c.sections.length > 0;
    const may = writes
      ? rest.filter(
          (x) =>
            !ONLY_ME.test(x.f.label) &&
            !asksMyself(x.f.label) &&
            x.f.type !== 'number' &&
            x.f.type !== 'date',
        )
      : [];
    const wrote = may.length ? await this.write(c, may) : {};
    for (const x of rest) {
      const w = wrote[x.key];
      if (w && 'value' in w)
        out.answers[x.key] = {
          key: x.key,
          ...base(x.f, x.options),
          value: w.value,
          source: 'ai',
          from: 'Written for this job',
          ai: x.options.length ? 'picked' : 'wrote',
          refs: w.refs,
        };
      else if (x.f.required)
        ask(
          x.key,
          x.f,
          x.options,
          w?.why ??
            (c.blob.noAi
              ? 'This form does not want AI, so nothing is drafted'
              : asksMyself(x.f.label)
                ? 'They ask you to write this one yourself, so nothing is drafted'
                : ONLY_ME.test(x.f.label)
                  ? 'Only you know this; you are asked once'
                  : 'Nothing in your profile answers this'),
        );
    }
    return out;
  }

  private exact(c: Ctx, f: ApplyField): { value: string; row: Learned } | null {
    const k = answerKey(f.label);
    for (const row of c.bank) {
      if (answerKey(row.q) !== k || !this.holds(c, row)) continue;
      const value = this.fit(f, row.a);
      if (value) return { value, row };
    }
    return null;
  }
  /** May this answer of mine be used for this job? */
  private holds(c: Ctx, r: Learned) {
    return r.scope === 'all' || (r.scope === 'country' && !!r.country && r.country === c.app.country);
  }
  private fit(f: ApplyField, a: string): string | null {
    if (f.type === 'multi') {
      const got = a.split(' | ').map((x) => bestOption(x, f.options));
      return got.length && got.every(Boolean) ? got.join(' | ') : null;
    }
    if (f.options.length) return bestOption(a, f.options);
    if (f.type === 'number') return a.match(/^\D{0,3}(\d[\d,]*(\.\d+)?)\D*$/)?.[1]?.replace(/,/g, '') ?? null;
    if (f.type === 'checkbox') return /^(yes|true|on)$/i.test(a) ? 'yes' : null;
    return f.max && a.length > f.max ? null : a;
  }

  private async match(
    c: Ctx,
    left: Item[],
    out: Resolved,
    base: (f: ApplyField, o: string[]) => Omit<Ans, 'key' | 'value' | 'source' | 'from'>,
  ): Promise<Item[]> {
    const bank = c.bank.filter((r) => this.holds(c, r)).slice(0, 250);
    const items = left.filter((x) => !isLong(x.f));
    if (!items.length || (!bank.length && !c.facts.length)) return left;
    const r = await this.ask(() =>
      this.ai.complete({
        ownerId: c.ownerId,
        task: 'apply.match',
        system: `Match questions of a job application to things a person has already said. You see names only, never values.
For each question give {"i", "fact": the name of the fact that IS its answer or null, "answer": the number of an earlier question
that asks the SAME thing or null}. "How soon can you join?" and "Notice period?" are the same; "Years of Python" and "Years of Java"
are not, nor are the same questions about different countries. A wrong match is much worse than none: if in doubt, null.
Answer {"items":[…]}.`,
        data: [
          {
            type: 'text',
            text: JSON.stringify({
              questions: items.map((x, i) => ({
                i,
                label: x.f.label.slice(0, 300),
                type: x.f.type,
                options: x.options.slice(0, 12),
              })),
              facts: c.facts.map((f) => ({ name: f.key, label: f.label })),
              earlier: bank.map((b, i) => ({ n: i, question: b.q.slice(0, 200) })),
            }),
          },
        ],
        schema: Match,
        maxTokens: 1500,
      }),
    );
    const done = new Set<string>();
    for (const m of r?.items ?? []) {
      const x = items[m.i];
      if (!x || done.has(x.key)) continue;
      const row = m.answer == null ? undefined : bank[m.answer];
      const fact = m.fact ? c.facts.find((f) => f.key === m.fact) : undefined;
      const f = { ...x.f, options: x.options };
      // two different numbers in the two questions ("5 years", "2 years") are two different questions
      const nums = (s: string) => (s.match(/\d+/g) ?? []).join();
      if (row && nums(row.q) === nums(f.label)) {
        const value = this.fit(f, row.a);
        if (value) {
          out.answers[x.key] = {
            key: x.key,
            ...base(f, x.options),
            value,
            source: 'learned',
            from: `Same as “${row.q.slice(0, 80)}”, answered ${row.at.slice(0, 10)}`,
          };
          out.usedBank.push(row.id);
          done.add(x.key);
          continue;
        }
      }
      if (fact) {
        const value = f.options.length ? choose(fact.value, f.options) : this.fit(f, fact.value);
        if (value) {
          out.answers[x.key] = {
            key: x.key,
            ...base(f, x.options),
            value,
            source: 'fact',
            from: `My details: ${fact.label}`,
          };
          done.add(x.key);
        }
      }
    }
    return left.filter((x) => !done.has(x.key));
  }

  /** Long answers by the better writer, choices and one-liners by the cheap one. Each is checked against my profile. */
  private async write(
    c: Ctx,
    items: Item[],
    how = '',
  ): Promise<Record<string, { value: string; refs: string[] } | { why: string }>> {
    const long = items.filter((x) => isLong(x.f));
    const short = items.filter((x) => !isLong(x.f));
    const parts = await Promise.all([
      long.length ? this.compose(c, long, 'apply.answer', how) : {},
      short.length ? this.compose(c, short, 'apply.pick', how) : {},
    ]);
    return Object.assign({}, ...parts) as Record<string, { value: string; refs: string[] } | { why: string }>;
  }

  private async compose(c: Ctx, items: Item[], task: 'apply.answer' | 'apply.pick', how: string) {
    const out: Record<string, { value: string; refs: string[] } | { why: string }> = {};
    const questions = items.map((x) => x.f.label).join('\n');
    const sections = relevant(
      c.sections,
      `${questions}\n${c.blob.job.wants.map((w) => w.need).join('\n')}\n${c.blob.job.text.slice(0, 6000)}`,
      task === 'apply.answer' ? 14_000 : 9000,
    );
    const like = c.bank.filter((b) => b.scope === 'example').slice(0, 4);
    const words = WORDS[c.settings.length];
    const system = `You write a person's answers on a job application, in the first person, to give them the best honest chance with THIS employer.
Work out what each question really checks and what this employer wants, then answer with the parts of the PROFILE that show it best: concrete
work, what they did, what came of it. Specific, warm and plain; no clichés, no flattery, no restating the question. Never use an em dash.
Hard rules: every claim about the person must be in the PROFILE. Never add a number, employer, date, tool, skill or feeling about a past event
that is not written there. Open with the strongest true thing they did that bears on the question, never with what they lack. Say that
something is missing only when the question asks for it outright, in half a sentence after the closest thing they did. For an
"optional" question the PROFILE has no good answer to give "": an empty box is better than a weak one. Any other question in words needs
an answer: build it on the closest thing they did, and give "" only when nothing comes near.
A question with "options": answer with exactly one of them, word for word (type "multi": a list of them), only if the PROFILE shows it; else "".
"Yes" needs work written in the PROFILE that is exactly what was asked, not something near it: a GitHub account is no open source
contribution, a course is no work experience. When the PROFILE does not say it, give "" and the person is asked.
Length: about ${words} words for a long answer unless the question says otherwise; one short line for type "text". Keep under "max" characters when it is given.
${c.profile.prefs.voice ? `How the person likes to sound: ${c.profile.prefs.voice}\n` : ''}${how ? `This time: ${how}\n` : ''}Answer {"items":[{"i", "answer", "refs": ids of the PROFILE parts it rests on}]}.`;
    const data = [
      {
        type: 'text' as const,
        text: `JOB: ${c.app.role} at ${c.app.company}${c.app.location ? `, ${c.app.location}` : ''}\n${c.blob.job.text.slice(0, 9000)}`,
      },
      {
        type: 'text' as const,
        text: `PROFILE\n${sections.map((s) => `[${s.id}] ${s.title}${s.path ? ` (${s.path})` : ''}\n${forWriting(s.text).slice(0, 3500)}`).join('\n\n')}`,
      },
      ...(like.length
        ? [
            {
              type: 'text' as const,
              text: `HOW THE PERSON ANSWERED OTHER EMPLOYERS (for tone and content, never to copy)\n${like.map((b) => `Q: ${b.q}\nA: ${b.a.slice(0, 700)}`).join('\n\n')}`,
            },
          ]
        : []),
    ];
    const ground = {
      mine: [
        ...c.sections.filter((s) => !s.careful).map((s) => `${s.title}\n${s.text}`),
        ...c.facts.map((f) => f.value),
        ...c.bank.map((b) => b.a),
      ].join('\n'),
      job: c.blob.job.text,
      company: c.app.company,
      role: c.app.role,
    };
    const ids = new Set(sections.map((s) => s.id));
    let ask = items;
    let notes = '';
    let by = task;
    for (let round = 0; round < 2 && ask.length; round++) {
      const run = (by: typeof task) =>
        this.ask(() =>
          this.ai.complete({
            ownerId: c.ownerId,
            task: by,
            system,
            data: [
              ...data,
              {
                type: 'text',
                text: `QUESTIONS\n${JSON.stringify(ask.map((x, i) => ({ i, question: x.f.label, type: x.f.type, ...(x.f.required ? {} : { optional: true }), ...(x.options.length ? { options: x.options.slice(0, 80) } : {}), ...(x.f.max ? { max: x.f.max } : {}) })))}${notes}`,
              },
            ],
            schema: Wrote,
            maxTokens: Math.min(6000, 500 + ask.length * words * 3),
            cache: false,
            once: by === 'apply.answer',
          }),
        );
      // the better writer is sometimes busy; the other one's words pass the same checks
      let r = await run(by);
      if (!r && by === 'apply.answer') r = await run((by = 'apply.pick'));
      if (!r) {
        for (const x of ask) out[x.key] ??= { why: 'AI could not be asked just now' };
        break;
      }
      const again: Item[] = [];
      const bad: string[] = [];
      ask.forEach((x, i) => {
        const w = r.items.find((y) => y.i === i);
        const refs = (w?.refs ?? []).map((s) => s.replace(/[[\]]/g, '')).filter((s) => ids.has(s));
        const v = this.check(x, w?.answer.trim() ?? '', refs, ground, c.profile.never, round === 0);
        if ('value' in v)
          out[x.key] = { value: v.value, refs: refs.map((id) => sections.find((s) => s.id === id)!.title) };
        else {
          out[x.key] = { why: v.why };
          if (v.retry) {
            bad.push(`Question ${again.length}: ${v.why}`);
            again.push(x);
          }
        }
      });
      ask = again;
      notes = `\n\nYour earlier answers were refused by a check. Write them again without these:\n${bad.join('\n')}`;
    }
    return out;
  }

  private check(
    x: Item,
    answer: string,
    refs: string[],
    ground: Parameters<typeof groundProblems>[1],
    never: string[],
    first: boolean,
  ): { value: string } | { why: string; retry: boolean } {
    const no = { why: 'Nothing in your profile answers this', retry: false };
    if (!answer) return no;
    if (!refs.length)
      return { why: 'AI could not say where in your profile its answer comes from', retry: true };
    if (x.options.length) {
      const picks = (x.f.type === 'multi' ? answer.split(' | ') : [answer]).map((a) =>
        bestOption(a, x.options),
      );
      if (!picks.length || picks.some((p) => !p))
        return { why: 'AI’s choice is not one of the options', retry: true };
      const value = picks.join(' | ');
      // "Yes" to "Do you know Kubernetes?" claims Kubernetes
      const claim = /^no\b/i.test(value) ? '' : `I ${/^yes\b/i.test(value) ? x.f.label : value}`;
      const bad = claim
        ? [
            ...claimsNever(claim, never),
            ...groundProblems(claim, { ...ground, job: `${ground.job}\n${x.f.label}` }).filter(
              (p) => !p.startsWith('“'),
            ),
          ]
        : [];
      return bad.length ? { why: `Not certain from your profile (${bad[0]})`, retry: false } : { value };
    }
    if (x.f.max && answer.length > x.f.max)
      return { why: `it is longer than ${x.f.max} characters`, retry: true };
    if (/\[(your|name|company|insert)|as an ai\b|language model/i.test(answer))
      return { why: 'it has a gap or speaks as an AI', retry: true };
    if (first && saysWeak(answer))
      return {
        why: `it speaks of what is missing; say only what was done${x.f.required ? '' : ', or give ""'}`,
        retry: true,
      };
    if (!x.f.required && opensWeak(answer)) return no;
    const bad = [
      ...claimsNever(answer, never).map((n) => `${n} is only something you read about`),
      ...groundProblems(answer, { ...ground, job: `${ground.job}\n${x.f.label}` }),
    ];
    return bad.length
      ? { why: `AI’s answer claimed what your profile does not: ${bad.join('; ')}`, retry: true }
      : { value: answer.replace(/\s*—\s*/g, ', ') };
  }

  /** One answer, written or rewritten because I asked. */
  async rewrite(
    c: Ctx,
    key: string,
    a: { label: string; type: string; max: number; value: string },
    how: string,
  ) {
    const f = {
      id: key,
      label: a.label,
      type: a.type,
      widget: '',
      options: [],
      required: true,
      invalid: false,
      max: a.max,
      value: '',
    };
    const r = await this.write(c, [{ key, f, options: [] }], how);
    return r[key] ?? { why: 'AI could not be asked just now' };
  }
}
