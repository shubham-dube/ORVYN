import { expect, test } from '@playwright/test';
import { API, importStatement, OWNER, signInWithEmail } from './helpers';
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
  const oct = (name: string) => ({
    name,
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

  // read, matched to its account by the header, grouped
  await importStatement(page, oct('quill-oct.pdf'));
  await expect(page.getByRole('heading', { name: /^Quill Current/ })).toBeVisible();
  await expect(page.getByText('to the rupee')).toBeVisible();
  await expect(page.getByRole('region', { name: 'New spending' }).getByText('Zephyr Mart')).toBeVisible();
  const moved = page.getByRole('region', { name: 'Money moved' });
  await expect(moved.getByText('Cash from an ATM: it moves to Cash')).toBeVisible();
  // the person says the ATM row is to be left out
  await moved.getByLabel('Cash withdrawal 4 Oct is').selectOption('leave');
  await page.getByRole('button', { name: /^Bring in 2 payments/ }).click();
  await expect(page.getByText('2 brought in')).toBeVisible();
  // the statement is October's
  await page.goto('/money?view=spending');
  await page.getByLabel('Month', { exact: true }).selectOption('2026-10');
  await expect(page.getByRole('list', { name: 'Transactions' }).getByText('Zephyr Mart')).toBeVisible();

  // the same file again: nothing new in it
  await page.goto('/money/import');
  await page.getByLabel('Statement files').setInputFiles(oct('quill-oct-again.pdf'));
  await expect(
    page.getByText('The same file, so there’s nothing new in it.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Look and bring in' })).toHaveCount(0);

  // another month brought in, then taken back from the toast
  await importStatement(page, {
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
  await page.getByRole('button', { name: /^Bring in 1 payment/ }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Statement taken back')).toBeVisible();
  await page.goto('/money?view=spending');
  // searched across every month: gone
  await page.getByRole('button', { name: 'Search payments' }).click();
  await page.getByRole('textbox', { name: 'Search payments' }).fill('orbit books');
  await expect(page.getByText('Nothing matches')).toBeVisible();
});
