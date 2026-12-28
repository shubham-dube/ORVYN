import { Inject, Injectable } from '@nestjs/common';
import {
  type ApplyAnswerInput,
  type ApplyAnswerView,
  type ApplyClash,
  type ApplyFactChange,
  ApplyPrefs,
  type ApplyQuestionView,
  type ApplyResume,
  ApplySettings,
  type ApplyWant,
  type FillFact,
} from '@orvyn/contracts';
import { type Section, splitMd } from '@orvyn/apply';
import { and, desc, eq, sql } from 'drizzle-orm';
import { notFound } from '../../common/errors';
import { Seal } from '../../common/seal';
import { DB, type Db } from '../../db/db.module';
import { RealtimeService } from '../realtime/realtime.service';
import { applyAnswers, applyApplications, applyProfiles, applySettings } from './apply.schema';

export type App = typeof applyApplications.$inferSelect;
export interface Ans extends ApplyAnswerView {
  /** read back from the page as filled */
  done: boolean;
  file?: { fileId: string; name: string };
  decline?: boolean;
  hint?: string;
  also?: string[];
  max: number;
}
/** What is sealed with one application. */
export interface Blob {
  job: { text: string; read: boolean; wants: ApplyWant[] };
  answers: Record<string, Ans>;
  open: Record<string, ApplyQuestionView>;
  /** options seen when a list was opened */
  options: Record<string, string[]>;
  tries: Record<string, number>;
  /** questions the pilot has put in, or tried to: once each */
  piloted?: string[];
  /** Submit was said and the site refused it with a reason: who said it, and how often that happened */
  approved?: 'me' | 'rules' | null;
  refused?: number;
  /** rounds on the page we are on */
  round: { sig: string; n: number };
  /** the form asks me to promise I used no AI: nothing is drafted on it */
  noAi: boolean;
  duplicate: string | null;
  /** the last page as it was when it became ready */
  last: { sig: string; submit: string; guess?: boolean } | null;
  /** answers I changed after the page was filled */
  edits: string[];
  says: string;
  log: { at: string; text: string }[];
}
export const emptyBlob = (): Blob => ({
  job: { text: '', read: false, wants: [] },
  answers: {},
  open: {},
  options: {},
  tries: {},
  round: { sig: '', n: 0 },
  noAi: false,
  duplicate: null,
  last: null,
  edits: [],
  says: '',
  log: [],
});
export const logLine = (b: Blob, text: string) => {
  b.log = [...b.log, { at: new Date().toISOString(), text: text.slice(0, 300) }].slice(-120);
};

export interface Profile {
  md: { name: string; at: string; text: string } | null;
  draft: {
    name: string;
    text: string;
    facts: FillFact[];
    changes: ApplyFactChange[];
    gone: { key: string; label: string }[];
    clashes: ApplyClash[];
    never: string[];
    employers: string[];
  } | null;
  /** facts that came from the file, so a later upload may take one away */
  mdKeys: string[];
  clashes: ApplyClash[];
  /** what I chose when the file said two things */
  settled: Record<string, string>;
  never: string[];
  employers: string[];
  prefs: ApplyPrefs;
  resumes: ApplyResume[];
}
export type Learned = ApplyAnswerInput & { id: string; company: string; uses: number; at: string };

/** Reads and writes Apply's own tables. Every call names the owner, and so does every query. */
@Injectable()
export class ApplyStore {
  constructor(
    @Inject(DB) readonly db: Db,
    private readonly seal: Seal,
    private readonly realtime: RealtimeService,
  ) {}

  box(ownerId: string) {
    return this.seal.for(ownerId, 'apply');
  }

  async tell(ownerId: string, id: string | null) {
    await this.realtime.send({ userId: ownerId, msg: { type: 'apply.changed', id } });
  }

  async settings(ownerId: string): Promise<ApplySettings> {
    const [r] = await this.db.select().from(applySettings).where(eq(applySettings.ownerId, ownerId));
    return ApplySettings.parse(r?.data ?? {});
  }

