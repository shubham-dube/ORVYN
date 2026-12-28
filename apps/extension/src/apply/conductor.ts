/// <reference types="chrome" />
import { choose, declineIn, isPlace, openUrl, sameValue } from '@orvyn/apply';
import type {
  ApplyCode,
  ApplyField,
  ApplyFill,
  ApplyGo,
  ApplyGoal,
  ApplyNeed,
  ApplyNext,
  ApplyPage,
  ApplyPermit,
  ApplyPlan,
  ApplyState,
  ApplyStep,
  ApplyWork,
} from '@orvyn/contracts';
import type { Aim, HandApi, HandPage, Thing } from './hand.types';
import { Mouse } from './mouse';

/**
 * The conductor (spec 0036): takes one application at a time through its pages, in a tab of the "ORVYN Apply" group. The
 * server says what goes where and when; this file moves the tab. Everything needed to go on is on the server or in
 * session memory, so Chrome may stop this worker at any point.
 */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MAX_PAGES = 25;
/** The pilot's looks: on one page, and for one application (spec 0036). */
const LOOKS = 12;
const ALL_LOOKS = 40;
/** One slow site must not hold up the others: after this long nothing new is tried on it. */
const LONG_MS = 5 * 60_000;
const GROUP = 'ORVYN Apply';

export interface Io {
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
  file(id: string): Promise<{ name: string; type: string; b64: string }>;
  session: { get(k: string): Promise<unknown>; set(k: string, v: unknown): Promise<void> };
  vault: {
    isOpen(): Promise<boolean>;
    loginFor(url: string, email: string): Promise<{ username: string; password: string } | null>;
    keepLogin(url: string, username: string, password: string): Promise<void>;
    generate(): string;
  };
}
type Page = HandPage & { frameId: number; top: string };
type Kept = {
  tabId: number;
  /** what the waiting tab's fields said when last looked at, and whether that was told */
  seen?: string;
  told?: string;
  /** a new account's password is in the Vault and Create is not pressed yet */
  making?: boolean;
  signed?: boolean;
  made?: boolean;
  /** looks the pilot has taken, and how often getting unstuck was tried */
  steps?: number;
  rung?: number;
  plain?: boolean;
  /** what the site marked when it refused the application */
  fix?: string;
};
/** The server gave this one to somebody else, or I stopped it. */
class Lost extends Error {}
/** It needs me, or it is over. */
class Halt extends Error {
  constructor(
    readonly need: ApplyNeed | null,
    reason: string,
    readonly skipped = false,
  ) {
    super(reason);
  }
}

