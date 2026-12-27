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
  await expect(
    page.getByRole('region', { name: 'Spending', exact: true }).getByText('Zephyr Mart'),
  ).toBeVisible();
  await page.getByRole('tab', { name: /^Doesn’t count/ }).click();
  const moved = page.getByRole('region', { name: 'Doesn’t count' });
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
  // the toast's, not the ones under "Brought in before"
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByText('Statement taken back')).toBeVisible();
  await page.goto('/money?view=spending');
  // searched across every month: gone
  await page.getByRole('button', { name: 'Search payments' }).click();
  await page.getByRole('textbox', { name: 'Search payments' }).fill('orbit books');
  await expect(page.getByText('Nothing matches')).toBeVisible();
});

/** Spec 0037: a raw bank file comes in clean, only spending counts, and one answer goes to every payment of that name. */
test('Money: an import tidies names, keeps transfers out of the count, and remembers an answer', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  const csv = `Name :- ASHA RANI VERMA
Statement of Axis Account No :- 921010012343391

Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL
01-09-2026,,UPI/P2M/432112341101/TINDALE NINE and /Sent u/YES BANK LIMITED YBS,40.00,,9960.00,1
02-09-2026,,UPI/P2A/432112341102/MOHIT KUMAR SEN /Sent u/HDFC BANK,500.00,,9460.00,1
03-09-2026,,UPI/P2M/432112341103/TINDALE NINE and /Paid v/YES BANK LIMITED YBS,60.00,,9400.00,1
04-09-2026,,UPI/P2A/432112341104/ASHA RANI/HDFC/Sent fro/,,1000.00,10400.00,1
05-09-2026,,UPI/P2M/432112341105/SWIGGY /Paid v/AXIS BANK,300.00,,10100.00,1
`;
  await importStatement(page, { name: 'axis-sep.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // the bank and the digits are read from the file
  await expect(page.getByRole('region', { name: 'Axis ··3391 is new here' })).toBeVisible();
  const spending = page.getByRole('region', { name: 'Spending', exact: true });
  await expect(spending.getByRole('row')).toHaveCount(4); // the heading and three payments
  await expect(spending.getByLabel('Swiggy 5 Sept is')).toHaveValue(/^c:/);
  const first = spending.getByLabel('Tindale Nine 1 Sept is');
  await first.selectOption({ label: 'Groceries' });
  await expect(spending.getByRole('status')).toContainText('And 1 more');
  await expect(spending.getByLabel('Tindale Nine 3 Sept is')).toHaveValue(await first.inputValue());
  await page.getByRole('tab', { name: /^Doesn’t count/ }).click();
  const moved = page.getByRole('region', { name: 'Doesn’t count' });
  await expect(moved.getByLabel('Mohit Kumar Sen 2 Sept is')).toHaveValue('person');
  await expect(moved.getByLabel('Asha Rani 4 Sept is')).toHaveValue('transfer');
  await page.getByRole('button', { name: /^Bring in 5 payments/ }).click();
  await expect(page.getByText('5 brought in')).toBeVisible();

  // Spending lists what counts; the rest is one choice away
  await page.goto('/money?view=spending');
  await page.getByLabel('Month', { exact: true }).selectOption('2026-09');
  const list = page.getByRole('list', { name: 'Transactions' });
  await expect(list.getByText('Tindale Nine')).toHaveCount(2);
  await expect(list.getByText('Mohit Kumar Sen')).toHaveCount(0);
  await page.getByLabel('Show payments').selectOption('moved');
  await expect(list.getByText('Mohit Kumar Sen')).toBeVisible();
  await expect(list.getByText('Tindale Nine')).toHaveCount(0);

  // the next statement files the shop the same way
  await importStatement(page, {
    name: 'axis-sep-2.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      csv.split('01-09-2026')[0] +
        '06-09-2026,,UPI/P2M/432112341106/TINDALE NINE and /Sent u/YES BANK LIMITED YBS,25.00,,10075.00,1\n',
    ),
  });
  await expect(page.getByText('Like the times before')).toBeVisible();
});