  /** Under a lock: two changes at once (a second press, another device) both stay. */
  async saveSettings(ownerId: string, patch: Partial<ApplySettings>): Promise<ApplySettings> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`apply-settings:${ownerId}`}, 0))`,
      );
      const [r] = await tx.select().from(applySettings).where(eq(applySettings.ownerId, ownerId));
      const now = ApplySettings.parse(r?.data ?? {});
      const next = ApplySettings.parse({ ...now, ...patch, auto: { ...now.auto, ...patch.auto } });
      await tx
        .insert(applySettings)
        .values({ ownerId, data: next })
        .onConflictDoUpdate({ target: applySettings.ownerId, set: { data: next, updatedAt: new Date() } });
      return next;
    });
  }

  async profile(ownerId: string): Promise<Profile> {
    const [r] = await this.db.select().from(applyProfiles).where(eq(applyProfiles.ownerId, ownerId));
    const p = r ? (await this.box(ownerId)).open<Partial<Profile>>(r.sealed) : {};
    return {
      md: null,
      draft: null,
      mdKeys: [],
      clashes: [],
      settled: {},
      never: [],
      employers: [],
      resumes: [],
      ...p,
      prefs: ApplyPrefs.parse(p.prefs ?? {}),
    };
  }

  /** Changes the profile under a lock, so two screens never lose each other's change. */
  async changeProfile<T>(ownerId: string, fn: (p: Profile) => T): Promise<T> {
    const box = await this.box(ownerId);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`apply-profile:${ownerId}`}, 0))`);
      const p = await this.profile(ownerId);
      const out = fn(p);
      const sealed = box.seal(p);
      await tx
        .insert(applyProfiles)
        .values({ ownerId, sealed })
        .onConflictDoUpdate({ target: applyProfiles.ownerId, set: { sealed, updatedAt: new Date() } });
      return out;
    });
  }

  sections(p: Profile): Section[] {
    return p.md ? splitMd(p.md.text) : [];
  }

  // ------------------------------------------------------------------ the answer bank

  async bank(ownerId: string): Promise<Learned[]> {
    const rows = await this.db
      .select()
      .from(applyAnswers)
      .where(eq(applyAnswers.ownerId, ownerId))
      .orderBy(desc(applyAnswers.updatedAt))
      .limit(3000);
    const box = await this.box(ownerId);
    return rows.map((r) => ({
      ...box.open<ApplyAnswerInput & { company: string }>(r.sealed),
      id: r.id,
      uses: r.uses,
      at: r.updatedAt.toISOString(),
    }));
  }

  async saveAnswer(ownerId: string, id: string | null, a: ApplyAnswerInput & { company: string }) {
    const sealed = (await this.box(ownerId)).seal({
      q: a.q,
      a: a.a,
      scope: a.scope,
      country: a.country,
      company: a.company,
    });
    if (!id) {
      await this.db.insert(applyAnswers).values({ ownerId, sealed });
      return;
    }
    const r = await this.db
      .update(applyAnswers)
      .set({ sealed, updatedAt: new Date() })
      .where(and(eq(applyAnswers.id, id), eq(applyAnswers.ownerId, ownerId)))
      .returning({ id: applyAnswers.id });
    if (!r.length) throw notFound();
  }

  async removeAnswer(ownerId: string, id: string) {
    await this.db.delete(applyAnswers).where(and(eq(applyAnswers.id, id), eq(applyAnswers.ownerId, ownerId)));
  }

  async used(ownerId: string, id: string) {
    await this.db
      .update(applyAnswers)
      .set({ uses: sql`${applyAnswers.uses} + 1`, updatedAt: sql`${applyAnswers.updatedAt}` })
      .where(and(eq(applyAnswers.id, id), eq(applyAnswers.ownerId, ownerId)));
  }

  // ------------------------------------------------------------------ one application

  async read(ownerId: string, id: string): Promise<{ app: App; blob: Blob }> {
    const [app] = await this.db
      .select()
      .from(applyApplications)
      .where(and(eq(applyApplications.id, id), eq(applyApplications.ownerId, ownerId)));
    if (!app) throw notFound();
    return { app, blob: { ...emptyBlob(), ...(await this.box(ownerId)).open<Blob>(app.sealed) } };
  }

  /**
   * Changes one application with its row locked. `fn` gets it as it is now and gives back the columns to set; the counts
   * the lists show are worked out here, so they can never disagree with what is inside.
   */
  async change<T = void>(
    ownerId: string,
    id: string,
    fn: (app: App, blob: Blob) => Promise<{ set?: Partial<App>; out?: T }> | { set?: Partial<App>; out?: T },
    quiet = false,
  ): Promise<{ app: App; blob: Blob; out: T }> {
    const box = await this.box(ownerId);
    const r = await this.db.transaction(async (tx) => {
      const [app] = await tx
        .select()
        .from(applyApplications)
        .where(and(eq(applyApplications.id, id), eq(applyApplications.ownerId, ownerId)))
        .for('update');
      if (!app) throw notFound();
      const blob: Blob = { ...emptyBlob(), ...box.open<Blob>(app.sealed) };
      const { set = {}, out } = await fn(app, blob);
      const answers = Object.values(blob.answers);
      const [next] = await tx
        .update(applyApplications)
        .set({
          ...set,
          questions: Object.keys(blob.open).length,
          aiLong: answers.filter((a) => a.ai === 'wrote' && a.long).length,
          aiShort: answers.filter((a) => a.ai && !(a.ai === 'wrote' && a.long)).length,
          sealed: box.seal(blob),
          updatedAt: new Date(),
        })
        .where(eq(applyApplications.id, id))
        .returning();
      return { app: next!, blob, out: out as T };
    });
    if (!quiet) await this.tell(ownerId, id);
    return r;
  }
}
