/**
 * The conductor (spec 0036 step 0): takes one link at a time through its pages, in a tab of the "ORVYN Apply" group, and
 * stops at Submit. What it knows is saved after every step, so Chrome may stop this worker at any point.
 */
import { answer, answerKey, bestOption, declineIn, norm } from './facts.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_PAGES = 15;
const MAX_READY = 5; // sites sign people out of tabs that wait too long

// ------------------------------------------------------------------ what is kept
const load = async () => ({ jobs: [], me: {}, ...(await chrome.storage.local.get(['jobs', 'me'])) });
let writing = Promise.resolve();
/** One write at a time: the page and the loop both change jobs. */
function change(fn) {
  const p = writing.then(async () => {
    const s = await load();
    const r = fn(s);
    await chrome.storage.local.set({ jobs: s.jobs, me: s.me });
    return r;
  });
  writing = p.catch(() => {});
  return p;
}
const patch = (id, o) =>
  change((s) => {
    const j = s.jobs.find((x) => x.id === id);
    if (j) Object.assign(j, o, { at: Date.now() });
  });
const note = (id, line) =>
  change((s) => {
    const j = s.jobs.find((x) => x.id === id);
    if (j) j.log = [...(j.log ?? []), `${new Date().toLocaleTimeString()} ${line}`].slice(-200);
  });

// ------------------------------------------------------------------ the hand, in every frame
async function hand(tabId, fn, args = [], frameId) {
  const target = frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
  await chrome.scripting.executeScript({ target, files: ['hand.js'] });
  const r = await chrome.scripting.executeScript({
    target,
    args: [fn, args],
    func: (f, a) => globalThis.__orvynHand?.[f](...a),
  });
  return frameId === undefined ? r : r[0]?.result;
}

/** The page as one: the top frame, or an embedded form (Greenhouse on a company's own site). */
async function look(tabId) {
  const frames = (await hand(tabId, 'read')).filter((f) => f.result);
  const top = frames.find((f) => f.frameId === 0);
  const rank = { captcha: 4, form: 3, login: 2 };
  const inner = frames
    .filter(
      (f) =>
        f.frameId !== 0 &&
        (f.result.kind === 'captcha' || (f.result.kind === 'form' && f.result.fields.length >= 2)),
    )
    .sort((a, b) => rank[b.result.kind] - rank[a.result.kind])[0];
  const use =
    inner && (inner.result.kind === 'captcha' || !['form', 'login', 'done'].includes(top?.result.kind))
      ? inner
      : top;
  return use && { ...use.result, frameId: use.frameId, top: top?.result.url };
}
const signature = (p) =>
  JSON.stringify([
    p.url.split('#')[0],
    p.kind,
    p.step,
    p.heads,
    p.fields.map((f) => f.label),
    p.buttons.map((b) => b.text),
  ]);

/** Waits until the page has stopped changing. */
async function settled(tabId, limit = 20_000) {
  const until = Date.now() + limit;
  let last = '';
  let same = 0;
  let page = null;
  while (Date.now() < until) {
    const tab = await chrome.tabs.get(tabId);
    page =
      tab.status === 'complete' || Date.now() > until - limit / 2
        ? await look(tabId).catch(() => null)
        : null;
    const now = page ? `${signature(page)}${page.size}` : '';
    same = now && now === last ? same + 1 : 0;
    // "other" is usually a page still being drawn
    if (page && !page.busy && same >= (page.kind === 'other' ? 6 : 2)) return page;
    last = now;
    await sleep(600);
  }
  return page;
}