export class Conductor {
  private running = false;
  private readonly mouse = new Mouse();
  private asked = false;
  /** when the application in hand was taken up */
  private since = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly io: Io) {}

  // ------------------------------------------------------------------ what is remembered while Chrome is open

  async tabs(): Promise<Record<string, Kept>> {
    return ((await this.io.session.get('applyTabs')) as Record<string, Kept> | undefined) ?? {};
  }
  private writing: Promise<unknown> = Promise.resolve();
  private keep(id: string, o: Partial<Kept> | null): Promise<void> {
    const p = this.writing.then(async () => {
      const all = await this.tabs();
      if (o === null) delete all[id];
      else all[id] = { ...(all[id] ?? { tabId: -1 }), ...o };
      await this.io.session.set('applyTabs', all);
    });
    this.writing = p.catch(() => undefined);
    return p;
  }
  private async kept(id: string): Promise<Kept | undefined> {
    return (await this.tabs())[id];
  }
  private async tabOf(id: string): Promise<chrome.tabs.Tab | null> {
    const k = await this.kept(id);
    return k && k.tabId >= 0 ? chrome.tabs.get(k.tabId).catch(() => null) : null;
  }

  // ------------------------------------------------------------------ the loop

  /** Looks for work until there is none. Asked again while it runs, it looks once more at the end. */
  async tick(): Promise<void> {
    if (this.running) {
      this.asked = true;
      return;
    }
    this.running = true;
    clearTimeout(this.timer);
    try {
      do {
        this.asked = false;
        for (;;) {
          const open: string[] = [];
          for (const [id, k] of Object.entries(await this.tabs()))
            if (k.tabId >= 0 && (await this.tabOf(id))) open.push(id);
            else if (k.tabId >= 0) await this.closed(id);
          const n = await this.io.call<ApplyNext>('POST', '/apply/work/next', {
            open,
            vault: await this.io.vault.isOpen(),
          });
          for (const w of n.watch) await this.watch(w).catch(() => undefined);
          if (!n.work) {
            // a countdown ends between two alarms
            if (n.again < 30) this.timer = setTimeout(() => void this.tick(), n.again * 1000 + 300);
            break;
          }
          await this.one(n.work);
        }
      } while (this.asked);
    } catch {
      // offline or signed out: the alarm asks again
    } finally {
      this.running = false;
    }
  }

  private async one(w: ApplyWork): Promise<void> {
    try {
      if (w.state === 'sending') await this.send(w);
      else await this.unstick(w);
    } catch (e) {
      if (e instanceof Lost || code(e) === 'apply_lost') return;
      const h =
        e instanceof Halt
          ? e
          : new Halt('stuck', `Something went wrong: ${(e as Error).message ?? e}`.slice(0, 300));
      await this.post(w.id, 'stop', { need: h.need, reason: h.message, skipped: h.skipped }).catch(
        () => undefined,
      );
      const tab = await this.tabOf(w.id);
      if (tab) await this.all(tab.id!, 'mark', [h.skipped ? '' : '❓']);
    } finally {
      const tab = await this.tabOf(w.id);
      if (tab) await this.all(tab.id!, 'guard', [false]); // from here on the page is mine, Submit included
      await this.mouse.off();
    }
  }
  private post<T>(id: string, what: string, body: unknown): Promise<T> {
    return this.io.call<T>('POST', `/apply/work/${id}/${what}`, body);
  }

  // ------------------------------------------------------------------ the hand, in every frame

  private async frames<K extends keyof HandApi>(
    tabId: number,
    fn: K,
    args: Parameters<HandApi[K]>,
    frameId?: number,
  ) {
    const target: chrome.scripting.InjectionTarget =
      frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
    await chrome.scripting.executeScript({ target, files: ['hand.js'] });
    return (await chrome.scripting.executeScript({
      target,
      args: [fn, args as unknown[]],
      func: (f: string, a: unknown[]) =>
        (
          globalThis as unknown as { __orvynHand?: Record<string, (...x: unknown[]) => unknown> }
        ).__orvynHand?.[f]?.(...a) ?? null,
    })) as { frameId: number; result: ReturnType<HandApi[K]> | null }[];
  }
  private async hand<K extends keyof HandApi>(
    tabId: number,
    frameId: number,
    fn: K,
    ...args: Parameters<HandApi[K]>
  ) {
    return (await this.frames(tabId, fn, args, frameId))[0]?.result as ReturnType<HandApi[K]>;
  }
  private async all<K extends keyof HandApi>(tabId: number, fn: K, args: Parameters<HandApi[K]>) {
    await this.frames(tabId, fn, args).catch(() => undefined);
  }

  /** The page as one: the top frame, or an embedded form (Greenhouse on a company's own site). */
  async look(tabId: number): Promise<Page | null> {
    const frames = (await this.frames(tabId, 'read', [])).flatMap((f) =>
      f.result ? [{ frameId: f.frameId, result: f.result }] : [],
    );
    const top = frames.find((f) => f.frameId === 0);
    const rank: Record<string, number> = { captcha: 4, form: 3 };
    const inner = frames
      .filter(
        (f) =>
          f.frameId !== 0 &&
          (f.result.kind === 'captcha' || (f.result.kind === 'form' && f.result.fields.length >= 2)),
      )
      .sort((a, b) => (rank[b.result.kind] ?? 0) - (rank[a.result.kind] ?? 0))[0];
    const use =
      inner &&
      (inner.result.kind === 'captcha' ||
        !['form', 'login', 'signup', 'done'].includes(top?.result.kind ?? ''))
        ? inner
        : top;
    if (!use) return null;
    // what the job says is often on the page around the form
    const text =
      use === inner && top ? `${top.result.text}\n${use.result.text}`.slice(0, 20_000) : use.result.text;
    return {
      ...use.result,
      text,
      title: top?.result.title || use.result.title,
      frameId: use.frameId,
      top: top?.result.url ?? use.result.url,
    };
  }

  /** Waits until the page has stopped changing, and until I have stopped typing in it. */
  private async settled(tabId: number, limit = 20_000): Promise<Page | null> {
    let until = Date.now() + limit;
    const far = Date.now() + 120_000;
    let last = '';
    let same = 0;
    let page: Page | null = null;
    while (Date.now() < until) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw new Halt('tab', 'Its tab was closed; Go on opens it again');
      page =
        tab.status === 'complete' || Date.now() > until - limit / 2
          ? await this.look(tabId).catch(() => null)
          : null;
      if (page?.typing && Date.now() < far) until = Date.now() + limit;
      const now = page ? `${signature(page)}${page.size}` : '';
      same = now && now === last ? same + 1 : 0;
      // "other" is usually a page still being drawn
      if (page && !page.busy && !page.typing && same >= (page.kind === 'other' ? 6 : 2)) return page;
      last = now;
      await sleep(500);
    }
    return page;
  }

  // ------------------------------------------------------------------ tabs

  private async openTab(id: string, url: string): Promise<number> {
    const [group] = await chrome.tabGroups.query({ title: GROUP });
    const windowId =
      group?.windowId ??
      (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id;
    const tab = await chrome.tabs.create({ url, active: false, ...(windowId ? { windowId } : {}) });
    await this.keep(id, { tabId: tab.id!, seen: undefined, told: undefined });
    await this.adopt(tab.id!);
    return tab.id!;
  }
  private async adopt(tabId: number) {
    const [group] = await chrome.tabGroups.query({ title: GROUP });
    const g = await chrome.tabs
      .group({ tabIds: [tabId], ...(group ? { groupId: group.id } : {}) })
      .catch(() => null);
    if (g !== null && !group) await chrome.tabGroups.update(g, { title: GROUP, color: 'blue' });
    await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => undefined); // Memory Saver would throw the filled form away
  }
  /** Apply on LinkedIn, and on many career sites, opens the employer's form in a new tab: that one is worked in then. */
  private async follow(
    id: string,
    tabId: number,
    act: () => Promise<string>,
  ): Promise<{ tabId: number; said: string }> {
    let born: number | null = null;
    const home = await chrome.tabs.get(tabId).catch(() => null);
    const [front] = home ? await chrome.tabs.query({ active: true, windowId: home.windowId }) : [];
    const on = (t: chrome.tabs.Tab) => void (t.openerTabId === tabId && (born = t.id ?? null));
    chrome.tabs.onCreated.addListener(on);
    try {
      let said = await act();
      if (said?.startsWith('go ')) {
        await chrome.tabs.update(tabId, { url: said.slice(3) });
        said = '';
      }
      for (let i = 0; i < 8 && born === null; i++) await sleep(250);
      if (born === null) return { tabId, said };
      // a real press opens it in front: what I was looking at comes back
      if (front?.id !== undefined && front.id !== tabId)
        await chrome.tabs.update(front.id, { active: true }).catch(() => undefined);
      await this.keep(id, { tabId: born });
      await this.adopt(born);
      await chrome.tabs.remove(tabId).catch(() => undefined); // ours: its work is done
      return { tabId: born, said: '' };
    } finally {
      chrome.tabs.onCreated.removeListener(on);
    }
  }
  async show(id: string): Promise<boolean> {
    const t = await this.tabOf(id);
    if (!t) return false;
    await chrome.tabs.update(t.id!, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
    return true;
  }
  /** I closed a tab that was waiting. */
  private async closed(id: string) {
    await this.keep(id, null);
    await this.post(id, 'stop', { need: 'tab', reason: 'Its tab was closed; Go on opens it again' }).catch(
      () => undefined,
    );
  }

  // ------------------------------------------------------------------ one application, page by page

  /** Being stuck is not a question for me: the page again, then the link from its start (spec 0036, "The pilot"). */
  private async unstick(w: ApplyWork): Promise<void> {
    this.since = Date.now();
    for (;;) {
      try {
        await this.fill(w);
        return void (await this.keep(w.id, { rung: 0, steps: 0 }));
      } catch (e) {
        const known = e instanceof Halt || e instanceof Lost || !!(e as { code?: string }).code;
        const stuck = !known || (e instanceof Halt && ['stuck', 'unknown'].includes(e.need ?? ''));
        const k = await this.kept(w.id);
        const tab = await this.tabOf(w.id);
        const rung = k?.rung ?? 0;
        if (!stuck || rung >= 2 || !tab || Date.now() - this.since > LONG_MS) {
          if (!(e instanceof Lost)) await this.keep(w.id, { rung: 0, steps: 0 });
          throw e;
        }
        await this.keep(w.id, { rung: rung + 1 });
        // the page again, then the link from its start: as I pasted it, when ORVYN had opened it another way
        if (rung === 0) await chrome.tabs.reload(tab.id!).catch(() => undefined);
        else await chrome.tabs.update(tab.id!, { url: w.link ?? w.url });
        await sleep(1500);
      }
    }
  }

  private async fill(w: ApplyWork): Promise<void> {
    let tabId = (await this.tabOf(w.id))?.id;
    if (tabId !== undefined && w.edits.length) {
      // a change to an earlier page can only be typed there: the form is filled again from its start
      const p = await this.settled(tabId);
      const here = new Set(p?.fields.map((f) => `${f.label}|${f.type}`));
      if (!w.edits.every((e) => here.has(`${e.label}|${e.type}`)))
        await chrome.tabs.update(tabId, { url: w.url });
    }
    const fresh = tabId === undefined;
    tabId ??= await this.openTab(w.id, w.url);
    let before = '';
    let retried = false;
    /** the pilot says it is done and the page is still one I cannot read */
    let blind = 0;
    let woke = false;
    let isForm = false;
    // the site's own words say more than mine
    const said = async () => {
      const e = (await this.look(tabId!).catch(() => null))?.errors ?? [];
      return e.length ? `The site says: ${e.slice(0, 3).join(' · ')}`.slice(0, 300) : '';
    };
    const fly = async (goal: ApplyGoal, trouble: string) => {
      const r = await this.pilot(w, tabId!, goal, { trouble });
      tabId = r.tabId;
      // it says the form is here: then it is one, though its fields look like something else
      isForm = r.how === 'done' && goal === 'open';
      if (r.how === 'stuck' || (r.how === 'done' && ++blind > 3))
        throw new Halt(goal === 'open' ? 'unknown' : 'stuck', (await said()) || r.why || trouble);
      return r;
    };
    for (let n = 0; n < MAX_PAGES; n++) {
      let page = await this.settled(tabId, n ? 20_000 : 30_000);
      // sent on to a company's own site that only holds Greenhouse's form: the plain form, once
      if (page && page.kind !== 'form' && page.kind !== 'done') {
        const plain = openUrl(page.top);
        if (
          /greenhouse/.test(plain) &&
          plain !== page.top &&
          plain !== w.url &&
          !(await this.kept(w.id))?.plain
        ) {
          await this.keep(w.id, { plain: true });
          await chrome.tabs.update(tabId, { url: plain });
          await sleep(1500);
          continue;
        }
      }
      if (!page) throw new Halt('stuck', 'The page did not load');
      await this.all(tabId, 'guard', [true]);
      if (await this.hand(tabId, 0, 'banners')) page = (await this.settled(tabId)) ?? page;
      await this.hand(tabId, 0, 'mark', '✍').catch(() => undefined);
      const kind = isForm && page.kind === 'other' && page.fields.length ? 'form' : page.kind;
      isForm = false;
      switch (kind) {
        case 'done':
          // a page just opened, on which nothing was pressed yet, was not sent by anybody unless it says so
          if (
            fresh &&
            n === 0 &&
            !/already applied|bereits beworben|déjà (postulé|candidaté)/i.test(page.text)
          ) {
            await fly('open', 'The page sounds as if it was sent, but nothing was: find the way to the form');
            continue;
          }
          // "you have already applied", or I sent it while it was working
          await this.post(w.id, 'sent', { confirmed: true, byMe: true, says: page.heads[0] ?? '' });
          return;
        case 'closed':
          throw new Halt(null, 'The job is closed', true);
        case 'captcha':
          throw new Halt('captcha', 'A CAPTCHA. Solve it in the tab; it goes on by itself after');
        case 'warning':
          throw new Halt(
            'warning',
            'LinkedIn wants to check something. Look at the tab; nothing more is opened there today',
          );
        case 'login':
        case 'signup':
          await this.signIn(w, tabId, page);
          continue;
        case 'code':
          await this.mailCode(w, tabId, page);
          continue;
        case 'job':
        case 'chooser': {
          if (page.kind === 'job') await this.plan(w, { ...page, fields: [] }); // reads what the job wants
          // at a person's pace there
          if (w.platform === 'linkedin') await sleep(3000 + Math.random() * 5000);
          const which = page.kind === 'job' ? 'apply' : 'manual';
          const at = page;
          const r = await this.follow(w.id, tabId, () => this.push(tabId!, at.frameId, which));
          if (r.said) {
            await fly('open', `The program could not press Apply: ${r.said}`);
            continue;
          }
          if (r.tabId === tabId) {
            await sleep(1200);
            const now = await this.settled(tabId);
            if (now && signature(now) === signature(page)) {
              await fly('open', 'Apply was pressed and nothing changed');
              continue;
            }
          }
          tabId = r.tabId;
          continue;
        }
        case 'other':
          await fly('open', 'The program does not know this page');
          continue;
      }
      page = await this.fillPage(w, tabId, page);
      const next = page.buttons.find((b) => b.kind === 'next');
      const submit = page.buttons.find((b) => b.kind === 'submit');
      const fix = (await this.kept(w.id))?.fix;
      if (!next) {
        const sure = submit && submit.n === 1 && !submit.off && !submit.guess && !fix;
        if (submit?.off && !woke) {
          woke = true;
          await this.retype(tabId, page);
          await sleep(800);
          continue;
        }
        // nothing is missing and the site still waits: for its check that a human is here, which is mine alone
        if (submit?.off && page.guarded && page.fields.every((f) => !f.required || f.value)) {
          for (let i = 0; i < 10 && page.guarded; i++) {
            await sleep(1500);
            page = (await this.look(tabId)) ?? page;
          }
          if (page.guarded)
            throw new Halt(
              'captcha',
              'All is filled in; the site’s “are you human” check is still to pass. Click it in the tab',
            );
          continue;
        }
        if (!sure) {
          await this.keep(w.id, { fix: undefined });
          const r = await fly(
            'go',
            fix
              ? `The site refused the application: ${fix}`
              : !submit
                ? 'The program finds no button that goes on or sends it'
                : submit.off
                  ? `“${submit.text}” is switched off: something is still missing`
                  : submit.n > 1
                    ? 'Two different buttons could be the one that sends it'
                    : `Is “${submit.text}” the button that sends the application?`,
          );
          if (r.how !== 'send') continue;
          page = (await this.look(tabId)) ?? page;
        }
        const it = page.buttons.find((b) => b.kind === 'submit');
        await this.post(w.id, 'last', {
          page: forServer(page),
          submit: it && it.n === 1 && !it.off ? it.text : '',
          guess: !!it?.guess,
        });
        await this.hand(tabId, 0, 'mark', '✅').catch(() => undefined);
        await this.keep(w.id, { seen: values(page), told: values(page) });
        return;
      }
      const now = signature(page);
      if (now === before) {
        if (retried) {
          before = '';
          retried = false;
          await fly(
            'go',
            `The next page does not come${page.errors.length ? `: ${page.errors.join(' · ')}` : ''}`,
          );
          continue;
        }
        retried = true;
      } else retried = false;
      before = now;
      const e = await this.push(tabId, page.frameId, 'next');
      if (e) await fly('go', `The program could not press Next: ${e}`);
      await sleep(1200);
    }
    throw new Halt('stuck', 'Too many pages');
  }

  /** Asks the server what goes where; it may need longer than Chrome lets one request take. */
  private async plan(w: ApplyWork, page: Page): Promise<Extract<ApplyPlan, { pending: false }>> {
    const body = forServer(page);
    for (let i = 0; i < 20; i++) {
      const r = await this.post<ApplyPlan>(w.id, 'page', { page: body, poll: i > 0 });
      if (!r.pending) {
        if (r.stop) throw new Halt(r.stop.need, r.stop.reason);
        return r;
      }
      await sleep(500);
    }
    throw new Halt('stuck', 'Working out the answers took too long');
  }

  /** Fills what the server knows, reads it back, and goes on only when nothing required is left. */
  private async fillPage(w: ApplyWork, tabId: number, page: Page): Promise<Page> {
    for (let round = 0; round < 10; round++) {
      const plan = await this.plan(w, page);
      const results: { key: string; ok: boolean; value?: string; why?: string; options?: string[] }[] = [];
      for (const a of plan.fills) {
        const f = page.fields.find((x) => x.id === a.id) ?? page.fields.find((x) => x.label === a.label);
        if (!f) continue;
        const one = (x: ApplyField) =>
          this.fillOne(tabId, page.frameId, x, a).catch((e: Error) => {
            if (e instanceof Halt) throw e;
            return { why: e.message } as Took;
          });
        let r = await one(f);
        if (r.why === 'gone') {
          // some forms draw themselves anew once they have read the resume: the same question, found again
          await sleep(800);
          const fresh = again(await this.look(tabId), f);
          if (fresh) r = await one(fresh);
        }
        results.push({
          key: a.key,
          ok: r.chose !== undefined,
          value: r.chose ?? '',
          why: (r.why ?? '').slice(0, 300),
          options: (r.options ?? []).slice(0, 400).map((o) => o.slice(0, 300)),
        });
      }
      const now = await this.settled(tabId, 8000);
      if (now) page = now;
      let go = await this.post<ApplyGo>(w.id, 'filled', { page: forServer(page), results });
      if (go.pilot?.length) {
        const taken = [];
        for (const p of go.pilot) {
          const r = await this.pilot(w, tabId, 'set', {
            set: p,
            trouble: 'The page did not keep the answer',
          });
          taken.push({ key: p.key, ok: r.how === 'done', value: p.value, why: (r.why ?? '').slice(0, 300) });
        }
        page = (await this.settled(tabId, 8000)) ?? page;
        go = await this.post<ApplyGo>(w.id, 'filled', { page: forServer(page), results: taken });
      }
      if (go.go) return page;
      if (!go.more) {
        await this.keep(w.id, { seen: values(page), told: values(page) });
        await this.hand(tabId, 0, 'mark', '❓').catch(() => undefined);
        throw new Lost(); // the server has already said what it needs from me
      }
    }
    throw new Halt('stuck', 'This page keeps asking for more');
  }

  private async fillOne(tabId: number, frameId: number, f: ApplyField, a: ApplyFill): Promise<Took> {
    const hand = <K extends keyof HandApi>(fn: K, ...args: Parameters<HandApi[K]>) =>
      this.hand(tabId, frameId, fn, ...args);
    const now = async () => again(await this.look(tabId), f);
    if (a.file) {
      const file = { ...(await this.io.file(a.file.fileId)), name: a.file.name };
      const e = await hand('file', f.id, file);
      if (e) return { why: e };
      for (let i = 0; i < 14; i++) {
        await sleep(700);
        // some pages take the file and draw a new upload box; the name on the page is the proof
        if ((await now())?.value || (await hand('shows', file.name))) return { chose: file.name };
      }
      return { why: 'the page did not show the file' };
    }
    const list = f.type === 'select' && f.widget !== 'native';
    if (!a.value && !a.decline && !a.values) {
      const o = f.options.length ? f.options : list ? await this.openList(tabId, frameId, f) : [];
      if (list) await hand('close', f.id);
      return { why: 'its choices were read', options: o };
    }
    if (list) return this.pickOption(tabId, frameId, f, a);
    if (f.type === 'multi') {
      const e = await hand('set', f.id, a.values ?? [a.value]);
      await sleep(250);
      return e ? { why: e, options: f.options } : { chose: (await now())?.value || a.value };
    }
    let want: string | null = a.value;
    if (f.options.length) {
      want = a.decline
        ? (declineIn(f.options) ?? choose(a.value, f.options))
        : choose(a.value, f.options, a.hint);
      if (!want) return { why: `no choice matches “${a.value}”`, options: f.options };
    }
    if (f.type === 'text' && isPlace(f.label)) {
      // many place boxes keep only what was chosen from the list they show while one types
      await hand('type', f.id, want);
      for (let i = 0; i < 15; i++) {
        await sleep(400);
        const list = await hand('near', f.id);
        if (!list && i < 4) continue; // some lists give no sign of themselves before they open
        if (!list) break;
        const hit = list.length ? choose(want, list, a.hint) : null;
        if (!hit) continue;
        await hand('pickNear', f.id, hit);
        await sleep(400);
        const got = (await now())?.value ?? '';
        if (sameValue(f, got, want)) return { chose: got };
        break;
      }
    }
    const e = await hand('set', f.id, want);
    if (e) return { why: e };
    await sleep(200);
    const got = await now();
    // a tick that made its own question go away has been taken
    if (got && sameValue(f, got.value, want)) return { chose: want };
    if (f.widget === 'text' && (await this.mouse.on(tabId))) {
      const at = await hand('rect', f.id);
      if (at && (await this.clickAt(tabId, frameId, at))) await this.keys(tabId, want);
      await sleep(300);
      if (sameValue(f, (await now())?.value ?? '', want)) return { chose: want };
    }
    return { why: 'the page did not keep the answer', options: f.options };
  }

  private async waitOptions(
    tabId: number,
    frameId: number,
    f: ApplyField,
    test: (o: string[]) => unknown = (o) => o.length,
    tries = 8,
  ) {
    let o: string[] = [];
    for (let i = 0; i < tries; i++) {
      await sleep(350);
      o = (await this.hand(tabId, frameId, 'options', f.id)) ?? [];
      if (test(o)) return o;
    }
    return o;
  }
  /** Opens a list and waits for its own options: the last question's list can still be on the page. */
  private async openList(tabId: number, frameId: number, f: ApplyField) {
    const old = String((await this.hand(tabId, frameId, 'options', f.id)) ?? '');
    await this.hand(tabId, frameId, 'open', f.id);
    return this.waitOptions(tabId, frameId, f, (o) => o.length && String(o) !== old);
  }

  private async pickOption(tabId: number, frameId: number, f: ApplyField, a: ApplyFill): Promise<Took> {
    const hand = <K extends keyof HandApi>(fn: K, ...args: Parameters<HandApi[K]>) =>
      this.hand(tabId, frameId, fn, ...args);
    const also = (o: string[]) => {
      for (const x of a.also ?? []) {
        const hit = choose(x, o);
        if (hit) return hit;
      }
      return null;
    };
    const match = (o: string[]) =>
      a.decline ? (declineIn(o) ?? choose(a.value, o)) : (choose(a.value, o, a.hint) ?? also(o));
    let list = await this.openList(tabId, frameId, f);
    if (!list.length && (await this.mouse.on(tabId))) {
      // a list that opens only for a real press
      const at = await hand('rect', f.id);
      if (at && (await this.clickAt(tabId, frameId, at))) list = await this.waitOptions(tabId, frameId, f);
    }
    let hit = match(list);
    if (!hit && f.widget === 'combo' && !a.decline) {
      for (const q of new Set([a.value, a.value.split(/[\s,]+/)[0]!, ...(a.also ?? [])])) {
        await hand('type', f.id, q);
        list = await this.waitOptions(tabId, frameId, f, match, 6);
        hit = match(list);
        if (!hit) {
          await hand('enter', f.id); // Workday searches only on Enter
          list = await this.waitOptions(tabId, frameId, f, match, a.also?.includes(q) ? 3 : 6);
          hit = match(list);
        }
        if (hit) break;
      }
    }
    if (!hit) {
      await hand('close', f.id);
      return { why: `no choice matches “${a.value || 'prefer not to say'}”`, options: list };
    }
    await hand('pick', f.id, hit);
    await sleep(500);
    const took = async () => sameValue(f, again(await this.look(tabId), f)?.value ?? '', hit);
    if (await took()) return { chose: hit };
    if (!(await this.mouse.on(tabId)))
      return { why: `chose “${hit}” but the page did not keep it`, options: list };
    // the page ignored events made by script: real mouse and keyboard for this one control
    const at = await hand('rect', f.id);
    if (at) await this.clickAt(tabId, frameId, at);
    let o = await this.waitOptions(tabId, frameId, f);
    if (!o.includes(hit) && f.widget === 'combo') {
      await this.keys(tabId, hit.slice(0, 24)).catch(() => undefined);
      o = await this.waitOptions(tabId, frameId, f, (x) => x.includes(hit));
    }
    const opt = await hand('rect', f.id, hit);
    if (opt) await this.clickAt(tabId, frameId, opt);
    await sleep(500);
    return (await took())
      ? { chose: hit }
      : { why: `chose “${hit}” but the page did not keep it`, options: list };
  }

  // ------------------------------------------------------------------ the mouse, on the page

  /** Where a frame stands in the tab: each one is asked by the frame around it. */
  private async offset(tabId: number, frameId: number): Promise<{ x: number; y: number } | null> {
    const at = { x: 0, y: 0 };
    for (let id = frameId; id !== 0;) {
      const f = await chrome.webNavigation.getFrame({ tabId, frameId: id }).catch(() => null);
      if (!f || f.parentFrameId < 0) return null;
      const token = crypto.randomUUID();
      await this.hand(tabId, f.parentFrameId, 'heard', ''); // the listener is there before the knock
      await this.hand(tabId, id, 'knock', token);
      await sleep(80);
      const p = await this.hand(tabId, f.parentFrameId, 'heard', token);
      if (!p) return null;
      at.x += p.x;
      at.y += p.y;
      id = f.parentFrameId;
    }
    return at;
  }
  /** A real press at a point of a frame; false = it was not pressed. */
  private async clickAt(tabId: number, frameId: number, p: { x: number; y: number }): Promise<boolean> {
    try {
      const o = await this.offset(tabId, frameId);
      const at = o && { x: o.x + p.x, y: o.y + p.y };
      if (!at || !(await this.mouse.inside(tabId, at))) return false;
      await this.mouse.click(tabId, at);
      return true;
    } catch {
      return false;
    }
  }
  /** Presses with the mouse where that works, else by script. '' = pressed; "go …" = a link for a new tab; else why not. */
  private async pressWith(
    tabId: number,
    frameId: number,
    aim: () => Promise<Aim>,
    script: () => Promise<string>,
    sends: boolean,
  ): Promise<string> {
    const hold = async () => {
      if (!sends) return this.hand(tabId, frameId, 'arm', false).catch(() => undefined);
      // many pages check their fields first and go on a moment later
      await this.hand(tabId, frameId, 'arm', true).catch(() => undefined);
      await sleep(1200);
      await this.hand(tabId, frameId, 'arm', false).catch(() => undefined);
    };
    if (await this.mouse.on(tabId)) {
      const a = await aim();
      if (a?.no) return a.no;
      if (a?.go) {
        await this.hand(tabId, frameId, 'arm', false);
        return `go ${a.go}`;
      }
      if (a?.hit && (await this.clickAt(tabId, frameId, a))) {
        await hold();
        return '';
      }
    }
    // a page that leaves at once cannot answer: it was pressed
    const said = (await script().catch(() => '')) ?? '';
    if (!said) await hold();
    return said;
  }
  private push(tabId: number, frameId: number, kind: string): Promise<string> {
    return this.pressWith(
      tabId,
      frameId,
      () => this.hand(tabId, frameId, 'aim', kind),
      () => this.hand(tabId, frameId, 'press', kind),
      kind !== 'apply' && kind !== 'manual',
    );
  }

  // ------------------------------------------------------------------ the pilot: look, one step, look again

  /** What is on the page now, numbered over all its frames, with a picture where that is allowed. */
  private async view(tabId: number, picture: boolean) {
    const got = (await this.frames(tabId, 'map', [])).filter((f) => f.result?.length);
    const things: (Thing & { n: number })[] = [];
    const where: { frameId: number; i: number }[] = [];
    const starts: { frameId: number; from: number }[] = [];
    for (const f of got.sort((a, b) => a.frameId - b.frameId)) {
      starts.push({ frameId: f.frameId, from: things.length });
      for (const [i, t] of f.result!.entries()) {
        if (things.length >= 160) break;
        things.push({ ...t, n: things.length });
        where.push({ frameId: f.frameId, i });
      }
    }
    let shot: string | null = null;
    if (picture && (await this.mouse.on(tabId))) {
      const secret = (await this.frames(tabId, 'secret', [])).some((f) => f.result);
      if (!secret) {
        for (const s of starts) await this.hand(tabId, s.frameId, 'tags', s.from).catch(() => undefined);
        shot = await this.mouse.picture(tabId);
        await this.all(tabId, 'tags', [null]);
      }
    }
    return { things, where, shot };
  }

  private async pilot(
    w: ApplyWork,
    tabId: number,
    goal: ApplyGoal,
    o: { trouble?: string; set?: { label: string; value: string } } = {},
  ): Promise<{ tabId: number; how: 'moved' | 'done' | 'send' | 'stuck'; why?: string }> {
    const past: string[] = [];
    let page = await this.look(tabId).catch(() => null);
    const start = page ? signature(page) : '';
    const asleep = !!page?.buttons.some((b) => b.kind === 'submit' && b.off);
    const limit = goal === 'set' ? 8 : goal === 'sent' ? 1 : LOOKS;
    for (let i = 0; i < limit; i++) {
      const used = (await this.kept(w.id))?.steps ?? 0;
      if ((used >= ALL_LOOKS || Date.now() - this.since > LONG_MS) && goal !== 'sent')
        return { tabId, how: 'stuck', why: o.trouble || 'It tried for long and did not get further' };
      await this.keep(w.id, { steps: used + 1 });
      if (!page) return { tabId, how: 'stuck', why: 'The page did not answer' };
      const v = await this.view(tabId, goal !== 'login');
      const body = {
        page: forServer(page),
        things: v.things,
        shot: v.shot,
        goal,
        set: o.set ? { label: o.set.label.slice(0, 600), value: o.set.value.slice(0, 6000) } : null,
        trouble: (o.trouble ?? '').slice(0, 600),
        past: past.slice(-20),
        turn: crypto.randomUUID(),
      };
      let s: ApplyStep = { pending: true };
      for (let k = 0; k < 14 && s.pending; k++) s = await this.post<ApplyStep>(w.id, 'step', body);
      if (s.pending) return { tabId, how: 'stuck', why: 'Looking at the page took too long' };
      const at = 'n' in s ? v.where[s.n] : undefined;
      const name = 'n' in s ? `“${(v.things[s.n]?.text ?? '').slice(0, 60)}”` : '';
      let did = '';
      switch (s.act) {
        case 'done':
          return { tabId, how: 'done' };
        case 'closed':
          if (goal !== 'open') return { tabId, how: 'stuck', why: 'The page says the job is closed' };
          throw new Halt(null, 'The job is closed', true);
        case 'person':
          throw new Halt(s.need, s.why || 'Something only you can do is in the way; look at the tab');
        case 'stuck':
          return { tabId, how: 'stuck', why: s.why };
        case 'send': {
          const words = at ? await this.hand(tabId, at.frameId, 'mine', at.i) : '';
          if (words) return { tabId, how: 'send' };
          did = `send ${name}: it is gone`;
          break;
        }
        case 'press': {
          if (!at) break;
          const sends = goal === 'login';
          const r = await this.follow(w.id, tabId, () =>
            this.pressWith(
              tabId,
              at.frameId,
              () => this.hand(tabId, at.frameId, 'aimAt', at.i, sends),
              () => this.hand(tabId, at.frameId, 'pressAt', at.i, sends),
              sends,
            ),
          );
          if (r.tabId !== tabId) return { tabId: r.tabId, how: 'moved' };
          did = `press ${name}${r.said ? `: ${r.said}` : ''}`;
          await sleep(300);
          if (this.mouse.wantsFile(tabId))
            did += (await this.handOver(w, tabId, page, name))
              ? ': your resume is in'
              : ': it wants a file you do not have';
          break;
        }
        case 'type': {
          if (!at) break;
          did = `type into ${name}`;
          const e = await this.typeInto(tabId, at, s.text);
          if (e) did += `: ${e}`;
          break;
        }
        case 'key':
          await this.all(tabId, 'hush', [4000]);
          if (await this.mouse.on(tabId)) await this.mouse.key(tabId, s.key).catch(() => undefined);
          else await this.all(tabId, 'keyOn', [s.key]);
          did = `key ${s.key}`;
          break;
        case 'scroll':
          await this.all(tabId, 'scroll', [s.down]);
          did = `scroll ${s.down ? 'down' : 'up'}`;
          break;
        case 'no':
          did = `${s.why} (not done)`;
          break;
        case 'wait':
          did = 'wait';
          await sleep(2500);
          break;
      }
      await sleep(600);
      const was = `${signature(page)}${page.size}`;
      page = await this.settled(tabId, 7000);
      if (page && `${signature(page)}${page.size}` === was && s.act === 'press') did += ' (nothing changed)';
      // the same thing a third time leads nowhere
      if (past.filter((x) => x === did.slice(0, 200)).length >= 2 && s.act !== 'wait')
        return { tabId, how: 'stuck', why: o.trouble || did };
      past.push(did.slice(0, 200));
      // Submit was off and is on now: what was missing is there
      if (goal === 'go' && asleep && page?.buttons.some((b) => b.kind === 'submit' && !b.off))
        return { tabId, how: 'moved' };
      // another page, or one the hand can read: it takes over again
      if (page && goal !== 'set' && signature(page) !== start && page.kind !== 'other')
        return { tabId, how: 'moved' };
    }
    return { tabId, how: 'stuck', why: o.trouble };
  }
  private async keys(tabId: number, text: string) {
    await this.all(tabId, 'hush', [5000]);
    await this.mouse.type(tabId, text);
  }
  /** The page asked for a file after a press: the server says which one is mine to give. */
  private async handOver(w: ApplyWork, tabId: number, page: Page, name: string): Promise<boolean> {
    const other = /cover|photo|picture|portfolio|transcript|certificate/i.test(name);
    const label = other ? name : 'Resume';
    const f: ApplyField = {
      id: 'chooser',
      label,
      type: 'file',
      widget: 'file',
      options: [],
      required: !other,
      invalid: false,
      max: 0,
      value: '',
    };
    const a = (await this.plan(w, { ...page, fields: [f] })).fills.find((x) => x.file);
    if (!a?.file) {
      this.mouse.forgetFile(tabId);
      return false;
    }
    const ok = await this.mouse.file(tabId, { ...(await this.io.file(a.file.fileId)), name: a.file.name });
    await sleep(2500);
    return ok;
  }
  /** Some forms believe only a person: what is in their boxes is typed again, by the real keyboard. */
  private async retype(tabId: number, page: Page): Promise<void> {
    if (!(await this.mouse.on(tabId))) return;
    for (const f of page.fields
      .filter((x) => x.widget === 'text' && x.value && x.type !== 'textarea')
      .slice(0, 25)) {
      // a place chosen from the box's own list would lose its choice
      if (isPlace(f.label) && (await this.hand(tabId, page.frameId, 'near', f.id))) continue;
      const at = await this.hand(tabId, page.frameId, 'rect', f.id);
      if (at && (await this.clickAt(tabId, page.frameId, at)))
        await this.keys(tabId, f.value).catch(() => undefined);
    }
    await this.all(tabId, 'hush', [2000]);
    await this.mouse.key(tabId, 'Tab').catch(() => undefined);
  }
  private async typeInto(tabId: number, at: { frameId: number; i: number }, text: string): Promise<string> {
    const short = (x: string) => x.replace(/\W+/g, '').toLowerCase();
    if (await this.mouse.on(tabId)) {
      const a = await this.hand(tabId, at.frameId, 'aimAt', at.i, false);
      if (a?.hit && (await this.clickAt(tabId, at.frameId, a))) {
        await this.keys(tabId, text).catch(() => undefined);
        await sleep(250);
        const got = await this.hand(tabId, at.frameId, 'valueAt', at.i);
        if (short(got ?? '').includes(short(text).slice(0, 40))) return '';
      }
    }
    return this.hand(tabId, at.frameId, 'typeAt', at.i, text);
  }

  // ------------------------------------------------------------------ signing in

  private async signIn(w: ApplyWork, tabId: number, page: Page): Promise<void> {
    const mine = 'Sign in in the tab; it goes on by itself after';
    // LinkedIn is the account I live in: ORVYN never types that password
    if (!w.signIn || w.platform === 'linkedin' || page.frameId !== 0) throw new Halt('login', mine);
    if (!(await this.io.vault.isOpen()))
      throw new Halt('vault', 'Unlock the Vault in the extension to sign in');
    const k = await this.kept(w.id);
    const url = page.url;
    const host = new URL(url).hostname;
    const has = (kind: string) => page.buttons.some((b) => b.kind === kind);
    const press = async (kind: 'signin' | 'create') => {
      const e = has(kind) ? await this.push(tabId, 0, kind) : 'no such button';
      if (e) {
        const what = kind === 'create' ? 'Create account' : 'Sign in';
        const r = await this.pilot(w, tabId, 'login', { trouble: `The program finds no “${what}”: ${e}` });
        if (r.how === 'stuck') throw new Halt('login', `${mine} (${what}: ${e})`);
      }
      await sleep(1500);
    };
    const login = await this.io.vault.loginFor(url, w.email);
    if (login && !k?.making) {
      if (k?.made)
        throw new Halt(
          'account',
          `The account was asked for (its login is in your Vault), but the site is not letting it in yet${page.errors.length ? `: ${page.errors[0]}` : ''}`,
        );
      if (page.kind === 'signup' || !page.login) {
        return press('signin');
      }
      if (k?.signed) throw new Halt('login', `The saved login was not accepted. ${mine}`);
      const e = await this.hand(tabId, 0, 'sign', host, login.username, login.password);
      if (e) throw new Halt('login', `${mine} (${e})`);
      await this.keep(w.id, { signed: true });
      return press('signin');
    }
    // no login yet: a new account
    if (!w.makeAccounts || !w.email)
      throw new Halt(
        'account',
        'It wants an account. Make it in the tab, or let ORVYN make accounts in Settings',
      );
    if (k?.made)
      throw new Halt(
        'account',
        `The site did not make the account${page.errors.length ? `: ${page.errors[0]}` : ''}`,
      );
    if (page.kind !== 'signup') {
      return press('create');
    }
    // names, and the agreements I settled, come from the server like on any page; passwords never go there
    if (page.fields.length) page = await this.fillPage(w, tabId, page);
    let password = login?.password;
    if (!password) {
      password = this.io.vault.generate();
      await this.io.vault.keepLogin(url, w.email, password);
      await this.keep(w.id, { making: true });
    }
    const e = await this.hand(tabId, 0, 'sign', host, w.email, password);
    if (e) throw new Halt('account', e);
    await this.keep(w.id, { making: false, made: true });
    return press('create');
  }

  private async mailCode(w: ApplyWork, tabId: number, page: Page): Promise<void> {
    const host = new URL(page.url).hostname;
    for (let i = 0; i < 12; i++) {
      const r = await this.post<ApplyCode>(w.id, 'code', { host });
      if (r.code) {
        const e = await this.hand(tabId, page.frameId, 'code', r.code);
        if (e) break;
        await sleep(400);
        const now = await this.look(tabId);
        const b = now?.buttons.find((x) => ['verify', 'signin', 'next'].includes(x.kind));
        if (b) await this.push(tabId, page.frameId, b.kind);
        await sleep(2000);
        const after = await this.settled(tabId);
        if (after?.kind === 'code')
          throw new Halt('code', 'The code from your mail was typed, but the page still waits');
        return;
      }
      if (r.link) {
        await chrome.tabs.update(tabId, { url: r.link });
        await sleep(2500);
        await this.settled(tabId);
        await this.keep(w.id, { made: false, signed: false }); // the account works now
        await chrome.tabs.update(tabId, { url: w.url });
        await sleep(1500);
        return;
      }
      await sleep(5000);
      const now = await this.look(tabId).catch(() => null);
      if (now && now.kind !== 'code') return; // I did it meanwhile
    }
    throw new Halt(
      'code',
      'The site sent you a code or a link. Put it in the tab; it goes on by itself after',
    );
  }

  // ------------------------------------------------------------------ the one way to send

  private async send(w: ApplyWork): Promise<void> {
    const tabId = (await this.tabOf(w.id))?.id;
    if (tabId === undefined) throw new Halt('tab', 'Its tab was closed; Go on opens it again');
    let page = await this.settled(tabId, 8000);
    if (!page) throw new Halt('tab', 'Its page did not answer; look at the tab');
    const one = () => page!.buttons.find((b) => b.kind === 'submit');
    if (page.kind !== 'done' && !w.spent && one()?.n !== 1) {
      // found by looking before: it is looked for again, before the permit is asked for
      await this.all(tabId, 'guard', [true]);
      await this.pilot(w, tabId, 'go', { trouble: 'Which button sends the application?' });
      page = (await this.look(tabId)) ?? page;
    }
    if (page.kind === 'done')
      return void (await this.post(w.id, 'sent', { confirmed: true, byMe: true, says: page.heads[0] ?? '' }));
    const words = one()?.text ?? '';
    const errorsBefore = new Set(page.errors);
    const p = await this.post<ApplyPermit>(w.id, 'permit', { page: forServer(page) });
    if (!p.permit) return;
    // no answer from the page counts as pressed too: a page that leaves at once cannot answer
    // from here on: once. Whatever happens next, this button is not pressed again for this application
    const e =
      Date.now() > Date.parse(p.until)
        ? 'the permit ran out'
        : await this.pressOnce(tabId, page.frameId, words);
    if (e) return void (await this.post(w.id, 'sent', { confirmed: false, pressed: false, says: e }));
    let after: Page | null = null;
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      after = await this.look(tabId).catch(() => null);
      if (after?.kind === 'done' || (after && thanks(after.top) && !after.fields.length)) {
        await this.post(w.id, 'sent', { confirmed: true, says: (after.heads[0] ?? '').slice(0, 300) });
        await this.hand(tabId, 0, 'mark', '').catch(() => undefined);
        return;
      }
      if (after?.kind === 'captcha') break;
      // still the form, and it now marks something it did not mark before: the site did not take it
      if (i >= 5 && after?.kind === 'form' && after.fields.length) {
        const marks = after.errors.filter((x) => !errorsBefore.has(x));
        const bad = after.fields.filter((f) => f.invalid).map((f) => f.label);
        if (marks.length || bad.length) {
          const says = [...marks, ...bad].join(' · ').slice(0, 390);
          await this.keep(w.id, { fix: says, seen: undefined, told: undefined });
          return void (await this.post(w.id, 'sent', { confirmed: false, refused: true, says }));
        }
      }
      if (i === 12 || i === 38) {
        // its own words for "we have it" may be in any language
        const r = await this.pilot(w, tabId, 'sent').catch(() => null);
        if (r?.how === 'done') {
          await this.post(w.id, 'sent', { confirmed: true, says: (after?.heads[0] ?? '').slice(0, 300) });
          await this.hand(tabId, 0, 'mark', '').catch(() => undefined);
          return;
        }
      }
    }
    const says =
      after?.kind === 'captcha'
        ? 'The site wants a CAPTCHA before it takes it'
        : after?.kind === 'code'
          ? 'The site wants a code before it takes it'
          : (after?.errors.join(' · ') ?? '');
    await this.post(w.id, 'sent', { confirmed: false, says: says.slice(0, 390) });
    await this.keep(w.id, { seen: undefined, told: undefined });
  }

  /** Submit, once: by the mouse when it lies free, else by script, never both. '' = pressed. */
  private async pressOnce(tabId: number, frameId: number, words: string): Promise<string> {
    if (await this.mouse.on(tabId)) {
      const a = await this.hand(tabId, frameId, 'aimSend', words);
      if (a?.no) return a.no;
      if (a?.hit && (await this.clickAt(tabId, frameId, a))) return '';
    }
    return (await this.hand(tabId, frameId, 'send', words).catch(() => '')) ?? '';
  }

  // ------------------------------------------------------------------ tabs that wait for me

  /** Did I sign in, change something, or send it myself? */
  private async watch(w: { id: string; state: ApplyState; need: ApplyNeed | null }): Promise<void> {
    if (w.state === 'submitted' || w.state === 'skipped') {
      const t = await this.tabOf(w.id);
      if (t) await this.all(t.id!, 'mark', ['']);
      return this.keep(w.id, null); // the tab stays open, for me to look at
    }
    const tab = await this.tabOf(w.id);
    if (!tab || tab.status !== 'complete') return;
    const p = await this.look(tab.id!).catch(() => null);
    if (!p || p.typing || p.busy) return;
    if (p.kind === 'done')
      return void (await this.post(w.id, 'sent', {
        confirmed: true,
        byMe: w.need !== 'unconfirmed',
        says: p.heads[0] ?? '',
      }));
    if (w.need === 'unconfirmed') return;
    const past =
      ['form', 'job', 'chooser'].includes(p.kind) &&
      !(w.need === 'captcha' && p.guarded && p.buttons.some((b) => b.kind === 'submit' && b.off));
    if (
      (['login', 'account', 'captcha', 'code', 'warning'].includes(w.need ?? '') && past) ||
      (w.need === 'vault' && (past || (await this.io.vault.isOpen())))
    ) {
      await this.keep(w.id, { signed: false, made: false });
      await this.io.call('POST', `/apply/applications/${w.id}/continue`);
      return;
    }
    if (p.kind !== 'form' || !p.fields.length) return;
    const k = await this.kept(w.id);
    const now = values(p);
    if (now === k?.told) return;
    // the same twice: I have finished typing
    if (now === k?.seen) {
      await this.keep(w.id, { told: now });
      await this.post(w.id, 'changed', { page: forServer(p) });
    } else await this.keep(w.id, { seen: now });
  }
}

