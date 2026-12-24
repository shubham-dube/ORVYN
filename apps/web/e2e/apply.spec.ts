import type { ApplyField, ApplyHome, ApplyNext, ApplyPage, ApplyPlan } from '@orvyn/contracts';
import { expect, type Page, test } from '@playwright/test';
import { API, OWNER, session, signInWithEmail } from './helpers';

/**
 * Apply on the web (spec 0036): from an empty start to a sent application. The extension's half is played here through
 * the API; the real extension is in zzzz-apply.spec.
 */
test.describe.configure({ mode: 'serial' });
let page: Page;
let token = '';
/** the page as Chrome left it */
let last: ApplyPage;
const MD = `# ASHA RAO
## 1. PERSONAL
**Full Legal Name:** Asha Rao
**Phone:** +91 98000 00000
**Email:** asha@example.test
**Current Location:** Bengaluru, Karnataka
**Notice Period:** 30 days
## 4. WORK EXPERIENCE
### 4.1 NORTHWIND | SDE Intern
*June 2026 – Present*
- Built a live score feed with WebSockets and PostgreSQL
## 7. JOB PREFERENCES
**Notice Period:** 15 days
## 9. STRETCH SKILLS
- **Kubernetes** — read about it
`;
const F = (id: string, label: string, o: Partial<ApplyField> = {}): ApplyField => ({
  id,
  label,
  type: 'text',
  widget: 'text',
  options: [],
  required: true,
  invalid: false,
  max: 0,
  value: '',
  ...o,
});
const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
};
/** Chrome takes the next one, fills this page and says it is the last. */
async function chrome(fields: ApplyField[], open: string[] = []): Promise<string> {
  const { work } = await api<ApplyNext>('POST', '/apply/work/next', { open, vault: false });
  const id = work!.id;
  const at: ApplyPage = {
    url: work!.url,
    title: 'SDE I at Kestrel Pay',
    kind: 'form',
    step: '',
    heads: ['SDE I'],
    text: 'Kestrel Pay builds payment rails with PostgreSQL. Bengaluru, India. '.repeat(8),
    fields,
    buttons: [],
    errors: [],
  };
  const plan = await api<ApplyPlan>('POST', `/apply/work/${id}/page`, { page: at });
  if (plan.pending || plan.stop) throw new Error(JSON.stringify(plan));
  const v = new Map(plan.fills.map((f) => [f.id, f.file?.name ?? f.value]));
  const after = { ...at, fields: fields.map((f) => ({ ...f, value: v.get(f.id) || f.value })) };
  last = after;
  const go = await api<{ go: boolean }>('POST', `/apply/work/${id}/filled`, {
    page: after,
    results: plan.fills.map((f) => ({ key: f.key, ok: true, value: f.file?.name ?? f.value })),
  });
  if (go.go) await api('POST', `/apply/work/${id}/last`, { page: after, submit: 'Submit application' });
  return id;
}
const FORM = [
  F('e1', 'Full name'),
  F('e2', 'Resume/CV', { type: 'file' }),
  F('e3', 'Why are you a good fit for this role?', { type: 'textarea' }),
  F('e4', 'How many hours a week can you work?'),
];
const shot = async (name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const tab = (name: string) => page.getByRole('radio', { name, exact: true }).click();

test.beforeAll(async ({ browser }) => {
  token = (await session(OWNER)).accessToken;
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await signInWithEmail(page, OWNER);
});
test.afterAll(() => page.close());

test('my details: read from the .md, confirmed, settled; a resume; where I may work', async () => {
  await page.getByRole('link', { name: 'Apply' }).first().click();
  await expect(page.getByText('Before it can start')).toBeVisible();
  await page.getByRole('link', { name: 'Open My answers' }).click();
  await page
    .getByLabel('Master .md file')
    .setInputFiles({ name: 'me.md', mimeType: 'text/markdown', buffer: Buffer.from(MD) });
  const ask = page.getByRole('dialog', { name: 'Is this right?' });
  await expect(ask.getByText('Asha Rao', { exact: true })).toBeVisible();
  await ask.getByRole('button', { name: 'Yes, use it' }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByText('Kubernetes')).toBeVisible();

  const settle = page.getByRole('region', { name: 'One thing to settle' });
  await settle.getByRole('button', { name: '30 days' }).click();
  await expect(settle).toBeHidden();

  await page
    .getByLabel('Resume file')
    .setInputFiles({
      name: 'asha-rao.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 made up'),
    });
  const cv = page.getByRole('dialog', { name: 'Resume' });
  await cv.getByLabel('For roles with these words').fill('backend, sde');
  await cv.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('For: backend, sde')).toBeVisible();

  await page.getByRole('region', { name: 'Preferences' }).getByRole('button', { name: 'Edit' }).click();
  const prefs = page.getByRole('dialog', { name: 'Preferences' });
  await prefs.getByRole('checkbox', { name: 'India' }).click();
  await prefs.getByRole('button', { name: 'Add a country' }).click();
  await prefs.getByRole('textbox', { name: 'Pay in India' }).fill('₹18 lakh a year');
  await prefs.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('India: ₹18 lakh a year')).toBeVisible();
  await shot('answers');
});

