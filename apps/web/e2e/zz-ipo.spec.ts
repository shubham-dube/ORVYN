import { expect, test } from '@playwright/test';
import { OWNER, signInWithEmail } from './helpers';

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('IPO desk and Pool: an IPO typed in, a partner funded by card, and they confirm on their own page', async ({
  page,
  browser,
}) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/ipo');
  await expect(page.getByText('No market feed is connected yet')).toBeVisible();

  // an IPO by hand
  await page.getByRole('button', { name: 'Add by hand' }).click();
  const add = page.getByRole('dialog', { name: 'Add an IPO' });
  await add.getByLabel('Company').fill('Mega Power');
  await add.getByLabel('Opens').fill(iso(-1));
  await add.getByLabel('Closes').fill(iso(1));
  await add.getByLabel('Price to (₹)').fill('148');
  await add.getByLabel('Lot (shares)').fill('101');
  await add.getByLabel('Issue size (₹ cr)').fill('1000');
  await add.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('link', { name: 'Mega Power' }).click();
  await expect(page.getByRole('heading', { name: 'Mega Power' })).toBeVisible();

  // figures typed in: GMP and retail subscription → odds
  await page.getByRole('button', { name: 'Type figures' }).click();
  const fig = page.getByRole('dialog', { name: 'Type figures' });
  await fig.getByLabel('GMP (₹)').fill('40');
  await fig.getByLabel('Retail (×)').fill('10');
  await fig.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Your odds' }).getByText('10%')).toBeVisible();

  // the Pool: a card source and a partner
  await page.goto('/ipo?tab=pool');
  await page.getByRole('region', { name: 'Sources' }).getByRole('button', { name: 'Add' }).click();
  const src = page.getByRole('dialog', { name: 'Add a source' });
  await src.getByLabel('Name').fill('HDFC card cash');
  await src.getByRole('radio', { name: 'Credit card' }).click();
  await src.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('region', { name: 'Partners' }).getByRole('button', { name: 'Add' }).click();
  const pa = page.getByRole('dialog', { name: 'Add a partner' });
  await pa.getByLabel('Name').fill('Ravi');
  await pa.getByLabel('UPI ID').fill('ravi.k@okaxis');
  await pa.getByRole('radio', { name: '% of the gain' }).click();
  await pa.getByRole('radio', { name: 'Ready' }).click();
  await pa.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Partners' }).getByText('25% of the gain')).toBeVisible();

  // Plan it (spec 0035 §2) → Ravi is Ready, so he will apply; the plan says he needs the whole amount
  await page.goto('/ipo');
  await page.getByRole('link', { name: 'Mega Power' }).click();
  await page.getByRole('button', { name: 'Plan with my partners' }).click();
  const plan = page.getByRole('dialog', { name: 'Plan Mega Power with your partners' });
  await expect(plan.getByRole('list', { name: 'What Plan it does' })).toContainText('1 Ready → Will apply');
  await plan.getByRole('button', { name: 'Plan it' }).click();
  const ravi = page.getByRole('group', { name: 'Ravi' });
  await expect(ravi.getByText('needs')).toBeVisible();
  // Send ₹ opens the UPI app with his UPI ID and the amount (spec 0035 §2); Me is always a row (§6)
  await expect(ravi.getByRole('link', { name: /^Send ₹/ })).toHaveAttribute(
    'href',
    /^upi:\/\/pay\?pa=ravi\.k%40okaxis&pn=Ravi&am=\d+\.00&cu=INR/,
  );
  await expect(page.getByRole('region', { name: 'Me' })).toContainText('My application');

  // Ask and tell: one queue; Ravi is told to apply
  await page.getByRole('button', { name: 'Ask and tell' }).click();
  const tell = page.getByRole('dialog', { name: 'Ask and tell' });
  await expect(tell.getByText('Apply now')).toBeVisible();
  await tell.getByRole('button', { name: 'Done' }).click();
  await ravi.getByRole('button', { name: 'Record transfer' }).click();
  const money = page.getByRole('dialog', { name: 'Record money' });
  await money.getByLabel('From').selectOption({ label: 'HDFC card cash' });
  await expect(money.getByText('a ₹373.7 cost is recorded too')).toBeVisible();
  await money.getByRole('button', { name: 'Record' }).click();
  await expect(ravi.getByText('Money sent')).toBeVisible();

  // Ravi's private page: no account, one tap
  await page.goto('/ipo?tab=pool');
  await page.getByRole('region', { name: 'Partners' }).getByRole('button', { name: /Ravi/ }).click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  const link = await page.locator('code').first().innerText();
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await theirs.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(theirs.getByRole('heading', { name: 'Hi Ravi 👋' })).toBeVisible();
  // while bidding he can say Can't, and change his mind (spec 0035 §11)
  await theirs.getByRole('button', { name: 'Can’t after all' }).click();
  await expect(theirs.getByText('Can’t this time')).toBeVisible();
  await theirs.getByRole('button', { name: 'I’ll apply after all' }).click();
  await expect(theirs.getByText('Money sent')).toBeVisible();
  await theirs.getByRole('button', { name: 'I applied' }).click();
  await expect(theirs.getByRole('button', { name: 'I accepted the UPI mandate' })).toBeVisible();
  await other.close();

  await page.goto('/ipo?tab=pool');
  await page.getByRole('link', { name: /Mega Power/ }).click();
  await expect(page.getByRole('group', { name: 'Ravi' }).getByText('said so themselves')).toBeVisible();

  // Allotment checks (spec 0035 §5): when ORVYN checks; my PAN is kept and shown masked only
  const allot = page.getByRole('region', { name: 'Allotment' });
  await expect(allot).toContainText('every 2 hours');
  await allot.getByRole('button', { name: 'Add' }).click();
  const mine = page.getByRole('dialog', { name: 'My PAN' });
  await mine.getByLabel('PAN').fill('abcde1234f');
  await mine.getByRole('button', { name: 'Save' }).click();
  await expect(allot).toContainText('ABCDE····F');
  await expect(page.getByText('ABCDE1234F')).toHaveCount(0);

  // Decide (spec 0035 §8): Worth it from the GMP; research waits for SEBI's filing; the month plan
  await page.goto('/ipo');
  await page.getByRole('link', { name: 'Mega Power' }).click();
  await expect(page.getByRole('region', { name: 'Worth it' })).toContainText('Expected profit');
  await expect(page.getByRole('region', { name: 'Research' })).toContainText('filed with SEBI');
  await page.goto('/ipo/month');
  await expect(page.getByRole('region', { name: 'IPOs this month' })).toContainText('Mega Power');
  await expect(page.getByRole('region', { name: 'Money out by day' })).toBeVisible();

  // the Book (spec 0035 §10): the round's rows, and an old sheet brought in only after confirming
  await page.goto('/ipo/book');
  await expect(page.getByRole('region', { name: 'Book' })).toContainText('Mega Power');
  await page.getByLabel('Excel file to import').setInputFiles({
    name: 'old.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('IPO,Person,Gain,Settled\nOld Corp,Ravi,2000,Yes\n'),
  });
  const bring = page.getByRole('dialog', { name: 'Bring your sheet in' });
  await expect(bring).toContainText('1 to add');
  await expect(page.getByRole('region', { name: 'Book' })).not.toContainText('Old Corp');
  await bring.getByRole('button', { name: 'Add 1 rows' }).click();
  await expect(page.getByRole('region', { name: 'Book' })).toContainText('Old Corp');
  await page.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByRole('region', { name: 'Book' })).not.toContainText('Old Corp');

  // my own application is a row too: Me, and my sale can be changed from the Book
  await page.getByLabel('Excel file to import').setInputFiles({
    name: 'mine.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('IPO,Person,Lots,Allotted,Sold at,Price,Lot size\nOld Corp,Me,1,1,120,100,150\n'),
  });
  const mineSheet = page.getByRole('dialog', { name: 'Bring your sheet in' });
  await expect(mineSheet).toContainText('1 to add.');
  await mineSheet.getByRole('button', { name: 'Add 1 rows' }).click();
  const meRow = page.getByRole('row', { name: /Old Corp.*Me/ });
  await expect(meRow).toContainText('₹3,000');
  await meRow.getByRole('button', { name: 'Change' }).click();
  const sale = page.getByRole('dialog', { name: 'My application' });
  await sale.getByLabel('Sold at (₹ a share)').fill('130');
  await sale.getByRole('button', { name: 'Save' }).click();
  await expect(meRow).toContainText('₹4,500');
  await page.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByRole('region', { name: 'Book' })).not.toContainText('Old Corp');
});
