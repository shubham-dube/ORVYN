import { expect, test } from '@playwright/test';
import { OWNER, signInWithEmail } from './helpers';

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('Money v2: an expense for another day or month, search and filters, export; no repeating entries', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.getByRole('link', { name: 'Money' }).first().click();
  await expect(page.getByRole('heading', { name: 'Money', level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  const spent = async () => {
    await page.goto('/money?view=spending');
    const f = page.getByLabel('Spent this month');
    await expect(f).toBeVisible();
    return Number(((await f.textContent()) ?? '0').replace(/[^\d]/g, ''));
  };
  const before = await spent();
  const now = new Date();
  const firstOfMonth = iso(new Date(now.getFullYear(), now.getMonth(), 1));
  const lastMonth = iso(new Date(now.getFullYear(), now.getMonth() - 1, 15));

  // 1. the full form: a day earlier in this month
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const add = page.getByRole('dialog', { name: 'Add transaction' });
  await add.getByLabel('Amount (₹)').fill('640');
  await add.getByLabel('Paid to').fill('Zorba dinner');
  await add.getByLabel('Day').fill(firstOfMonth);
  await add.getByRole('button', { name: 'Add', exact: true }).click();
  const list = page.getByRole('list', { name: 'Transactions' });
  await expect(list.getByText('Zorba dinner')).toBeVisible();
  await expect.poll(spent).toBe(before + 640);

  // a day that hasn't happened yet is refused (unless it repeats)
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const again = page.getByRole('dialog', { name: 'Add transaction' });
  await again.getByLabel('Amount (₹)').fill('10');
  await again.getByLabel('Day').fill(iso(new Date(now.getFullYear() + 1, 0, 1)));
  await again.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(again.getByRole('alert')).toContainText('hasn’t happened yet');

  // 2. last month: not in this month's list, but in last month's
  await again.getByLabel('Amount (₹)').fill('300');
  await again.getByLabel('Paid to').fill('Old cinema');
  await again.getByLabel('Day').fill(lastMonth);
  await again.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Spent ₹300')).toBeVisible();
  await expect(list.getByText('Old cinema')).toHaveCount(0);
  expect(await spent()).toBe(before + 640);
  await page.getByLabel('Month', { exact: true }).selectOption(lastMonth.slice(0, 7));
  await expect(list.getByText('Old cinema')).toBeVisible();
  await page.getByLabel('Month', { exact: true }).selectOption(firstOfMonth.slice(0, 7));

  // 3. search, across every month: `/` opens it
  await page.keyboard.press('/');
  const search = page.getByRole('textbox', { name: 'Search payments' });
  await expect(search).toBeFocused();
  await page.keyboard.type('zorba');
  await expect(list.getByText('Zorba dinner')).toBeVisible();
  await expect(page.getByText(/^1 found · ₹640 out/)).toBeVisible();
  await search.fill('old cinema');
  await expect(list.getByText('Old cinema')).toBeVisible();
  await search.fill('nothing like this anywhere');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByRole('button', { name: 'Close search' }).click();

  // 4. every payment to a spreadsheet, from Money settings
  await page.goto('/money/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export to a spreadsheet' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^orvyn-money-\d{4}-\d{2}-\d{2}\.csv$/);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('Date,Time,Type,Amount');
  expect(csv).toContain('Old cinema');
  expect(csv).toContain('Zorba dinner');
  await page.goto('/money?view=spending');

  // 6. repeating entries are gone (spec 0034 §10): no Repeats in Add, and a day to come is refused
  const later = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2));
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const addLater = page.getByRole('dialog', { name: 'Add transaction' });
  await expect(addLater.getByRole('switch', { name: 'Repeats' })).toHaveCount(0);
  await addLater.getByLabel('Amount (₹)').fill('100');
  await addLater.getByLabel('Day').fill(later);
  await addLater.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(addLater.getByRole('alert')).toHaveText('That day hasn’t happened yet.');
  await page.keyboard.press('Escape');

  // accounts and categories are added in Money settings, and nothing there repeats
  await page.goto('/money/settings');
  await expect(page.getByText('Repeating')).toHaveCount(0);
  await page.getByLabel('Account name').fill('Cash wallet');
  await page
    .getByRole('region', { name: 'Accounts' })
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await expect(page.getByText('Cash wallet')).toBeVisible();
  await page.getByLabel('Category name').fill('Pets');
  await page
    .getByRole('region', { name: 'Categories' })
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await expect(page.getByLabel('Rename Pets')).toBeVisible();
});
