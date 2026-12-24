import { Inject, Injectable, Logger } from '@nestjs/common';
import { type IpoGmpSource, type IpoResearch, type IpoSubscription, registrarOf } from '@orvyn/contracts';
import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from '../../db/db.module';
import { AiService } from '../ai/ai.service';
import { istDay } from './card-cost';
import { accuracy, change5d, combineGmp, estimate, fit, inputsOf, type Past } from './estimate';
import { IpoFeed } from './feed';
import { ipoIssues, ipoSnapshots } from './ipo.schema';
import { IpoService } from './ipo.service';
import * as src from './sources';

type Issue = typeof ipoIssues.$inferSelect;
const DAY = 86_400_000;

const Cited = z.object({ text: z.string().min(1).max(400), src: z.number().int().min(1) });
const ResearchAnswer = z.object({
  about: Cited.nullable(),
  financials: z
    .array(
      z.object({
        year: z.string().max(20),
        revenueCr: z.number().nullable(),
        profitCr: z.number().nullable(),
        src: z.number().int().min(1),
      }),
    )
    .max(4),
  valuation: Cited.nullable(),
  offer: Cited.nullable(),
  anchors: Cited.nullable(),
  risks: z.array(Cited).max(5),
});

const RESEARCH_SYSTEM = `You write a short research card about an Indian IPO for someone deciding whether to apply.
You get numbered sources: [1] is the company's Abridged Prospectus (filed with SEBI); the rest are news headlines.
Use only what the sources say. Every item must carry "src": the number of the source it comes from. If the sources
don't say something, use null (or an empty list). No advice, no opinions, no predictions.
Answer with JSON only:
{"about":{"text":"what the company does, in one or two plain sentences","src":1},
 "financials":[{"year":"FY24","revenueCr":123.4,"profitCr":12.3,"src":1}] (the last three years, ₹ crore),
 "valuation":{"text":"P/E at the upper price band against the listed peers the prospectus names","src":1},
 "offer":{"text":"fresh issue vs offer for sale, and what the fresh money is for","src":1},
 "anchors":{"text":"anchor investors, if a source says","src":N} or null,
 "risks":[{"text":"one risk, in a sentence","src":1}] (the top three)}`;

/**
 * The desk's other sources (spec 0035 §8, ADR-0028): NSE's live subscription and issue facts, SEBI's offer documents,
 * a second GMP, the Nifty, news; the estimate; the research card. Runs after each 30-minute tick. Every source fails
 * alone and is logged without its request; the desk keeps working on the feed's figures.
 */
