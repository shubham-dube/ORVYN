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
  const tick = page.getByRole('region', { name: 'Today', exact: true }).getByRole('checkbox', {
    name: 'Complete Dashboard check',
  });
  // the change goes up first, then Home asks again
  await expect(async () => {
    await page.reload();
    await expect(tick).toBeVisible({ timeout: 3000 });
  }).toPass();
  await tick.click();
  await expect(tick).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('link', { name: 'Today' }).first().click();
  await expect(page).toHaveURL(/\/today/);
  await showList(page);
  await expect(page.getByRole('checkbox', { name: 'Complete Dashboard check' })).toHaveCount(0);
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
