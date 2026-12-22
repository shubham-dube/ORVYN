import { expect, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';

/** Money v3 step 1 (spec 0034 §2): "Which account?" answered once, and joining accounts capture split. */
test('Money v3: a waiting payment finds its account with one answer; split accounts join, and undo', async ({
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
  const at = (min: number) => new Date(Date.now() - 3_600_000 + min * 60_000).toISOString();

  // the person's Federal account, and two captured payments ORVYN couldn't place
  await push('money.account', { name: 'Federal Savings', kind: 'bank', institution: 'Federal' });
  const hint = { institution: 'Federal', last4: '6611', kind: 'bank' };
  for (const [amountMinor, merchant, min] of [
    [31100, 'Zorawar Tea', 0],
    [42200, 'Quillon Books', 5],
  ] as const)
    await push('money.transaction', {
      amountMinor,
      direction: 'debit',
      occurredAt: at(min),
      merchant,
      source: 'sms',
      reviewed: false,
      accountHint: hint,
    });
  // capture split one bank into two before: the person's, and one a message made
  await push('money.account', {
    name: 'Union savings',
    kind: 'bank',
    last4: '7001',
    institution: 'Union Bank',
  });
  const split = await push('money.account', {
    name: 'Union Bank ··001',
    kind: 'bank',
    last4: '001',
    institution: 'Union Bank',
  });
  await push('money.transaction', {
    amountMinor: 55500,
    direction: 'debit',
    occurredAt: at(10),
    merchant: 'Yellowfin',
    source: 'email',
    accountId: split,
    reviewed: false,
  });
  await page.reload();
  await showMoney(page, 'Overview');

  const which = page.getByRole('region', { name: 'Which account' });
  await expect(which.getByText('Which account is Federal ··6611?')).toBeVisible();
  await expect(which.getByText(/2 payments, ₹733/)).toBeVisible();
  await which.getByRole('button', { name: 'Federal Savings' }).click();
  await expect(page.getByText('2 payments moved to Federal Savings')).toBeVisible();
  await expect(which.getByText('Which account is Federal ··6611?')).toBeHidden();

  const join = page.getByRole('region', { name: 'Accounts to join' });
  await expect(join.getByText('Union Bank is here 2 times')).toBeVisible();
  await join.getByRole('button', { name: 'Join them' }).click();
  const sheet = page.getByRole('dialog', { name: 'Is this the same Union Bank?' });
  await expect(sheet.getByText('1 payments move to the one you keep.', { exact: false })).toBeVisible();
  await sheet.getByRole('button', { name: 'Join into one account' }).click();
  await expect(page.getByText('Joined into Union savings')).toBeVisible();
  await expect(join).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('region', { name: 'Accounts to join' })).toBeVisible({ timeout: 10_000 });
});
