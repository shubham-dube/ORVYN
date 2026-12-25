/// <reference types="chrome" />
import { choose, declineIn, isPlace, sameValue } from '@orvyn/apply';
import type {
  ApplyCode,
  ApplyField,
  ApplyFill,
  ApplyGo,
  ApplyNeed,
  ApplyNext,
  ApplyPage,
  ApplyPermit,
  ApplyPlan,
  ApplyState,
  ApplyWay,
  ApplyWork,
} from '@orvyn/contracts';
import type { HandApi, HandPage } from './hand.types';

/**
 * The conductor (spec 0036): takes one application at a time through its pages, in a tab of the "ORVYN Apply" group. The
 * server says what goes where and when; this file moves the tab. Everything needed to go on is on the server or in
 * session memory, so Chrome may stop this worker at any point.
 */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MAX_PAGES = 25;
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
  ways?: number;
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
  private asked = false;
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
      else await this.fill(w);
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

  private async fill(w: ApplyWork): Promise<void> {
    let tabId = (await this.tabOf(w.id))?.id;
    if (tabId !== undefined && w.edits.length) {
      // a change to an earlier page can only be typed there: the form is filled again from its start
      const p = await this.settled(tabId);
      const here = new Set(p?.fields.map((f) => `${f.label}|${f.type}`));
      if (!w.edits.every((e) => here.has(`${e.label}|${e.type}`)))
        await chrome.tabs.update(tabId, { url: w.url });
    }
    tabId ??= await this.openTab(w.id, w.url);
    let before = '';
    let retried = false;
    for (let n = 0; n < MAX_PAGES; n++) {
      let page = await this.settled(tabId, n ? 20_000 : 30_000);
      if (!page) throw new Halt('stuck', 'The page did not load');
      await this.all(tabId, 'guard', [true]);
      if (await this.hand(tabId, 0, 'banners')) page = (await this.settled(tabId)) ?? page;
      await this.hand(tabId, 0, 'mark', '✍').catch(() => undefined);
      switch (page.kind) {
        case 'done':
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
          const kind = page.kind === 'job' ? 'apply' : 'manual';
          const at = page;
          const r = await this.follow(w.id, tabId, () => this.hand(tabId!, at.frameId, 'press', kind));
          if (r.said) throw new Halt('stuck', `Could not press Apply (${r.said})`);
          if (r.tabId === tabId) {
            await sleep(1200);
            const now = await this.settled(tabId);
            if (now && signature(now) === signature(page)) await this.way(w, tabId, now);
          }
          tabId = r.tabId;
          continue;
        }
        case 'other':
          await this.way(w, tabId, page);
          continue;
      }
      page = await this.fillPage(w, tabId, page);
      const next = page.buttons.find((b) => b.kind === 'next');
      const submit = page.buttons.find((b) => b.kind === 'submit');
      if (submit && !next) {
        await this.post(w.id, 'last', {
          page: forServer(page),
          submit: submit.n === 1 && !submit.off ? submit.text : '',
        });
        await this.hand(tabId, 0, 'mark', '✅').catch(() => undefined);
        await this.keep(w.id, { seen: values(page), told: values(page) });
        return;
      }
      if (!next) {
        await this.way(w, tabId, page);
        continue;
      }
      const now = signature(page);
      if (now === before) {
        if (retried)
          throw new Halt(
            'stuck',
            `The page will not go on${page.errors.length ? `: ${page.errors.join(' · ')}` : ''}`,
          );
        retried = true;
      } else retried = false;
      before = now;
      const e = await this.hand(tabId, page.frameId, 'press', 'next');
      if (e) throw new Halt('stuck', `Next: ${e}`);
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
      const go = await this.post<ApplyGo>(w.id, 'filled', { page: forServer(page), results });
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
    if (frameId === 0 && f.widget === 'text') {
      const typed = want;
      await this.real(tabId, async (r) => {
        const at = await hand('rect', f.id);
        if (at) await r.click(at);
        await r.type(typed);
      });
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
    let hit = match(list);
    if (!hit && f.widget === 'combo' && !a.decline) {
      for (const q of new Set([a.value, a.value.split(/[\s,]+/)[0]!, ...(a.also ?? [])])) {
        await hand('type', f.id, q);
        list = await this.waitOptions(tabId, frameId, f, match, a.also?.includes(q) ? 3 : 6);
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
    if (frameId !== 0) return { why: `chose “${hit}” but the page did not keep it`, options: list };
    // the page ignored events made by script: real mouse and keyboard for this one control
    await this.real(tabId, async (r) => {
      const at = await hand('rect', f.id);
      if (at) await r.click(at);
      let o = await this.waitOptions(tabId, frameId, f);
      if (!o.includes(hit) && f.widget === 'combo') {
        await r.type(hit.slice(0, 24));
        o = await this.waitOptions(tabId, frameId, f, (x) => x.includes(hit));
      }
      const opt = await hand('rect', f.id, hit);
      if (opt) await r.click(opt);
    });
    await sleep(500);
    return (await took())
      ? { chose: hit }
      : { why: `chose “${hit}” but the page did not keep it`, options: list };
  }

  /** Real mouse and keyboard, for one control, only in the build that has the permission (spec 0036, Safety). */
  private async real(
    tabId: number,
    fn: (r: {
      click(p: { x: number; y: number }): Promise<void>;
      type(t: string): Promise<void>;
    }) => Promise<void>,
  ): Promise<void> {
    if (!chrome.debugger?.attach) return;
    const target = { tabId };
    await chrome.debugger.attach(target, '1.3');
    try {
      const send = async (m: string, p: object) => {
        const late = sleep(4000).then(() => Promise.reject(new Error(`${m} took too long`)));
        await Promise.race([chrome.debugger.sendCommand(target, m, p as Record<string, unknown>), late]);
      };
      // without this, mouse input to a tab that is not in front never returns
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await fn({
        async click({ x, y }) {
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
            await send('Input.dispatchMouseEvent', {
              type,
              x,
              y,
              button: type === 'mouseMoved' ? 'none' : 'left',
              clickCount: type === 'mouseMoved' ? 0 : 1,
            });
        },
        type: (text) => send('Input.insertText', { text }),
      });
    } finally {
      await chrome.debugger.detach(target).catch(() => undefined);
    }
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
      const e = await this.hand(tabId, 0, 'press', kind);
      if (e) throw new Halt('login', `${mine} (${kind === 'create' ? 'Create account' : 'Sign in'}: ${e})`);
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
        if (!has('signin')) throw new Halt('login', mine);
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
      if (!has('create')) throw new Halt('login', mine);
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
    if (has('create')) return press('create');
    throw new Halt('account', 'Its details are typed; press the button that makes the account');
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
        if (b) await this.hand(tabId, page.frameId, 'press', b.kind);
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

  /** A page nobody wrote a rule for: AI may pick one numbered button, three times for one application. */
  private async way(w: ApplyWork, tabId: number, page: Page): Promise<void> {
    const ways = (await this.kept(w.id))?.ways ?? 0;
    const unknown = new Halt('unknown', 'I don’t know this page. Open the form in the tab, then press Go on');
    if (ways >= 3) throw unknown;
    await this.keep(w.id, { ways: ways + 1 });
    const links = await this.hand(tabId, page.frameId, 'links');
    if (!links?.length) throw unknown;
    const r = await this.post<ApplyWay>(w.id, 'way', { page: { ...forServer(page), buttons: links } });
    const pick = links.find((l) => l.n === r.n);
    if (!pick) throw unknown;
    const f = await this.follow(w.id, tabId, () =>
      this.hand(tabId, page.frameId, 'choose', pick.n, pick.text),
    );
    if (f.said) throw unknown;
    await sleep(1200);
  }

  // ------------------------------------------------------------------ the one way to send

  private async send(w: ApplyWork): Promise<void> {
    const tabId = (await this.tabOf(w.id))?.id;
    if (tabId === undefined) throw new Halt('tab', 'Its tab was closed; Go on opens it again');
    const page = await this.settled(tabId, 8000);
    if (!page) throw new Halt('tab', 'Its page did not answer; look at the tab');
    if (page.kind === 'done')
      return void (await this.post(w.id, 'sent', { confirmed: true, byMe: true, says: page.heads[0] ?? '' }));
    const submit = page.buttons.find((b) => b.kind === 'submit');
    const p = await this.post<ApplyPermit>(w.id, 'permit', { page: forServer(page) });
    if (!p.permit) return;
    // no answer from the page counts as pressed too: a page that leaves at once cannot answer
    // from here on: once. Whatever happens next, this button is not pressed again for this application
    const e =
      Date.now() > Date.parse(p.until)
        ? 'the permit ran out'
        : await this.hand(tabId, page.frameId, 'send', submit?.text ?? '').catch(() => '');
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
    const past = ['form', 'job', 'chooser'].includes(p.kind);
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
