import { expect, test } from '@playwright/test';
import { OWNER, showMoney, signInWithEmail } from './helpers';

/** Money with people (spec 0035 §3): add a person, Sent in one tap, and their balance shows on Now. */
test('Money with people: add a person, Sent ₹2,500, and they hold it', async ({ page: me }) => {
  await signInWithEmail(me, OWNER);
  const name = `Zara ${Array.from({ length: 5 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('')}`;
  await me.getByRole('link', { name: 'Money' }).first().click();
  await showMoney(me, 'Now');

  await me.getByRole('button', { name: 'Add a person' }).click();
  const add = me.getByRole('dialog', { name: 'Add a person' });
  await add.getByLabel('Name').fill(name);
  await add.getByRole('button', { name: 'Add', exact: true }).click();

  const sheet = me.getByRole('dialog', { name });
  await sheet.getByLabel('Amount').fill('2500');
  await sheet.getByRole('button', { name: 'Sent' }).click();
  await expect(me.getByText('Sent ₹2,500')).toBeVisible();
  await expect(me.getByText(`${name} holds it now.`)).toBeVisible();
  await expect(sheet.getByText('Holds of mine')).toBeVisible();
  await me.keyboard.press('Escape');
  await expect(me.getByRole('button', { name: `${name}, holds mine ₹2,500` })).toBeVisible();
});
