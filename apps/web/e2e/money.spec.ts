import { expect, test } from '@playwright/test';
import { addPayment, importStatement, OWNER, signInWithEmail } from './helpers';

const today = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`;
};

test('Money: typed entries, budgets, a statement import that skips what is already there, edit and delete', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.getByRole('link', { name: 'Money' }).first().click();
  await expect(page.getByRole('heading', { name: 'Money', level: 1 })).toBeVisible();

  // other tests may have spent already: compare with what's there now (Spending's month figure)
  const spent = async () => {
    await page.goto('/money?view=spending');
    const f = page.getByLabel('Spent this month');
    await expect(f).toBeVisible();
    return Number(((await f.textContent()) ?? '0').replace(/[^\d]/g, ''));
  };
  await page.waitForLoadState('networkidle'); // this device has caught up with what others recorded
  const before = await spent();

  // typed through Add: the lunch shows at once, and the month's figure moves
  await addPayment(page, { amount: '240', to: 'Swiggy', category: 'Food & dining' });
  await expect(page.getByText('Spent ₹240')).toBeVisible();
  const list = page.getByRole('list', { name: 'Transactions' });
  await expect(list.getByText('Swiggy', { exact: true }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  const swiggies = await list.getByText('Swiggy', { exact: true }).count();
  await expect.poll(spent).toBe(before + 240);

  await addPayment(page, { amount: '500', to: 'Rahul', came: true });
  await expect(list.getByText('Rahul')).toBeVisible();

  // a budget for food, from Spending's Budgets
  await page.getByRole('button', { name: 'Budgets' }).click();
  const budgets = page.getByRole('region', { name: 'Set budgets' });
  await budgets.getByLabel('Budget for').selectOption({ label: 'Food & dining' });
  await budgets.getByLabel('Budget amount').fill('200');
  await budgets.getByRole('button', { name: 'Set' }).click();
  await expect(budgets.getByText(/of ₹200/)).toBeVisible();
  await page.keyboard.press('Escape');

  // a statement with the same lunch (same day, same amount) and one new row
  const csv = `Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
${today()},UPI-SWIGGY-swiggy@icici-ICIC0001234-432112345678-UPI,0000432112345678,${today()},240.00,,12345.00
${today()},UPI-UBER INDIA-uber@axis-UTIB0000001-432112345690-UPI,0000432112345690,${today()},180.00,,12165.00
`;
  await importStatement(page, { name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // the lunch typed by hand is the statement's first row; Uber is new spending
  await page.getByRole('tab', { name: /^Already here/ }).click();
  await expect(
    page.getByRole('region', { name: 'Already here' }).getByText('Swiggy', { exact: true }),
  ).toBeVisible();
  await page.getByRole('tab', { name: /^Spending/ }).click();
  await expect(
    page.getByRole('region', { name: 'Spending', exact: true }).getByText('Uber', { exact: true }),
  ).toBeVisible();
  const which = page.getByLabel('Into account');
  if ((await which.inputValue()) === '') await page.getByLabel('New account name').fill('HDFC Savings');
  await page.getByRole('button', { name: /^Bring in \d+ payment/ }).click();
  await expect(page.getByText('1 brought in')).toBeVisible();
  await expect(page.getByText('1 already here')).toBeVisible();
  expect(await spent()).toBe(before + 240 + 180);
  await expect(list.getByText('Uber')).toBeVisible();
  await expect(list.getByText('Swiggy', { exact: true })).toHaveCount(swiggies); // the statement's lunch was the one already here

  // edit: Swiggy was a team dinner → note it, then delete Rahul's
  await list.getByText('Swiggy', { exact: true }).first().click();
  const tx = page.getByRole('dialog', { name: 'Transaction' });
  await tx.getByLabel('Note').fill('team dinner');
  await tx.getByRole('button', { name: 'Save' }).click();
  await list.getByText('Rahul').click();
  await tx.getByRole('button', { name: 'Delete' }).click();
  await expect(list.getByText('Rahul')).toHaveCount(0);
  await expect.poll(spent).toBe(before + 420);
});
