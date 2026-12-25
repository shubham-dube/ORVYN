import { expect, test } from '@playwright/test';
import { OWNER, signInWithEmail } from './helpers';

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('IPO end to end: typed in, planned, money sent, answered on their page, decided, and in the Book', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signInWithEmail(page, OWNER);
  await page.goto('/ipo');
  await expect(page.getByText('No market feed is connected yet')).toBeVisible();
  const settings = async (row: string) => {
    await page.goto('/ipo');
    await page.getByRole('button', { name: 'IPO settings' }).click();
    await page.getByRole('dialog', { name: 'IPO settings' }).getByRole('button', { name: row }).click();
  };

  // an IPO by hand
  await settings('Add an IPO by hand');
  const add = page.getByRole('dialog', { name: 'Add an IPO' });
  await add.getByLabel('Company').fill('Mega Power');
  await add.getByLabel('Opens').fill(iso(-1));
  await add.getByLabel('Closes').fill(iso(1));
  await add.getByLabel('Price to (₹)').fill('148');
  await add.getByLabel('Lot (shares)').fill('101');
  await add.getByLabel('Issue size (₹ cr)').fill('1000');
  await add.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('link', { name: 'Mega Power', exact: true }).click();
  await page.waitForURL(/\/ipo\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Mega Power' })).toBeVisible();
  const issue = page.url();

  // figures typed in: GMP and retail subscription → the estimate, demand and odds
  await page.getByText('Odds, papers and figures').click();
  await page.getByRole('button', { name: 'Type figures' }).click();
  const fig = page.getByRole('dialog', { name: 'Type figures' });
  await fig.getByLabel('GMP (₹)').fill('40');
  await fig.getByLabel('Retail (×)').fill('10');
  await fig.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Estimated listing gain' })).toContainText('₹40');
  await expect(page.getByRole('region', { name: 'Live demand' })).toContainText('10×');
  await expect(page.getByText('10% an application')).toBeVisible();

  // where money comes from: a card
  await settings('Where the money comes from');
  await page.getByRole('button', { name: 'Add a source' }).click();
  const src = page.getByRole('dialog', { name: 'Add a source' });
  await src.getByLabel('Name').fill('HDFC card cash');
  await src.getByRole('radio', { name: 'Credit card' }).click();
  await src.getByRole('button', { name: 'Save' }).click();

  // my PAN is kept, and shown masked only
  await settings('My PAN');
  const mine = page.getByRole('dialog', { name: 'My PAN' });
  await mine.getByLabel('PAN').fill('abcde1234f');
  await mine.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'IPO settings' }).click();
  await expect(page.getByRole('dialog', { name: 'IPO settings' })).toContainText('ABCDE····F');
  await expect(page.getByText('ABCDE1234F')).toHaveCount(0);

  // a person, Ready; the old Pool link still lands on People
  await page.goto('/ipo?tab=pool');
  await expect(page).toHaveURL(/\/ipo\/people$/);
  await page.getByRole('button', { name: 'Add person' }).click();
  const pa = page.getByRole('dialog', { name: 'Add a person' });
  await pa.getByLabel('Name').fill('Ravi');
  await pa.getByLabel('UPI ID').fill('ravi.k@okaxis');
  await pa.getByRole('radio', { name: '% of the gain' }).click();
  await pa.getByRole('radio', { name: 'Ready' }).click();
  await pa.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('group', { name: 'Ready' })).toContainText('Ravi');
  await expect(page.getByText('Keeps 25% of the profit')).toBeVisible();

  // Plan it (spec 0035 §2) → Ravi is Ready, so will apply, and needs the money
  await page.goto(issue);
  await page.getByRole('region', { name: 'My round' }).getByRole('button', { name: 'Plan it' }).click();
  const plan = page.getByRole('dialog', { name: 'Plan Mega Power with your people' });
  await expect(plan.getByRole('list', { name: 'What Plan it does' })).toContainText('1 Ready → Will apply');
  await plan.getByRole('button', { name: 'Plan it' }).click();
  const round = page.getByRole('region', { name: 'My round' });
  await expect(round).toContainText('Ravi');
  // ORVYN never pays: the UPI ID to copy, and it's written down once I say it's sent
  await round.getByRole('button', { name: /^Send ₹14,948/ }).click();
  const send = page.getByRole('dialog', { name: 'Send to Ravi' });
  await expect(send).toContainText('ravi.k@okaxis');
  await expect(send.getByRole('link', { name: 'Open my UPI app' })).toHaveCount(0);
  await send.getByLabel('Paid from').selectOption({ label: 'HDFC card cash' });
  await expect(send).toContainText('₹374 is added to this round’s costs');
  await send.getByRole('button', { name: 'I sent ₹14,948' }).click();
  await expect(round.getByRole('button', { name: /^Send/ })).toHaveCount(0);
  // Ask and tell: one queue
  await page.getByRole('button', { name: /^Ask the 1 left/ }).click();
  await expect(page.getByRole('dialog', { name: 'Ask and tell' })).toContainText('Ravi');
  await page.keyboard.press('Escape');

  // Ravi's private page: no account, one tap
  await page.goto('/ipo/people');
  await page
    .getByRole('region', { name: 'For allotment checks' })
    .getByRole('button', { name: 'Change' })
    .last()
    .click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  const link = await page.locator('code').first().innerText();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await theirs.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(theirs.getByRole('heading', { name: 'Apply for Mega Power' })).toBeVisible();
  await expect(theirs.getByText('sent you ₹14,948')).toBeVisible();
  // while bidding they can say no, and change their mind (spec 0035 §11)
  await theirs.getByRole('button', { name: 'I can’t this time' }).click();
  await expect(theirs.getByRole('heading', { name: 'Not applying for Mega Power' })).toBeVisible();
  await theirs.getByRole('button', { name: 'I’ll apply after all' }).click();
  await theirs.getByRole('button', { name: 'I’ve applied' }).click();
  await expect(theirs.getByRole('button', { name: 'I accepted the UPI mandate' })).toBeVisible();
  await other.close();

  await page.goto(issue);
  await expect(round).toContainText('1 applied');
  await round.getByRole('button', { name: /Ravi/ }).click();
  await expect(page.getByRole('dialog', { name: 'Ravi' })).toContainText('said so themselves');
  await page.keyboard.press('Escape');

  // Decide (spec 0035 §8): worth it from the GMP; research waits for SEBI's filing; the month
  await expect(page.getByRole('region', { name: 'Worth it?' })).toContainText('Expected profit');
  await page.getByRole('button', { name: 'One fewer' }).click();
  await expect(page.getByRole('region', { name: 'Research' })).toContainText('filed with SEBI');
  await page.goto('/ipo/month');
  await expect(page.getByRole('region', { name: 'Each IPO' })).toContainText('Mega Power');
  await expect(page.getByRole('img', { name: /Money needed each day/ })).toBeVisible();

  // Money with people: Ravi holds it, and I can write down what comes back
  await page.goto('/ipo/settle');
  const everyone = page.getByRole('region', { name: 'Everyone' });
  await expect(everyone).toContainText('₹14,948');
  await everyone.getByRole('button', { name: 'Record money back from Ravi' }).click();
  await page.getByRole('button', { name: 'Save: Ravi returned ₹14,948' }).click();
  await expect(everyone).not.toContainText('₹14,948');

  // the allotment evening's page
  await page.goto(`${issue}/allotment`);
  await expect(page.getByRole('region', { name: 'Everyone' })).toContainText('Ravi');

  // the Book (spec 0035 §10): an old sheet is brought in only after the button
  await page.goto('/ipo/book');
  await page.getByLabel('Year').selectOption('');
  await page.getByLabel('Outcome').selectOption('');
  const book = page.getByRole('region', { name: 'Book' });
  await expect(book).toContainText('Mega Power');
  await page.getByLabel('Excel file to import').setInputFiles({
    name: 'old.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'IPO,Person,Lots,Allotted,Sold at,Price,Lot size\nOld Corp,Me,1,1,120,100,150\nOld Corp,Chotu,1,1,120,100,150\n',
    ),
  });
  await expect(page.getByRole('heading', { name: 'Import my sheet' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Rows' })).toContainText('“Chotu”: new person?');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Bring in 2 rows' }).click();
  await expect(page.getByText('2 rows came in')).toBeVisible();
  await page.getByLabel('Year').selectOption('');
  const meRow = page.getByRole('row', { name: /Old Corp.*Me/ });
  await expect(meRow).toContainText('₹3,000');
  // my sale can be changed from the Book
  await meRow.getByRole('button', { name: 'Me' }).click();
  const sale = page.getByRole('dialog', { name: 'My application' });
  await sale.getByLabel('Sold at (₹ a share)').fill('130');
  await sale.getByRole('button', { name: 'Save' }).click();
  await expect(meRow).toContainText('₹4,500');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(book).not.toContainText('Old Corp');
});
