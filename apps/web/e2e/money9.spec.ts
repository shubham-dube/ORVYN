import { expect, type Page, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';

const token = (page: Page) =>
  page.evaluate(async (api) => {
    const r = await fetch(`${api}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return ((await r.json()) as { accessToken: string }).accessToken;
  }, API);

/** Spending (spec 0034 §9): a payment typed in a line, then "What was it?" files it and remembers the shop. */
test('Money v3: type a payment, then “What was it?” files it and remembers the shop', async ({ page }) => {
  const me = page;
  await signInWithEmail(me, OWNER);
  // a shop no other test has seen (letters only: numbers are dropped from a shop's name when matching)
  const shop = `Bharat Q${Array.from({ length: 5 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')}`;
  await me.getByRole('link', { name: 'Money' }).first().click();
  await showMoney(me, 'Spending');

  // typed: what was understood shows as it is typed; no category known, so it is asked about
  const box = me.getByLabel('Add a payment');
  await box.fill(`480 at ${shop}`);
  await expect(me.getByText('Ask me later')).toBeVisible();
  await box.press('Enter');
  await expect(me.getByText('Spent ₹480')).toBeVisible();
  await expect(box).toHaveValue('');

  const ask = me.getByRole('region', { name: 'What was it?' });
  await expect(ask.getByText(`₹480 at ${shop}`)).toBeVisible();
  await ask.getByLabel(`Always file ${shop} this way`).check();
  await ask.getByLabel(`Another category for ${shop}`).selectOption({ label: 'Groceries' });
  await expect(me.getByText('Filed as Groceries')).toBeVisible();
  // other payments may still be waiting; this one is not
  await expect(ask.getByText(`₹480 at ${shop}`)).toHaveCount(0);

  // the server remembers it: the shop is filed as Groceries from now on
  await expect
    .poll(async () => {
      const r = await me.request.get(`${API}/money/rules`, {
        headers: { authorization: `Bearer ${await token(me)}` },
      });
      return ((await r.json()) as { merchant: string; category: string | null }[]).find(
        (x) => x.merchant === shop,
      )?.category;
    })
    .toBe('Groceries');
});
