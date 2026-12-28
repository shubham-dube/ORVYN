import { expect, test } from '@playwright/test';
import { API, OWNER, signInWithEmail } from './helpers';

/** Money v3 step 2 (spec 0034 §1, §3, §6): Check balances, a shared limit, stable debt and what's coming. */
test('Money v3: check balances moves In hand while typing; stable debt and expected money add up', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.getByRole('link', { name: 'Money' }).first().click();
  await expect(page.getByRole('heading', { name: 'Money', level: 1 })).toBeVisible();
  const token = await page.evaluate(async (api) => {
    const r = await fetch(`${api}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return ((await r.json()) as { accessToken: string }).accessToken;
  }, API);
  let n = 0;
  const push = async (entity: string, fields: Record<string, unknown>) => {
    const id = crypto.randomUUID();
    const r = await page.request.post(`${API}/sync/push`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        mutations: [
          {
            mutationId: crypto.randomUUID(),
            entity,
            entityId: id,
            op: 'upsert',
            fields,
            hlc: `${String(Date.now() + ++n).padStart(15, '0')}:00000:e2e`,
          },
        ],
      },
    });
    expect((await r.json()).applied).toHaveLength(1);
    return id;
  };
  await push('money.account', { name: 'Quill Savings', kind: 'bank' });
  const pool = await push('money.pool', { name: 'Zephyr cards', limitMinor: 30000000 });
  await push('money.account', { name: 'Zephyr Gold', kind: 'card', poolId: pool });
  await page.reload();
  await page.goto('/money?view=now');

  const now = page.getByRole('region', { name: 'In hand' });
  const label = await now
    .getByLabel(/^(In hand|Short): /)
    .getAttribute('aria-label', { timeout: 5000 })
    .catch(() => null);
  const base = label ? Number(label.replace(/[^\d−-]/g, '').replace('−', '-')) * 100 : 0;
  const money = (minor: number) => `${minor < 0 ? '−' : ''}₹${Math.abs(minor / 100).toLocaleString('en-IN')}`;
  const words = (minor: number) => `${minor < 0 ? 'Short' : 'In hand'}: ${money(minor)}`;

  // Check balances: In hand moves while typing; what was changed is saved as checked
  await page.getByRole('link', { name: 'Check balances' }).click();
  await page.waitForURL(/\/money\/check/);
  // an account that arrives while the page is open joins the list, until typing starts
  await push('money.account', { name: 'Late Arrival', kind: 'bank' });
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); // pushed as this device, so nobody nudges it
  await expect(page.getByLabel('Late Arrival: it really is').first()).toBeVisible();
  await page.getByLabel('Quill Savings: it really is').first().fill('90400');
  await page.getByLabel(/^Zephyr cards, 1 card: it really is/).fill('296900');
  await expect(page.getByLabel(`In hand while checking: ${money(base - 20650000)}`)).toBeVisible();
  await page.getByRole('button', { name: 'Save 2 corrections' }).click();
  await expect(page.getByText('2 figures corrected')).toBeVisible();
  await page.waitForURL(/\/money$/);
  await page.goto('/money?view=now');
  await expect(now.getByLabel(words(base - 20650000))).toBeVisible();

  // stable debt: a part kept on cards on purpose lifts In hand from today
  await page.goto('/money/stable');
  await page.getByRole('button', { name: 'Add a part' }).click();
  await page.getByLabel('Part name').fill('My own');
  await page.getByLabel('My own, amount').fill('220000');
  await page.getByRole('button', { name: 'Save from today' }).click();
  await expect(page.getByText('Stable debt is ₹2,20,000 from today')).toBeVisible();
  await page.goto('/money?view=now');
  await expect(now.getByLabel(words(base + 1350000))).toBeVisible();

  // money that will come: never In hand, but After what's coming
  await now.getByRole('button', { name: /After what’s coming/ }).click();
  const coming = page.getByRole('dialog', { name: 'Money that will come' });
  await coming.getByRole('button', { name: 'Add money that will come' }).click();
  await coming.getByLabel('What').fill('Bonus');
  await coming.getByLabel('₹', { exact: true }).fill('40000');
  await coming.getByRole('button', { name: 'Add', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(now.getByLabel(words(base + 1350000))).toBeVisible();
  await expect(now.getByText(money(base + 5350000))).toBeVisible();
});
