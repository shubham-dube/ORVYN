import { expect, test } from '@playwright/test';
import { OWNER, signInWithEmail } from './helpers';

test('no Brief page any more: /brief is Home, and its settings are Morning and evening', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/brief');
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /Good/ })).toBeVisible();

  await page.goto('/settings#morning');
  const saved = (path: string) =>
    page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'PUT' && r.ok());
  for (const [path, act] of [
    ['/brief/settings', () => page.getByLabel('Morning time').fill('06:45')],
    ['/brief/settings', () => page.getByRole('switch', { name: 'Good morning' }).click()],
    ['/brief/settings', () => page.getByRole('switch', { name: 'Payments waiting' }).click()],
    ['/home/settings', () => page.getByLabel('Evening time').fill('20:15')],
  ] as const) {
    const done = saved(path);
    await act();
    await done;
  }
  await page.reload();
  await expect(page.getByLabel('Morning time')).toHaveValue('06:45');
  await expect(page.getByLabel('Evening time')).toHaveValue('20:15');
  await expect(page.getByRole('switch', { name: 'Good morning' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('switch', { name: 'Payments waiting' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});
