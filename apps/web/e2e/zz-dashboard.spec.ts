import { expect, test } from '@playwright/test';
import { OWNER, showList, signInWithEmail } from './helpers';

test('Dashboard: the day from the real server; a task ticked here is done in Today too', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await showList(page);
  await page.getByLabel('New task', { exact: true }).fill('Dashboard check today');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Dashboard check').first()).toBeVisible();

  await page.getByRole('link', { name: 'Home' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /Good/ })).toBeVisible();
  // the first card is money, then what is next, the ring and the day
  await expect(page.getByLabel(/^(Safe to spend|Spent today)$/)).toContainText('₹');
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
  // the card shows the first few of the day, so any open one will do; the change goes up first, then Home asks again
  const today = page.getByRole('region', { name: 'Today', exact: true });
  const open = today.getByRole('checkbox', { checked: false }).first();
  await expect(async () => {
    await page.reload();
    await expect(open).toBeVisible({ timeout: 3000 });
  }).toPass();
  const name = (await open.getAttribute('aria-label'))!;
  const tick = today.getByRole('checkbox', { name, exact: true }).first();
  await tick.click();
  await expect(tick).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('link', { name: 'Today' }).first().click();
  await expect(page).toHaveURL(/\/today/);
  await showList(page);
  await expect(page.getByRole('checkbox', { name, exact: true, checked: false })).toHaveCount(0);
});

test('Dashboard: a tick made before the tasks have loaded is still saved', async ({ page }) => {
  // a new browser has no tasks of its own until this first answer
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  await page.route(/\/sync\/pull/, async (route) => {
    await held;
    await route.continue();
  });
  await signInWithEmail(page, OWNER);
  const today = page.getByRole('region', { name: 'Today', exact: true });
  const first = today.getByRole('checkbox', { checked: false }).first();
  await expect(first).toBeVisible();
  const name = (await first.getAttribute('aria-label'))!;
  await first.click();
  await expect(today.getByRole('checkbox', { name, exact: true }).first()).toBeChecked();
  const saved = page.waitForResponse((r) => r.url().includes('/sync/push') && r.ok());
  open();
  await saved;
  await page.reload();
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
  await expect(today.getByRole('checkbox', { name, exact: true, checked: false })).toHaveCount(0);
});

test('Settings: what AI has used, today against the limit, and (owner) by person', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/settings');
  const ai = page.getByTestId('ai-usage');
  await expect(ai).toBeVisible();
  await expect(ai).toContainText('Today, everyone together');
  await expect(ai).toContainText('each person can use at most half');
  await expect(ai.getByText('Everyone today (owner)')).toBeVisible();
  await expect(ai.getByRole('img', { name: 'Your AI cost per day' })).toBeVisible();
});

test('Settings: every device with how notifications reach it, and a test that says what happened', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/settings');
  const panel = page.getByTestId('delivery-check');
  await expect(panel.getByText('this device', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Test every device' }).click();
  await expect(panel.getByText('Delivered live just now.').first()).toBeVisible();
});