@Injectable()
export class SourcesService {
  private readonly log = new Logger('ipo.sources');
  http: src.Fetch = fetch;
  now: () => number = Date.now;
  private running = false;
  private market: { at: number; value: number | null } | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly ipo: IpoService,
    private readonly feed: IpoFeed,
    private readonly ai: AiService,
  ) {
    const before = ipo.afterTick;
    ipo.afterTick = async (today, hhmm) => {
      await before(today, hhmm);
      if (this.env.IPO_CHECKS !== 'off')
        await this.refresh(today).catch((e: Error) => this.log.warn(`refresh: ${e.message}`));
    };
  }

  private async step<T>(what: string, f: () => Promise<T>): Promise<T | null> {
    try {
      return await f();
    } catch (e) {
      // never the request: URLs here carry nothing personal, but errors stay short
      this.log.warn(`${what}: ${(e as Error).message.slice(0, 120)}`);
      return null;
    }
  }

  /** The Nifty's 5-session change, read at most hourly. */
  async market5d(): Promise<number | null> {
    if (this.market && this.now() - this.market.at < 3_600_000) return this.market.value;
    const closes = await this.step('nifty', () => src.niftyCloses(this.http));
    this.market = { at: this.now(), value: closes ? change5d(closes) : null };
    return this.market.value;
  }

  /** Issues worth reading about: upcoming, open, or closed and not yet listed (or listed in the last 3 weeks). */
  private async live(today: string): Promise<Issue[]> {
    const from = new Date(Date.parse(today) - 21 * DAY).toISOString().slice(0, 10);
    const rows = await this.db
      .select()
      .from(ipoIssues)
      .where(inArray(ipoIssues.status, ['upcoming', 'open', 'closed', 'listed']));
    return rows.filter((i) => i.status !== 'listed' || (i.listingDate ?? '') >= from);
  }

  async refresh(today = istDay(new Date(this.now()).toISOString())): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const issues = await this.live(today);
      if (!issues.length) return 0;
      let changed = 0;
      changed += (await this.step('nse', () => this.nse(issues))) ?? 0;
      changed += (await this.step('sebi', () => this.sebi(issues))) ?? 0;
      changed += (await this.step('gmp', () => this.gmp(issues))) ?? 0;
      changed += (await this.step('estimate', () => this.estimates(today))) ?? 0;
      changed += (await this.step('research', () => this.researchDue(today))) ?? 0;
      return changed;
    } finally {
      this.running = false;
    }
  }

  // ---------------------------------------------------------------- NSE

  private async nse(issues: Issue[]): Promise<number> {
    const bidding = issues.filter((i) => i.status === 'open' || (i.status === 'upcoming' && !i.nseSymbol));
    if (!bidding.length) return 0;
    const current = await src.nseCurrent(this.http);
    let n = 0;
    for (const i of bidding) {
      const m = src.nseMatch(current, i.name);
      if (!m) continue;
      const set: Partial<Issue> = { nseSymbol: m.symbol };
      if (!i.registrar || !i.rhpUrl) {
        const facts = await this.step(`nse facts ${m.symbol}`, () =>
          src.nseFacts(this.http, m.symbol, m.series),
        );
        if (facts) {
          set.registrar = i.registrar ?? registrarOf(facts.registrar);
          set.rhpUrl = i.rhpUrl ?? facts.rhpUrl;
        }
      }
      if (i.status === 'open' && !i.manual.includes('subscription')) {
        const sub = await this.step(`nse subscription ${m.symbol}`, () =>
          src.nseSubscription(this.http, m.symbol),
        );
        if (sub) {
          const base: IpoSubscription = i.subscription ?? {
            total: null,
            qib: null,
            nii: null,
            snii: null,
            bnii: null,
            retail: null,
            employee: null,
            shareholder: null,
            applications: null,
            updatedAt: null,
          };
          const next = { ...base, ...Object.fromEntries(Object.entries(sub).filter(([, v]) => v !== null)) };
          if (JSON.stringify({ ...next, updatedAt: null }) !== JSON.stringify({ ...base, updatedAt: null })) {
            set.subscription = next as IpoSubscription;
            await this.db
              .insert(ipoSnapshots)
              .values({ issueId: i.id, gmp: i.gmp, subscription: set.subscription });
          }
        }
      }
      await this.db.update(ipoIssues).set(set).where(eq(ipoIssues.id, i.id));
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- SEBI

  private async sebi(issues: Issue[]): Promise<number> {
    const missing = issues.filter((i) => !i.abridgedUrl && i.status !== 'listed');
    if (!missing.length) return 0;
    const filings = await src.sebiFilings(this.http);
    let n = 0;
    for (const i of missing) {
      const f = src.sebiMatch(filings, i.name);
      if (!f?.abridged && !f?.rhpPage) continue;
      await this.db
        .update(ipoIssues)
        .set({ abridgedUrl: f.abridged, rhpUrl: i.rhpUrl ?? f.rhpPage })
        .where(eq(ipoIssues.id, i.id));
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- GMP from more than one source

  private async gmp(issues: Issue[]): Promise<number> {
    const open = issues.filter((i) => i.status !== 'listed');
    if (!open.length) return 0;
    const ig = (await this.step('investorgain', () => src.investorgain(this.http))) ?? [];
    let n = 0;
    for (const i of open) {
      const sources: IpoGmpSource[] = [];
      if (i.gmp !== null)
        sources.push({
          name: i.source === 'manual' ? 'Typed by you' : i.source,
          gmp: i.gmp,
          at: i.gmpUpdatedAt?.toISOString() ?? null,
          url: i.source === 'manual' ? null : (this.feed.credit ?? i.sourceUrl),
        });
      const m = src.igMatch(ig, i.name);
      if (m?.gmp !== null && m?.gmp !== undefined)
        sources.push({
          name: 'Investorgain',
          gmp: m.gmp,
          at: new Date(this.now()).toISOString(),
          url: src.IG_URL,
        });
      // a source that stops updating keeps its last figure (history, not a hole)
      for (const old of i.gmpSources?.sources ?? [])
        if (!sources.some((s) => s.name === old.name)) sources.push(old);
      if (!sources.length) continue;
      const next = combineGmp(sources, i.priceMax);
      if (JSON.stringify(next) === JSON.stringify(i.gmpSources)) continue;
      await this.db.update(ipoIssues).set({ gmpSources: next }).where(eq(ipoIssues.id, i.id));
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- the estimate

  /** Past IPOs ORVYN has figures for: frozen estimates' inputs, else the last figures it kept. */
  private async past(): Promise<{ rows: Past[]; frozen: { estimatePct: number; actualPct: number }[] }> {
    const listed = await this.db
      .select()
      .from(ipoIssues)
      .where(
        and(eq(ipoIssues.status, 'listed'), isNotNull(ipoIssues.listingPrice), isNotNull(ipoIssues.priceMax)),
      )
      .orderBy(desc(ipoIssues.listingDate))
      .limit(300);
    const rows: Past[] = [];
    const frozen: { estimatePct: number; actualPct: number }[] = [];
    for (const i of listed.reverse()) {
      const actualPct = ((i.listingPrice! - i.priceMax!) / i.priceMax!) * 100;
      const inputs =
        i.estimate?.inputs ?? inputsOf(i.gmpSources?.median ?? i.gmp, i.priceMax, i.subscription, null);
      if (inputs.gmpPct === null) continue;
      rows.push({ inputs, actualPct });
      if (i.estimate?.frozen) frozen.push({ estimatePct: i.estimate.gainPct, actualPct });
    }
    return { rows, frozen };
  }

  async estimates(today: string): Promise<number> {
    const { rows, frozen } = await this.past();
    const model = fit(rows);
    const acc = accuracy(frozen);
    const market = await this.market5d();
    const issues = await this.live(today);
    let n = 0;
    for (const i of issues) {
      if (i.status === 'listed') {
        // frozen at listing: what it said is what it's judged on
        if (i.estimate && !i.estimate.frozen) {
          await this.db
            .update(ipoIssues)
            .set({ estimate: { ...i.estimate, frozen: true } })
            .where(eq(ipoIssues.id, i.id));
          n++;
        }
        continue;
      }
      const gmp = i.gmpSources?.median ?? i.gmp;
      const e = estimate(
        model,
        inputsOf(gmp, i.priceMax, i.subscription, market),
        i.priceMax,
        acc,
        new Date(this.now()).toISOString(),
      );
      if (!e) continue;
      await this.db.update(ipoIssues).set({ estimate: e }).where(eq(ipoIssues.id, i.id));
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- research

  /** Once per IPO when its prospectus is found, again on its close day; two a tick at most. */
  private async researchDue(today: string): Promise<number> {
    const rows = await this.db
      .select()
      .from(ipoIssues)
      .where(
        and(
          inArray(ipoIssues.status, ['upcoming', 'open']),
          isNotNull(ipoIssues.abridgedUrl),
          gte(ipoIssues.closeDate, today),
        ),
      );
    const due = rows.filter((i) => !i.research || (i.closeDate === today && istDay(i.research.at) < today));
    let n = 0;
    for (const i of due.slice(0, 2)) if (await this.research(i.id)) n++;
    return n;
  }

  /** Read the prospectus and the news, and ask for the card. Null without AI or a prospectus. */
  async research(issueId: string): Promise<IpoResearch | null> {
    const [i] = await this.db.select().from(ipoIssues).where(eq(ipoIssues.id, issueId));
    if (!i?.abridgedUrl || !this.ai.available) return null;
    const text = await this.step(`prospectus ${i.slug}`, () => src.pdfText(this.http, i.abridgedUrl!));
    if (!text) return null;
    const heads = (await this.step(`news ${i.slug}`, () => src.news(this.http, i.name))) ?? [];
    const sources = [
      { n: 1, label: 'Abridged Prospectus (SEBI)', url: i.abridgedUrl },
      ...heads.map((h, k) => ({
        n: k + 2,
        label: `${h.source || 'News'}: ${h.title}`.slice(0, 200),
        url: h.url,
      })),
    ];
    const answer = await this.step(`ai ${i.slug}`, () =>
      this.ai.complete({
        ownerId: null,
        task: 'ipo.research',
        system: RESEARCH_SYSTEM,
        data: [
          { type: 'text', text: `[1] Abridged Prospectus of ${i.name}:\n${text}` },
          {
            type: 'text',
            text:
              heads
                .map((h, k) => `[${k + 2}] ${h.title} (${h.source}${h.at ? `, ${h.at}` : ''})`)
                .join('\n') || '(no news)',
          },
        ],
        schema: ResearchAnswer,
        maxTokens: 1500,
      }),
    );
    if (!answer) return null;
    // a line citing a source that isn't listed is dropped
    const ok = <T extends { src: number }>(c: T | null): T | null =>
      c && c.src >= 1 && c.src <= sources.length ? c : null;
    const research: IpoResearch = {
      at: new Date(this.now()).toISOString(),
      sources,
      about: ok(answer.about),
      financials: answer.financials.filter((f) => ok(f)).slice(0, 3),
      valuation: ok(answer.valuation),
      offer: ok(answer.offer),
      anchors: ok(answer.anchors),
      risks: answer.risks.filter((r) => ok(r)).slice(0, 3),
    };
    await this.db.update(ipoIssues).set({ research }).where(eq(ipoIssues.id, i.id));
    return research;
  }
}
