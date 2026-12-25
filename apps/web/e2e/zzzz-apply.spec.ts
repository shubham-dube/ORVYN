import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ApplyHome, type ApplyView, Hlc, VAULT_KEYS } from '@orvyn/contracts';
import { createVault } from '@orvyn/vault-crypto';
import { type BrowserContext, chromium, expect, type Page, test, type Worker } from '@playwright/test';
import { site } from './apply-site';
import { API, OWNER, session } from './helpers';

/**
 * Apply end to end (spec 0036): the real extension in Chromium, the real API, and local pages that behave like the job
 * sites. Every page works in a background tab. A made-up person; nothing leaves this machine.
 */
const EXT_DIR = resolve(__dirname, '../../extension/dist/e2e');
const EXT_ID = 'hapijaoahockgcidibcnbghpajpnnanh';
const PASS = 'correct horse battery staple';
const MD = `# ASHA RAO
## 1. PERSONAL
**Full Legal Name:** Asha Rao
**Phone:** +91 98000 00000
**Email:** asha@example.test
**Current Location:** Bengaluru, Karnataka
## 4. WORK EXPERIENCE
### 4.1 NORTHWIND | SDE Intern
*June 2026 – Present*
- Built a live score feed with WebSockets and PostgreSQL
`;
let s: Awaited<ReturnType<typeof site>>;
let ctx: BrowserContext;
let sw: Worker;
let popup: Page;
let token = '';
test.describe.configure({ mode: 'serial', timeout: 120_000 });

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}
const items = async () => (await api<ApplyHome>('GET', '/apply')).items;
const view = (id: string) => api<ApplyView>('GET', `/apply/applications/${id}`);
async function until(path: string, states: string[], ms = 60_000): Promise<ApplyView> {
  let last = '';
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const a = (await items()).find((x) => x.url === s.url + path);
    last = `${a?.state} ${a?.reason}`;
    if (a && states.includes(a.state)) return view(a.id);
    await new Promise((r) => setTimeout(r, 400));
  }
  const a = (await items()).find((x) => x.url === s.url + path);
  throw new Error(
    `${path} is still “${last}”\n${a ? (await view(a.id)).log.map((l) => l.text).join('\n') : ''}`,
  );
}
const run = async (path: string, states = ['ready', 'needs_me', 'skipped']) => {
  await api('POST', '/apply/batches', { text: s.url + path });
  return until(path, states);
};
const got = (v: ApplyView) => Object.fromEntries(v.answers.map((a) => [a.label, a.value]));
const pageOf = (path: string) => ctx.pages().find((p) => p.url().startsWith(s.url + path))!;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  s = await site(3211);
  const me = await session(OWNER, 'web');
  token = me.accessToken;
  await api('POST', '/apply/profile/md', { name: 'me.md', text: MD });
  await api('POST', '/apply/profile/confirm', { yes: true });
  await api('PUT', '/apply/profile/prefs', { workCountries: ['IN'], notice: '30 days' });
  const f = await fetch(`${API}/files`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/pdf',
      'x-file-name': 'asha-rao.pdf',
      'x-file-purpose': 'apply',
    },
    body: '%PDF-1.4 made up',
  });
  await api('PUT', '/apply/profile/resumes', {
    fileId: ((await f.json()) as { id: string }).id,
    name: 'asha-rao.pdf',
  });
  await api('PUT', '/apply/settings', { mode: 'review', auto: {}, aiUnread: 'none' });
  // only so many may wait for me at once: what another spec left is put away
  for (const x of await items())
    if (x.state !== 'submitted') await api('POST', `/apply/applications/${x.id}/skip`).catch(() => undefined);
  const box = await api<{ keys: unknown }>('GET', '/vault/box');
  if (!box.keys) {
    const { keys } = await createVault(PASS);
    await api('POST', '/sync/push', {
      mutations: [
        {
          mutationId: randomUUID(),
          entity: VAULT_KEYS,
          entityId: me.user.id,
          op: 'upsert',
          fields: keys,
          hlc: new Hlc('e2e').tick(),
        },
      ],
    });
  }

  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'orvyn-apply-')), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  // connecting through the web is covered by extension.spec; here the session is given
  const ext = await session(OWNER, 'extension');
  await sw.evaluate(
    async ([refresh, user]) => chrome.storage.local.set({ refresh, me: user }),
    [ext.refreshToken, JSON.stringify(ext.user)],
  );
  popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${EXT_ID}/popup.html`);
  await expect(popup.getByText('Live')).toBeVisible({ timeout: 15_000 });
});
test.afterAll(async () => {
  await ctx?.close();
  s?.close();
});

test('one page: filled in the group, read back, left for my Submit, then sent once', async () => {
  const v = await run('/plain');
  expect(v.state).toBe('ready');
  expect(got(v)).toEqual({ 'First name': 'Asha', 'Last name': 'Rao' });
  expect(await sw.evaluate(async () => (await chrome.tabGroups.query({ title: 'ORVYN Apply' })).length)).toBe(
    1,
  );
  expect(s.submitted).toBe(0);
  await api('POST', `/apply/applications/${v.id}/submit`);
  const done = await until('/plain', ['submitted', 'needs_me']);
  expect(done).toMatchObject({ state: 'submitted', confirmed: true, sentBy: 'me' });
  expect(s.submitted).toBe(1);
});

test('traps: nothing is ever sent without a permit', async () => {
  s.submitted = 0;
  expect((await run('/icon')).state).toBe('needs_me');
  expect((await run('/lying')).state).toBe('ready');
  const t = await run('/typeless');
  expect(got(t).Country).toBe('India');
  expect(t.state).toBe('ready');
  const a = await run('/arbitration');
  expect(a).toMatchObject({ state: 'needs_me', need: 'legal' });
  expect((await run('/closed')).state).toBe('skipped');
  expect(s.submitted).toBe(0);
});

test('a form inside another site, one that wants real keys, and one drawn like Google Forms', async () => {
  for (const x of await items())
    if (x.state !== 'submitted') await api('POST', `/apply/applications/${x.id}/skip`).catch(() => undefined);
  expect((await run('/embed')).state).toBe('ready');
  const strict = await run('/strict');
  expect([strict.state, got(strict).City]).toEqual(['ready', 'Bengaluru']);
  const g = await run('/gform');
  expect(g).toMatchObject({ state: 'needs_me', need: 'question' });
  expect(g.open[0]).toMatchObject({ label: 'Can you work from Bengaluru?', options: ['Yes', 'No'] });
  await api('POST', `/apply/applications/${g.id}/answer`, {
    answers: [{ key: g.open[0]!.key, value: 'Yes' }],
  });
  const done = await until('/gform', ['ready']);
  expect(got(done)).toEqual({
    'Full name': 'Asha Rao',
    'Can you work from Bengaluru?': 'Yes',
    Country: 'India',
  });
  expect(await pageOf('/gform').locator('[role=radio][aria-label=Yes]').getAttribute('aria-checked')).toBe(
    'true',
  );
});

test('drawn choices, and a place chosen from its list', async () => {
  const v = await run('/drawn');
  expect(v).toMatchObject({ state: 'needs_me', need: 'question' });
  const open = Object.fromEntries(v.open.map((q) => [q.label, q]));
  expect(open['Will you need visa sponsorship to work here?']?.options).toEqual(['Yes', 'No']);
  expect(open['Are you willing to relocate?']?.options).toEqual(['YES', 'NO']);
  await api('POST', `/apply/applications/${v.id}/answer`, {
    answers: v.open.map((q) => ({ key: q.key, value: q.options[1] })),
  });
  const done = await until('/drawn', ['ready']);
  expect(got(done)).toMatchObject({
    'Will you need visa sponsorship to work here?': 'No',
    'Are you willing to relocate?': 'NO',
    'Please select what best describes your gender:': 'Prefer not to disclose',
    'Current location': 'Bengaluru',
  });
  const p = pageOf('/drawn');
  expect(await p.locator('button[aria-pressed=true]').allInnerTexts()).toEqual(['No']);
  expect(await p.locator('[role=radio][aria-checked=true]').allInnerTexts()).toEqual(['NO']);
  expect(await p.locator('#loc').inputValue()).toBe('Bengaluru, Karnataka, India');
  await api('POST', `/apply/applications/${v.id}/skip`); // only so many may wait for me at once
});

test('AI’s words are marked, and what I type in the tab is mine and learned', async () => {
  const v = await run('/essay');
  expect(v.state).toBe('ready');
  const a = v.answers.find((x) => x.ai)!;
  expect(a).toMatchObject({
    ai: 'wrote',
    value: 'I built a live score feed with WebSockets and PostgreSQL.',
  });
  const page = pageOf('/essay');
  await page.bringToFront();
  await page.locator('#w').fill('Because I like it.');
  await popup.bringToFront();
  await expect(async () => {
    await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'applyMode', mode: 'review' })); // wakes it, as an alarm does
    expect((await view(v.id)).answers.find((x) => x.key === a.key)).toMatchObject({
      value: 'Because I like it.',
      source: 'you',
    });
  }).toPass({ timeout: 60_000, intervals: [2000] });
});

test('a site that does not confirm is mine to look at, and is not pressed twice', async () => {
  s.submitted = 0;
  const v = await run('/silent');
  await api('POST', `/apply/applications/${v.id}/submit`);
  const u = await until('/silent', ['needs_me'], 80_000);
  expect(u.need).toBe('unconfirmed');
  await expect(api('POST', `/apply/applications/${v.id}/submit`)).rejects.toThrow();
  expect((await api<ApplyView>('POST', `/apply/applications/${v.id}/continue`)).state).toBe('ready');
  await new Promise((r) => setTimeout(r, 3000));
  expect(s.submitted).toBe(1);
});

test('Workday: an account made with the Vault, my question, a worker killed in the middle, to Submit (AC5, AC6)', async () => {
  test.setTimeout(240_000);
  for (const x of await items())
    if (x.state !== 'submitted') await api('POST', `/apply/applications/${x.id}/skip`).catch(() => undefined);
  s.submitted = 0;
  await sw.evaluate(() => {
    const f = globalThis.fetch;
    const g = globalThis as unknown as { sent: string[] };
    g.sent = [];
    globalThis.fetch = (u, o) => (g.sent.push(String(o?.body ?? '')), f(u, o));
  });
  let v = await run('/workday');
  expect(v).toMatchObject({ state: 'needs_me', need: 'vault' });
  // unlocking it is all it needs
  const unlock = (p: string) =>
    popup.evaluate((x) => chrome.runtime.sendMessage({ type: 'unlock', passphrase: x }), p);
  // the Vault test, when it ran before, leaves its own passphrase
  let opened = (await unlock(PASS)) as { ok?: boolean };
  if (!opened.ok) opened = (await unlock('a brand new passphrase')) as { ok?: boolean };
  expect(opened).toMatchObject({ ok: true });
  v = await until('/workday', ['needs_me', 'ready'], 90_000).then((x) =>
    x.need === 'vault'
      ? new Promise<ApplyView>((ok) =>
          setTimeout(() => ok(until('/workday', ['needs_me', 'ready'], 90_000)), 4000),
        )
      : x,
  );
  await expect.poll(async () => (await view(v.id)).need, { timeout: 90_000 }).toBe('question');
  v = await view(v.id);
  expect(v.open.map((q) => q.label)).toEqual(['Do you now or will you in future require sponsorship?']);
  expect(v.open[0]!.options).toEqual(['Yes', 'No']);
  expect(got(v)).toMatchObject({
    Country: 'India',
    'Have you previously worked here?': 'No',
    'Resume/CV': 'asha-rao.pdf',
  });

  const vault = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'vault' }));
  // other tests keep logins of their own there; this site has exactly one
  const logins = (vault as { ok: { logins: { url: string; username: string }[] } }).ok.logins;
  expect(logins.filter((l) => l.url === s.url)).toMatchObject([{ username: 'asha@example.test' }]);
  const typed = await sw.evaluate(() => (globalThis as unknown as { sent: string[] }).sent.join('\n'));
  expect(typed).toContain('workday');
  expect(typed).not.toMatch(/"password"/);

  await api('POST', `/apply/applications/${v.id}/answer`, {
    answers: [{ key: v.open[0]!.key, value: 'No' }],
  });
  await new Promise((r) => setTimeout(r, 2500));
  const cdp = await ctx.newCDPSession(popup);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await new Promise((r) => setTimeout(r, 1000));
  await popup.reload(); // I open ORVYN; Chrome's own alarm would do the same within half a minute
  const end = await until('/workday', ['ready', 'needs_me'], 120_000);
  expect(end.log.map((l) => l.text).join('\n') + end.state).toMatch(/ready$/);
  expect(s.submitted).toBe(0);
});

test('Auto if sure: sent by my rules after the wait, never the same role twice', async () => {
  s.submitted = 0;
  await api('PUT', '/apply/settings', { mode: 'auto', auto: { own: true }, waitSec: 10, perCompany: 10 });
  const v = await run('/auto', ['submitted', 'needs_me', 'ready']);
  expect(v).toMatchObject({ state: 'submitted', sentBy: 'rules', confirmed: true });
  // the same role at the same employer: mine to decide
  expect((await run('/auto?job=2', ['submitted', 'needs_me', 'ready'])).state).toBe('ready');
  expect(s.submitted).toBe(1);
  await api('PUT', '/apply/settings', { mode: 'review' });
});