// ------------------------------------------------------------------ real input, only when the page ignored the rest
const within = (p, ms, what) =>
  Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} took too long`)))]);
async function real(tabId, fn) {
  const target = { tabId };
  await chrome.debugger.attach(target, '1.3');
  try {
    const send = (m, p) => within(chrome.debugger.sendCommand(target, m, p), 4000, m);
    // without this, mouse input to a tab that is not in front never returns
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    return await fn({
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
    await chrome.debugger.detach(target).catch(() => {});
  }
}

// ------------------------------------------------------------------ filling
const digits = (s) => String(s).replace(/\D/g, '');
function took(f, want) {
  if (!f?.value) return false;
  if (f.type === 'file' || f.type === 'checkbox') return true;
  if (/phone|mobile/i.test(f.label) && digits(want).length > 6)
    return digits(f.value).slice(-8) === digits(want).slice(-8);
  const g = norm(f.value);
  const w = norm(want);
  return g === w || (f.type === 'select' && (g.includes(w) || w.includes(g)));
}
const again = (page, f) =>
  page?.fields.find((x) => x.id === f.id) ??
  page?.fields.find((x) => x.label === f.label && x.type === f.type);

async function waitOptions(tabId, f, test = (o) => o.length, tries = 8) {
  let o = [];
  for (let i = 0; i < tries; i++) {
    await sleep(350);
    o = (await hand(tabId, 'options', [f.id], f.frameId)) ?? [];
    if (test(o)) return o;
  }
  return o;
}
/** Opens a list and waits for its own options: the last question's list can still be on the page. */
async function openList(tabId, f) {
  const old = String((await hand(tabId, 'options', [f.id], f.frameId)) ?? '');
  await hand(tabId, 'open', [f.id], f.frameId);
  return waitOptions(tabId, f, (o) => o.length && String(o) !== old);
}
async function optionsOf(tabId, f) {
  if (f.options.length || f.type !== 'select') return f.options;
  const o = await openList(tabId, f);
  await hand(tabId, 'close', [f.id], f.frameId);
  return o;
}
/** A city or a school often has several near matches; the state or the country settles it. */
function choose(want, options, me) {
  const hit = bestOption(want, options);
  if (hit) return hit;
  const near = options.filter((o) => norm(o).startsWith(norm(want)));
  return near.find((o) => me.facts?.state && norm(o).includes(norm(me.facts.state))) ?? null;
}

async function pickOption(tabId, f, a, me) {
  const go = (fn, ...args) => hand(tabId, fn, [f.id, ...args], f.frameId);
  const match = (o) => (a.decline ? declineIn(o) : choose(a.value, o, me));
  let list = await openList(tabId, f);
  let hit = match(list);
  if (!hit && f.widget === 'combo' && !a.decline) {
    for (const q of [String(a.value), String(a.value).split(/[\s,]+/)[0]]) {
      await go('type', q);
      list = await waitOptions(tabId, f, (o) => match(o), 6);
      hit = match(list);
      if (!hit) {
        await go('enter'); // Workday searches only on Enter
        list = await waitOptions(tabId, f, (o) => match(o), 6);
        hit = match(list);
      }
      if (hit) break;
    }
  }
  if (!hit) {
    await go('close');
    return { why: `no option matches "${a.value ?? 'prefer not to say'}"`, options: list };
  }
  await go('pick', hit);
  await sleep(500);
  if (took(again(await look(tabId), f), hit)) return { chose: hit, how: 'page events' };
  if (f.frameId !== 0) return { why: `chose "${hit}" but the page did not keep it`, options: list };
  // the page ignored events made by script: real mouse and keyboard for this one control
  await real(tabId, async (r) => {
    const at = await go('rect');
    if (at) await r.click(at);
    let o = await waitOptions(tabId, f);
    if (!o.includes(hit) && f.widget === 'combo') {
      await r.type(hit.slice(0, 24));
      o = await waitOptions(tabId, f, (x) => x.includes(hit));
    }
    const opt = await go('rect', hit);
    if (opt) await r.click(opt);
  });
  await sleep(500);
  return took(again(await look(tabId), f), hit)
    ? { chose: hit, how: 'real input' }
    : { why: `chose "${hit}" but the page did not keep it`, options: list };
}

async function fillOne(tabId, f, a, me) {
  const go = (fn, ...args) => hand(tabId, fn, [f.id, ...args], f.frameId);
  if (a.file) {
    const onPage = (fn, ...args) => hand(tabId, fn, args, f.frameId);
    const e = await go('file', a.file);
    if (e) return { why: e };
    for (let i = 0; i < 12; i++) {
      await sleep(700);
      // some pages take the file and draw a new upload box; the name on the page is the proof
      if (again(await look(tabId), f)?.value || (await onPage('shows', a.file.name)))
        return { chose: a.file.name, how: 'page events' };
    }
    return { why: 'the page did not show the file' };
  }
  if (f.type === 'select' && f.widget !== 'native') return pickOption(tabId, f, a, me);
  let want = a.value;
  if (f.options.length) {
    want = a.decline ? declineIn(f.options) : choose(a.value, f.options, me);
    if (!want) return { why: `no option matches "${a.value ?? 'prefer not to say'}"`, options: f.options };
  } else if (a.decline) return { skip: true };
  const e = await go('set', want);
  if (e) return { why: e };
  await sleep(250);
  if (took(again(await look(tabId), f), want)) return { chose: want, how: 'page events' };
  if (f.frameId === 0 && f.widget === 'text') {
    await real(tabId, async (r) => {
      const at = await go('rect');
      if (at) await r.click(at);
      await r.type(String(want));
    });
    await sleep(300);
    if (took(again(await look(tabId), f), want)) return { chose: want, how: 'real input' };
  }
  return { why: 'the page did not keep the answer', options: f.options };
}

/** Fills what can be filled, reads it back, and says what is left for me. */
async function fillPage(job, tabId, me, redo) {
  const filled = [];
  const asks = new Map();
  const tried = new Set();
  let page = await look(tabId);
  for (let round = 0; round < 3; round++) {
    let did = 0;
    const splitPhone = page.fields.some(
      (f, i) =>
        /phone code/i.test(f.label) ||
        (/^country$/i.test(f.label) && /^phone/i.test(page.fields[i + 1]?.label ?? '')),
    );
    for (const f0 of page.fields) {
      const f = { ...f0, frameId: page.frameId };
      const k = `${f.label}|${f.type}`;
      if (tried.has(k)) continue;
      let a = f.value && !redo ? null : answer(f, me);
      // what is there stays; after a refused Next, my own words are typed again in case the page never took them
      if (f.value && !(a?.value && f.widget === 'text' && took(f, a.value))) continue;
      tried.add(k);
      if (!a) continue;
      if (a.source === 'my phone' && splitPhone) a = { ...a, value: me.facts.phone_national ?? a.value };
      if (a.ask) {
        asks.set(k, { label: f.label, why: a.ask, type: f.type, options: await optionsOf(tabId, f) });
        continue;
      }
      const r = await fillOne(tabId, f, a, me).catch((e) => ({ why: String(e.message ?? e) }));
      if (r.chose) {
        did++;
        filled.push({
          label: f.label,
          value: String(r.chose),
          source: a.source,
          how: r.how,
          hidden: page.hidden,
        });
        await note(job.id, `✓ ${f.label}: ${r.chose} (${a.source}, ${r.how})`);
      } else if (r.why && f.required)
        asks.set(k, { label: f.label, why: r.why, type: f.type, options: r.options ?? [] });
      else if (r.why) await note(job.id, `– ${f.label}: left empty (${r.why})`);
    }
    page = await settled(tabId, 8000);
    if (!did) break; // answers can reveal more questions, so look again after filling
  }
  // the page as it is now decides, not what was meant
  const empty = page.fields.filter((f) => f.required && !f.value);
  for (const f of empty) {
    const k = `${f.label}|${f.type}`;
    if (!asks.has(k)) asks.set(k, { label: f.label, why: 'still empty', type: f.type, options: f.options });
  }
  for (const k of asks.keys()) if (!empty.some((f) => `${f.label}|${f.type}` === k)) asks.delete(k);
  return {
    page,
    filled,
    asks: [...asks.values()].map((q) => ({ ...q, options: (q.options ?? []).slice(0, 200) })),
  };
}

// ------------------------------------------------------------------ tabs
async function openTab(url) {
  const [group] = await chrome.tabGroups.query({ title: 'ORVYN Apply' });
  const tab = await chrome.tabs.create({
    url,
    active: false,
    ...(group ? { windowId: group.windowId } : {}),
  });
  const g = await chrome.tabs.group({ tabIds: tab.id, ...(group ? { groupId: group.id } : {}) });
  if (!group) await chrome.tabGroups.update(g, { title: 'ORVYN Apply', color: 'blue' });
  await chrome.tabs.update(tab.id, { autoDiscardable: false }); // Memory Saver would throw the filled form away
  return tab.id;
}
const alive = (id) =>
  id
    ? chrome.tabs.get(id).then(
        (t) => t,
        () => null,
      )
    : null;

// ------------------------------------------------------------------ one application, page by page
const stop = async (job, state, why, extra = {}) => {
  await patch(job.id, { state, why, asks: [], ...extra });
  await note(job.id, `■ ${state}${why ? `: ${why}` : ''}`);
};

async function run(job) {
  const { me } = await load();
  let tab = await alive(job.tabId);
  if (!tab) {
    tab = { id: await openTab(job.url) };
    await patch(job.id, { tabId: tab.id, state: 'working', why: 'opening' });
    await note(job.id, `→ ${job.url}`);
  }
  const tabId = tab.id;
  const all = (fn, ...a) => hand(tabId, fn, a).catch(() => {});
  let before = '';
  let retried = false;
  try {
    for (let n = 0; n < MAX_PAGES; n++) {
      let page = await settled(tabId);
      if (!page) return await stop(job, 'needs_me', 'the page did not load');
      await all('guard', true);
      if (await hand(tabId, 'banners', [], 0)) page = await settled(tabId);
      await note(
        job.id,
        `· ${page.kind}${page.step ? ` · ${page.step}` : ''}${page.hidden ? ' · in the background' : ''} · ${page.fields.length} fields`,
      );
      if (page.kind === 'done') return await stop(job, 'submitted', 'the site says it has your application');
      if (page.kind === 'closed') return await stop(job, 'skipped', 'the job is closed');
      if (page.kind === 'captcha') return await stop(job, 'needs_me', 'a CAPTCHA', { wait: 'captcha' });
      if (page.kind === 'login')
        return await stop(
          job,
          'needs_me',
          'sign in or create the account in the tab; ORVYN goes on by itself after',
          { wait: 'login' },
        );
      if (page.kind === 'code')
        return await stop(job, 'needs_me', 'the site sent you a mail or a code', { wait: 'code' });
      if (page.kind === 'job' || page.kind === 'chooser') {
        const r = await hand(tabId, 'press', [page.kind === 'job' ? 'apply' : 'manual'], page.frameId);
        if (r?.startsWith('go ')) await chrome.tabs.update(tabId, { url: r.slice(3) });
        else if (r) return await stop(job, 'needs_me', `could not press Apply (${r})`);
        const was = signature(page);
        await sleep(1500);
        page = await settled(tabId);
        if (page && signature(page) === was) return await stop(job, 'needs_me', 'Apply did nothing');
        continue;
      }
      if (page.kind !== 'form') return await stop(job, 'needs_me', 'I don’t know this page');

      const r = await fillPage(job, tabId, me, retried);
      page = r.page;
      await change((s) => {
        const j = s.jobs.find((x) => x.id === job.id);
        if (j) j.filled = [...(j.filled ?? []), ...r.filled];
      });
      if (r.asks.length)
        return await stop(job, 'needs_me', `${r.asks.length} question${r.asks.length > 1 ? 's' : ''}`, {
          asks: r.asks,
        });
      const next = page.buttons.find((b) => b.kind === 'next');
      const submit = page.buttons.find((b) => b.kind === 'submit');
      if (submit && !next) return await stop(job, 'ready', `press “${submit.text}” yourself`);
      if (!next) return await stop(job, 'needs_me', 'no way forward on this page');
      const now = signature(page);
      if (now === before) {
        if (retried)
          return await stop(
            job,
            'needs_me',
            `the page will not go on${page.errors.length ? `: ${page.errors.join(' · ')}` : ''}`,
          );
        retried = true;
      } else retried = false;
      before = now;
      const e = await hand(tabId, 'press', ['next'], page.frameId);
      if (e) return await stop(job, 'needs_me', `Next: ${e}`);
      await note(job.id, `→ ${next.text}`);
      await patch(job.id, { pages: n + 1 });
      await sleep(1500);
    }
    await stop(job, 'needs_me', 'too many pages');
  } finally {
    await all('guard', false); // from here on the page is mine, Submit included
  }
}

// ------------------------------------------------------------------ the loop
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    await watch();
    for (;;) {
      const { jobs } = await load();
      const job =
        jobs.find((j) => j.state === 'working') ?? // stopped half way: go on
        (jobs.filter((j) => j.state === 'ready').length < MAX_READY &&
          jobs.find((j) => j.state === 'queued'));
      if (!job) break;
      await patch(job.id, { state: 'working', why: '' });
      await run(job).catch((e) => stop(job, 'needs_me', `something went wrong: ${e.message ?? e}`));
    }
  } finally {
    running = false;
  }
}
/** Tabs that wait for me: did I sign in, or send it? */
async function watch() {
  const { jobs } = await load();
  for (const j of jobs) {
    if (!(j.state === 'ready' || (j.state === 'needs_me' && j.wait))) continue;
    if (!(await alive(j.tabId))) {
      await stop(j, 'needs_me', 'its tab was closed; Continue opens it again', { wait: '' });
      continue;
    }
    const p = await look(j.tabId).catch(() => null);
    if (!p) continue;
    if (p.kind === 'done') await stop(j, 'submitted', 'the site says it has your application', { wait: '' });
    else if (j.wait && ['form', 'job', 'chooser'].includes(p.kind))
      await patch(j.id, { state: 'working', wait: '', why: '' });
  }
}

const api = {
  state: load,
  async add({ urls }) {
    await change((s) => {
      for (const url of urls)
        if (!s.jobs.some((j) => j.url === url))
          s.jobs.push({
            id: crypto.randomUUID(),
            url,
            state: 'queued',
            why: '',
            log: [],
            filled: [],
            asks: [],
            at: Date.now(),
          });
    });
    void tick();
  },
  me: ({ me }) => change((s) => void (s.me = { ...s.me, ...me })),
  async continue({ id, answers = {} }) {
    await change((s) => {
      s.me.answers = { ...s.me.answers };
      for (const [label, v] of Object.entries(answers)) if (v) s.me.answers[answerKey(label)] = v;
      const j = s.jobs.find((x) => x.id === id);
      if (j) Object.assign(j, { state: 'working', why: '', wait: '', asks: [] });
    });
    void tick();
  },
  async show({ id }) {
    const j = (await load()).jobs.find((x) => x.id === id);
    const t = await alive(j?.tabId);
    if (!t) return;
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
  },
  remove: ({ id }) => change((s) => void (s.jobs = s.jobs.filter((j) => j.id !== id))),
  tick: async () => void tick(),
};
chrome.runtime.onMessage.addListener((m, from, reply) => {
  // only our own page may ask; a site cannot
  if (from.id !== chrome.runtime.id || !from.url?.startsWith(chrome.runtime.getURL('')) || !api[m?.do])
    return;
  Promise.resolve(api[m.do](m)).then(
    (ok) => reply({ ok }),
    (e) => reply({ error: String(e.message ?? e) }),
  );
  return true;
});
globalThis.orvynApply = api; // for the test, which talks to this worker directly
chrome.action.onClicked.addListener(() => void chrome.tabs.create({ url: 'run.html' }));
chrome.alarms.create('tick', { periodInMinutes: 0.5 }); // wakes this worker if Chrome stopped it
chrome.alarms.onAlarm.addListener(() => void tick());
chrome.tabs.onUpdated.addListener((_id, c) => void (c.status === 'complete' && tick()));
void tick();
