import type { SessionResponse } from '@orvyn/contracts';
import { type Page, expect } from '@playwright/test';

export const API = `http://localhost:${process.env.E2E_API_PORT ?? '4100'}`;
export const WEB = `http://localhost:${process.env.E2E_WEB_PORT ?? '3100'}`;
export const OWNER = 'owner@example.test';

/** Signs in through the real email-code flow, reading the code from the API's dev mailbox. */
export async function signInWithEmail(page: Page, email: string, path = '/sign-in', landsOn?: string) {
  if (page.url() !== new URL(path, WEB).toString()) await page.goto(path);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByText('Check your inbox')).toBeVisible();
  let code = '';
  await expect
    .poll(async () => {
      const r = await page.request.get(`${API}/dev/mailbox?email=${encodeURIComponent(email)}`);
      if (!r.ok()) return '';
      code = /\d{6}/.exec(((await r.json()) as { subject: string }).subject)?.[0] ?? '';
      return code;
    })
    .toMatch(/^\d{6}$/);
  await page.getByLabel('Digit 1').click();
  await page.keyboard.type(code);
  if (landsOn) {
    await expect(page).toHaveURL((u) => u.pathname + u.search === landsOn);
    return;
  }
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: /Good (morning|afternoon|evening|night)/ }),
  ).toBeVisible();
}

/** A session of its own, straight from the API: for what a test sets up, or plays the extension with. */
export async function session(email: string, platform = 'web'): Promise<SessionResponse> {
  const post = (path: string, body: unknown) =>
    fetch(API + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  await post('/auth/email/start', { email });
  const mail = (await (await fetch(`${API}/dev/mailbox?email=${encodeURIComponent(email)}`)).json()) as {
    subject: string;
  };
  const r = await post('/auth/email/verify', {
    email,
    code: /\d{6}/.exec(mail.subject)![0],
    device: { name: 'Test', platform, appVersion: '0' },
  });
  return (await r.json()) as SessionResponse;
}

/** Today opens on the List (spec 0033) unless another view was picked before. */
export async function showList(page: Page) {
  await page.getByRole('radio', { name: 'List', exact: true }).click();
}

/** Opens a task from its row. A row just added is still sliding into place, and a robot can press while it moves. */
export async function openTask(page: Page, title: string) {
  const sheet = page.getByRole('dialog', { name: 'Task' });
  await expect(async () => {
    await page
      .getByRole('button', { name: new RegExp(`^${title}`) })
      .first()
      .click();
    await expect(sheet).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return sheet;
}

/** Money has three views (spec 0027 §E); the choice is remembered, so tests pick the one they read. */
export async function showMoney(page: Page, view: 'Now' | 'Spending' | 'Accounts' | 'Cards' | 'History') {
  await page
    .getByRole('radiogroup', { name: 'Money view' })
    .getByRole('radio', { name: new RegExp(`^${view}`) })
    .click();
}

/** A payment through Money's Add, the way a person types one: amount, who, and maybe a category. */
export async function addPayment(
  page: Page,
  p: { amount: string; to: string; came?: boolean; category?: string; account?: string },
) {
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add transaction' });
  await sheet.getByLabel('Amount (₹)').fill(p.amount);
  if (p.came) await sheet.getByRole('radio', { name: 'Came in' }).click();
  await sheet.getByLabel(p.came ? 'From' : 'Paid to').fill(p.to);
  if (p.category) await sheet.getByLabel('Category').selectOption({ label: p.category });
  if (p.account) await sheet.getByLabel('Account').selectOption({ label: p.account });
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet.waitFor({ state: 'hidden' });
}

/** A statement dropped on Import, read, and opened for review. */
export async function importStatement(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto('/money/import');
  await page.getByLabel('Statement files').setInputFiles(file);
  await page.getByRole('button', { name: 'Look and bring in' }).click();
  await page.waitForURL(/review=/);
}
