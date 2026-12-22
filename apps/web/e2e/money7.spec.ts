import { expect, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';

/** Money v3 step 5 (spec 0034 §5): cash from a card is suggested, said yes to, and only its cost is a cost. */
test('Money v3: cash from a card, suggested and said yes to', async ({ page }) => {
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
  const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const bank = crypto.randomUUID();
  const card = crypto.randomUUID();
  let n = 0;
  const m = (entity: string, entityId: string, fields: Record<string, unknown>) => ({
    mutationId: crypto.randomUUID(),
    entity,
    entityId,
    op: 'upsert',
    fields,
    hlc: `${String(Date.now()).padStart(15, '0')}:${String(n++).padStart(5, '0')}:e2e`,
  });
  const r = await page.request.post(`${API}/sync/push`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      mutations: [
        m('money.account', bank, { name: 'Tern Savings', kind: 'bank', balanceMinor: 5_000_000, balanceAt: ago(10) }),
        m('money.account', card, {
          name: 'Kestrel card',
          kind: 'card',
          creditLimitMinor: 10_000_000,
          balanceMinor: 0,
          balanceAt: ago(10),
        }),
        m('money.transaction', crypto.randomUUID(), {
          amountMinor: 3_000_000,
          direction: 'debit',
          occurredAt: ago(3),
          accountId: card,
          merchant: 'Lumen Rentpay',
          source: 'sms',
        }),
        m('money.transaction', crypto.randomUUID(), {
          amountMinor: 2_940_000,
          direction: 'credit',
          occurredAt: ago(2),
          accountId: bank,
          merchant: 'Lumen',
          source: 'sms',
        }),
      ],
    },
  });
  expect((await r.json()).applied).toHaveLength(4);
  await page.reload();
  await showMoney(page, 'Cards');

  const cash = page.getByRole('region', { name: 'Cash from a card' });
  const asked = cash.getByRole('list', { name: 'Was this cash from a card?' });
  await expect(asked.getByText('Lumen Rentpay', { exact: false }).first()).toBeVisible();
  await expect(asked.getByText('Cost ₹600.', { exact: false })).toBeVisible();
  await asked.getByRole('button', { name: /^Yes, cash from the card: Lumen Rentpay/ }).click();
  await expect(page.getByText('Cash from the card: only the cost counts')).toBeVisible();
  await expect(cash.getByText('₹30,000 → ₹29,400')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cost of debt' }).getByText(/Cash charges ₹600/)).toBeVisible();

  // taken back: asked again
  await cash.getByRole('button', { name: /^Undo cash from Lumen Rentpay/ }).click();
  await expect(page.getByText('Taken back')).toBeVisible();
  await expect(asked.getByText('Lumen Rentpay', { exact: false }).first()).toBeVisible();
});