test('links in, a question answered here, read, changed, and sent with Submit', async () => {
  await tab('Applications');
  await expect(page.getByText('Before it can start')).toBeHidden();
  await page
    .getByRole('textbox', { name: 'Job links' })
    .fill('look https://jobs.lever.co/kestrel/1 and https://jobs.lever.co/kestrel/2');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('2 added')).toBeVisible();

  const id = await chrome(FORM);
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByRole('link', { name: 'Answer' })).toBeVisible();
  await shot('home');
  await needs.getByRole('link', { name: 'Answer' }).click();
  await page.getByLabel('How many hours a week can you work?').fill('40');
  await page.getByRole('button', { name: 'Answer and go on' }).click();
  await expect(page.getByText('It goes on in Chrome')).toBeVisible();

  await chrome(FORM, [id]);
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled();
  const why = page.getByLabel('Why are you a good fit for this role?');
  await expect(why).toHaveValue('I built a live score feed with WebSockets and PostgreSQL.');
  await expect(page.getByText('Written by AI')).toBeVisible();
  await shot('review');
  await why.fill('I built the live score feed your work reminds me of.');
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Use this' }).click();
  await expect(page.getByText('Puts your change into the form')).toBeVisible();

  await chrome(FORM, [id]);
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click(); // before Chrome takes it
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await api('POST', '/apply/work/next', { open: [id], vault: false });
  const { permit } = await api<{ permit: string | null }>('POST', `/apply/work/${id}/permit`, { page: last });
  expect(permit).toBeTruthy();
  await api('POST', `/apply/work/${id}/sent`, { confirmed: true });
  await expect(page.getByText('✓ Sent')).toBeVisible();
});

test('what I answered is learned, and can be changed or forgotten', async () => {
  await page.goto('/apply?tab=answers');
  const learned = page.getByRole('region', { name: 'Learned from you' });
  await learned.getByRole('button', { name: /How many hours a week/ }).click();
  const one = page.getByRole('dialog', { name: 'Your answer' });
  await one.getByLabel('Answer', { exact: true }).fill('45');
  await one.getByRole('button', { name: 'Save' }).click();
  await expect(learned.getByText('45', { exact: true })).toBeVisible();
  await learned.getByRole('button', { name: /How many hours a week/ }).click();
  await one.getByRole('button', { name: 'Forget it' }).click();
  await expect(learned.getByRole('button', { name: /How many hours a week/ })).toBeHidden();
});

test('settings hold on the server at once; numbers; pause; a phone', async () => {
  await tab('Settings');
  await page.getByRole('radio', { name: /Auto if sure/ }).click();
  await page.getByRole('switch', { name: 'Greenhouse may send by itself' }).click();
  await page.getByLabel('Answers by AI it may send unread').selectOption('Short ones');
  await expect
    .poll(async () => {
      const s = await api<{ mode: string; aiUnread: string; auto: object }>('GET', '/apply/settings');
      return [s.mode, s.aiUnread, s.auto];
    })
    .toEqual(['auto', 'short', { greenhouse: true }]);
  await shot('settings');
  await tab('Numbers');
  await expect(page.getByRole('row', { name: /Lever/ })).toBeVisible();
  await shot('numbers');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Go on, in Review' })).toBeVisible();
  expect((await api<ApplyHome>('GET', '/apply')).mode).toBe('paused');

  await page.setViewportSize({ width: 390, height: 844 });
  for (const t of ['', '?tab=answers', '?tab=numbers', '?tab=settings']) {
    await page.goto(`/apply${t}`);
    await expect(page.getByRole('heading', { name: 'Apply', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, t).toBeLessThanOrEqual(0);
    await shot(`phone${t.replace('?tab=', '-')}`);
  }
});
