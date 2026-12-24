import { expect, test } from '@playwright/test';
import { API, OWNER, signInWithEmail } from './helpers';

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
        m('money.account', bank, {
          name: 'Tern Savings',
          kind: 'bank',
          balanceMinor: 5_000_000,
          balanceAt: ago(10),
        }),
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
  await page.goto('/money?view=now');

  // Needs you asks: a big card payment, and almost the same back in a bank a day later
  const needs = page.getByRole('region', { name: 'Needs you' });
  const ask = needs.getByText('₹30,000 on Kestrel card: cash?');
  await expect(ask).toBeVisible();
  await expect(needs.getByText('₹29,400 should reach a bank, cost ₹600')).toBeVisible();
  const yes = async () => {
    await needs
      .getByRole('group', { name: '₹30,000 on Kestrel card: cash?' })
      .getByRole('button', { name: 'Yes, cash' })
      .click();
    await expect(page.getByText('Cash from Kestrel card: only the ₹600 counts')).toBeVisible();
    await expect(ask).toHaveCount(0);
  };
  await yes();
  // a wrong answer is one tap from undone: the question comes back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ask).toBeVisible({ timeout: 10_000 });
  await yes();

  // the cost shows on Cost of debt, this month
  await page.goto('/money/cost');
  const cash = page.getByRole('region', { name: /^[A-Z][a-z]+$/ }).filter({ hasText: 'Cash from cards' });
  await expect(cash.getByText(/^\d+ times?/)).toBeVisible();

  // it was taken for IPOs (spec 0035 §7): its cost goes to that month's rounds; the switch is kept
  await page.goto('/money/cash');
  const forIpos = page.getByRole('switch', { name: 'For IPOs: ₹30,000 from Kestrel card' });
  await expect(forIpos).toHaveAttribute('aria-checked', 'false');
  await forIpos.click();
  await expect(forIpos).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/for IPOs$/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch', { name: 'For IPOs: ₹30,000 from Kestrel card' })).toHaveAttribute(
    'aria-checked',
    'true',
    { timeout: 10_000 },
  );
});
