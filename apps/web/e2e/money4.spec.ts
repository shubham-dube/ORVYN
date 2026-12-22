import { expect, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';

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
  await showMoney(page, 'Overview');

  const now = page.getByRole('region', { name: 'In hand' });
  // figures other tests left behind: everything below is counted from here
  const label = await now
    .getByLabel(/^(In hand|Short): /)
    .getAttribute('aria-label', { timeout: 1500 })
    .catch(() => null);
  const base = label ? Number(label.replace(/[^\d−-]/g, '').replace('−', '-')) * 100 : 0;
  const money = (minor: number) => `${minor < 0 ? '−' : ''}₹${Math.abs(minor / 100).toLocaleString('en-IN')}`;
  await now.getByRole('button', { name: 'Check balances' }).click();
  const check = page.getByRole('dialog', { name: 'Check balances' });
  await check.getByLabel('Quill Savings: In it now').fill('90400');
  await check.getByLabel(/^Zephyr cards: Free limit/).fill('3100');
  // In hand follows the typing
  await expect(check.getByLabel(`In hand while checking: ${money(base - 20650000)}`)).toBeVisible();
  await check.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('2 figures corrected')).toBeVisible();
  await expect(
    now.getByLabel(`${base - 20650000 < 0 ? 'Short' : 'In hand'}: ${money(base - 20650000)}`),
  ).toBeVisible();

  // stable debt: rolled on the cards on purpose, so it isn't today's problem
  await now.getByRole('button', { name: 'Where it is' }).click();
  const sheet = page.getByRole('dialog', { name: base - 20650000 < 0 ? 'Short' : 'In hand' });
  await expect(sheet.getByText('Zephyr Gold')).toBeVisible();
  await expect(sheet.getByText('You checked', { exact: false }).first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Add stable debt' }).click();
  await sheet.getByLabel('Part').fill('My own');
  await sheet.getByLabel('Amount (₹)').fill('220000');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  const hand = page.getByRole('dialog', { name: base + 1350000 < 0 ? 'Short' : 'In hand' });
  await expect(hand.getByText(money(base + 1350000)).first()).toBeVisible();

  // money that will come never counts in hand, but shows what's after it
  await hand.getByRole('button', { name: 'Add money that will come' }).click();
  await hand.getByLabel('What').fill('Bonus');
  await hand.getByLabel('₹', { exact: true }).fill('40000');
  await hand.getByRole('button', { name: 'Add', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(
    now.getByLabel(`${base + 1350000 < 0 ? 'Short' : 'In hand'}: ${money(base + 1350000)}`),
  ).toBeVisible();
  await expect(now.getByText(money(base + 5350000))).toBeVisible();
});