interface Took {
  chose?: string;
  why?: string;
  options?: string[];
}
const code = (e: unknown) => (e as { code?: string }).code ?? (e as Error).message;
const thanks = (url: string) =>
  /\/(thanks?|thank-you|confirmation|success|submitted|application-submitted)\b/i.test(url);
const again = (page: Page | null, f: ApplyField) =>
  page?.fields.find((x) => x.id === f.id) ??
  page?.fields.find((x) => x.label === f.label && x.type === f.type);
const values = (p: HandPage) => JSON.stringify(p.fields.map((f) => [f.label, f.value]));
const signature = (p: HandPage) =>
  JSON.stringify([
    p.url.split('#')[0],
    p.kind,
    p.step,
    p.heads,
    p.fields.map((f) => f.label),
    p.buttons.map((b) => b.text),
  ]);

/** What the server gets: the page's words and fields. Password boxes are never read, so none can be in it. */
export function forServer(p: HandPage): ApplyPage {
  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
  return {
    url: cut(p.url, 4000),
    title: cut(p.title, 400),
    kind: p.kind,
    step: cut(p.step, 200),
    heads: p.heads.slice(0, 12).map((h) => cut(h, 300)),
    text: cut(p.text, 20_000),
    fields: p.fields.slice(0, 200).map((f) => ({
      ...f,
      label: cut(f.label, 1200),
      options: f.options.slice(0, 400).map((o) => cut(o, 300)),
      value: cut(f.value, 12_000),
    })),
    buttons: p.buttons.map((b, n) => ({ n, text: cut(b.text, 80) })),
    errors: p.errors.slice(0, 12).map((e) => cut(e, 300)),
  };
}
