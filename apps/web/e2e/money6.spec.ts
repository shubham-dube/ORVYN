import { expect, test } from '@playwright/test';
import { API, moneyMenu, OWNER, showMoney, signInWithEmail } from './helpers';
import { bankStatementPdf } from './pdf';

/** Money v3 step 4 (spec 0034 §7): a PDF statement read on the server, looked at, brought in, and taken back. */
test('Money v3: a PDF statement is read, grouped, brought in, and undone', async ({ page }) => {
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
  const r = await page.request.post(`${API}/sync/push`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      mutations: [
        {
          mutationId: crypto.randomUUID(),
          entity: 'money.account',
          entityId: crypto.randomUUID(),
          op: 'upsert',
          fields: { name: 'Quill Current', kind: 'bank', institution: 'Federal', last4: '7781' },
          hlc: `${String(Date.now()).padStart(15, '0')}:00000:e2e`,
        },
      ],
    },
  });
  expect((await r.json()).applied).toHaveLength(1);
  await page.reload();
  await showMoney(page, 'Overview');

  await moneyMenu(page, 'Import statement');
  await page.getByLabel('Statement file').setInputFiles({
    name: 'quill-oct.pdf',
    mimeType: 'application/pdf',
    buffer: bankStatementPdf(
      'Federal Bank',
      '7781',
      [
        ['02/10/2026', 'NEFT CR-ACME SALARY', '', '40,000.00', '45,000.00'],
        ['03/10/2026', 'UPI-ZEPHYR MART-432199990001', '1,250.00', '', '43,750.00'],
        ['04/10/2026', 'ATM CASH WDL CHURCH ST', '3,000.00', '', '40,750.00'],
      ],
      '5,000.00',
      '40,750.00',
    ),
  });
  const sheet = page.getByRole('dialog', { name: 'Import statement' });
  await expect(sheet.getByText('3 rows. Opening + rows = closing.')).toBeVisible();
  await expect(sheet.getByLabel('Into account')).toHaveValue(/.+/);
  await expect(sheet.getByLabel('Into account').locator('option:checked')).toHaveText('Quill Current');
  await expect(sheet.getByRole('region', { name: 'New spending' }).getByText('Zephyr Mart')).toBeVisible();
  const moved = sheet.getByRole('region', { name: 'Money moved' });
  await expect(moved.getByText('Cash from an ATM: it moves to Cash')).toBeVisible();
  // the person says the ATM row is to be left out
  await moved.getByLabel('Cash withdrawal 4 Oct').selectOption('leave');
  await expect(sheet.getByRole('region', { name: 'Left out' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Bring in' }).click();
  await expect(page.getByText('2 brought in')).toBeVisible();
  await showMoney(page, 'Activity');
  // the statement is October's: two months back from December
  await page.getByRole('button', { name: 'Previous month' }).click();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByText('October 2026')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Transactions' }).getByText('Zephyr Mart')).toBeVisible();

  // the same file again: nothing new in it
  await showMoney(page, 'Overview');
  await moneyMenu(page, 'Import statement');
  await page.getByLabel('Statement file').setInputFiles({
    name: 'quill-oct-again.pdf',
    mimeType: 'application/pdf',
    buffer: bankStatementPdf(
      'Federal Bank',
      '7781',
      [
        ['02/10/2026', 'NEFT CR-ACME SALARY', '', '40,000.00', '45,000.00'],
        ['03/10/2026', 'UPI-ZEPHYR MART-432199990001', '1,250.00', '', '43,750.00'],
        ['04/10/2026', 'ATM CASH WDL CHURCH ST', '3,000.00', '', '40,750.00'],
      ],
      '5,000.00',
      '40,750.00',
    ),
  });
  await expect(sheet.getByText('This very file was brought in before: nothing new in it.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Bring in' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Cancel' }).click();

  // another month brought in, then taken back from the toast
  await moneyMenu(page, 'Import statement');
  await page.getByLabel('Statement file').setInputFiles({
    name: 'quill-nov.pdf',
    mimeType: 'application/pdf',
    buffer: bankStatementPdf(
      'Federal Bank',
      '7781',
      [['02/11/2026', 'UPI-ORBIT BOOKS-432199990002', '640.00', '', '40,110.00']],
      '40,750.00',
      '40,110.00',
    ),
  });
  await expect(sheet.getByText('1 row. Opening + rows = closing.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Bring in' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Statement taken back')).toBeVisible();
  await showMoney(page, 'Activity');
  await expect(page.getByRole('list', { name: 'Transactions' }).getByText('Orbit Books')).toHaveCount(0);
});
