import { expect, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';

/** Money v3 step 3 (spec 0034 §8): the old spreadsheet brought in once, then any day opened in History. */
test('Money v3: History fills from my old spreadsheet, and a day opens to where the money was', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.getByRole('link', { name: 'Money' }).first().click();
  await expect(page.getByRole('heading', { name: 'Money', level: 1 })).toBeVisible();
  // an account first, so the sheet has something to match
  const token = await page.evaluate(async (api) => {
    const r = await fetch(`${api}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return ((await r.json()) as { accessToken: string }).accessToken;
  }, API);
  const r = await page.request.post(`${API}/sync/push`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      mutations: [
        {
          mutationId: crypto.randomUUID(),
          entity: 'money.account',
          entityId: crypto.randomUUID(),
          op: 'upsert',
          fields: { name: 'Ember Savings', kind: 'bank' },
          hlc: `${String(Date.now()).padStart(15, '0')}:00000:e2e`,
        },
      ],
    },
  });
  expect((await r.json()).applied).toHaveLength(1);
  await page.reload();
  await showMoney(page, 'History');
  await page.getByRole('button', { name: 'My old spreadsheet' }).click();
  const sheet = page.getByRole('dialog', { name: 'My old spreadsheet' });
  await sheet.getByLabel('Spreadsheet file').setInputFiles({
    name: 'balances.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Date,Federal Savings,Gold loan,Total',
        '01/11/2026,"20,000",5000,25000',
        '02/11/2026,"21,000",5000,26000',
      ].join('\n'),
    ),
  });
  await expect(sheet.getByText('2 rows from 1 Nov 2026 to 2 Nov 2026')).toBeVisible();
  // the column the sheet named after no account is matched by hand
  await sheet.getByLabel('Federal Savings is').selectOption({ label: 'Ember Savings' });
  await sheet.getByLabel('Gold loan is').selectOption({ label: 'A new stable part: Gold loan' });
  await expect(sheet.getByLabel('Total is')).toHaveValue('__leave');
  await expect(sheet.getByRole('region', { name: 'Preview' }).getByText('₹21,000')).toBeVisible();
  await sheet.getByRole('button', { name: 'Bring in 4 figures' }).click();
  await expect(page.getByText('2 figures brought in')).toBeVisible();
  await expect(page.getByText('History now starts on 1 November 2026.')).toBeVisible();

  const first = page.getByRole('row', { name: /^Sunday, 1 November: In hand/ });
  await expect(first).toBeVisible({ timeout: 15_000 });
  await expect(first.getByText('from your spreadsheet')).toBeVisible();
  await first.click();
  const day = page.getByRole('dialog', { name: 'Sunday, 1 November 2026' });
  await expect(day.getByText('From your old spreadsheet.')).toBeVisible();
  const where = day.getByRole('region', { name: 'Where it was' });
  await expect(where.getByText('Ember Savings')).toBeVisible();
  await expect(where.getByText('Your spreadsheet').first()).toBeVisible();
  await expect(where.getByText('₹20,000')).toBeVisible();
  await expect(where.getByText('Gold loan')).toBeVisible();
});
