import { expect, type Page, test } from '@playwright/test';
import { API, OWNER, signInWithEmail } from './helpers';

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

/**
 * Money v3 step 5 (spec 0034 §4, ADR-0025): card details kept in the Vault, shared as text, and by a secure link that
 * opens with a password and shows only what the owner allows, for minutes. Invented person and card.
 */
test('Money v3: card details in the Vault, shared by a secure link the owner approves', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await signInWithEmail(page, OWNER);
  const inv = await page.request.post(`${API}/admin/invites`, {
    headers: { authorization: `Bearer ${await token(page)}` },
    data: { email: 'kiran@example.test', entitlements: ['money', 'vault'] },
  });
  const path = new URL(((await inv.json()) as { link: string }).link).pathname;
  const kiran = await (await browser.newContext()).newPage();
  await kiran.goto(path);
  await signInWithEmail(kiran, 'kiran@example.test', path);

  // a Vault first
  await kiran.goto('/vault');
  await kiran.getByLabel('Passphrase', { exact: true }).fill('kiran vault passphrase');
  await kiran.getByLabel('Again').fill('kiran vault passphrase');
  await kiran.getByRole('button', { name: 'Create my Vault' }).click();
  await kiran.getByLabel('I have saved my recovery key').check();
  await kiran.getByRole('button', { name: 'Open my Vault' }).click();

  // a card in Money
  const card = crypto.randomUUID();
  const r = await kiran.request.post(`${API}/sync/push`, {
    headers: { authorization: `Bearer ${await token(kiran)}` },
    data: {
      mutations: [
        {
          mutationId: crypto.randomUUID(),
          entity: 'money.account',
          entityId: card,
          op: 'upsert',
          fields: { name: 'Yarra card', kind: 'card', last4: '1111', network: 'visa' },
          hlc: `${String(Date.now()).padStart(15, '0')}:00000:e2e`,
        },
      ],
    },
  });
  expect((await r.json()).applied).toHaveLength(1);
  // details, on the card's own page: the Vault password each time, kept encrypted
  await kiran.goto(`/money/cards/${card}`);
  const details = kiran.getByRole('region', { name: 'Card details' });
  await details.getByLabel('Vault password').fill('not it');
  await details.getByRole('button', { name: 'Unlock' }).click();
  await expect(details.getByText('That isn’t your Vault password.')).toBeVisible();
  await details.getByLabel('Vault password').fill('kiran vault passphrase');
  await details.getByRole('button', { name: 'Unlock' }).click();
  await details.getByLabel('Name on card').fill('KIRAN RAO');
  await details.getByLabel('Card number').fill('4111111111111111');
  await details.getByLabel('Valid till (MM/YY)').fill('08/29');
  await details.getByLabel('CVV').fill('123');
  await details.getByLabel('PIN').fill('4321');
  await details.getByRole('button', { name: 'Keep in Vault' }).click();
  await expect(kiran.getByText('Kept in your Vault', { exact: true })).toBeVisible();
  await expect(details.getByText(/hides in \d+ s/)).toBeVisible();
  await details.getByRole('button', { name: 'Lock' }).click();
  await expect(details.getByText('Locked')).toBeVisible();
  await expect(details.getByText('4111111111111111')).toHaveCount(0);

  // share: the card is picked from its page; no CVV at first, and a warning when it's on
  await kiran.goto(`/money/cards/share?card=${card}`);
  await expect(kiran.getByRole('checkbox', { name: 'Yarra card' })).toBeChecked();
  await kiran.getByRole('switch', { name: 'CVV' }).click();
  const warning = kiran.getByRole('alert').filter({ hasText: 'anyone who sees this can pay online' });
  await expect(warning).toBeVisible();
  await kiran.getByRole('switch', { name: 'CVV' }).click();
  await expect(warning).toHaveCount(0);

  // the secure link: the Vault password first
  await kiran.getByRole('button', { name: 'Make a secure link' }).click();
  const gate = kiran.getByRole('dialog', { name: 'Your Vault password' });
  await gate.getByLabel('Vault password').fill('kiran vault passphrase');
  await gate.getByRole('button', { name: /Unlock|Open/ }).click();
  const make = kiran.getByRole('dialog', { name: 'A secure link' });
  await make.getByLabel('Who it’s for').fill('Them');
  await make.getByLabel('Password').fill('amber-otter-quill-tango');
  await make.getByRole('button', { name: 'Make the link' }).click();
  const url = await make.getByLabel('Link').inputValue();
  expect(url).toMatch(/\/l\/[0-9a-f-]{36}#[A-Za-z0-9_-]{43}$/);
  await kiran.keyboard.press('Escape');

  // their page: no account; the password opens the card's name only
  const them = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await them.goto(url.replace(/^https?:\/\/[^/]+/, ''));
  await expect(them.getByRole('heading', { name: /shared card details with you$/ })).toBeVisible();
  await expect(them.getByText('5 tries. After that the link closes')).toBeVisible();
  const pic = async (name: string) =>
    process.env.SCREENS
      ? them.screenshot({ path: `${process.env.SCREENS}/${name}.png`, fullPage: true })
      : undefined;
  await pic('web-public-pass');
  await them.getByLabel('Password').fill('amber-otter-quill-tangO');
  await them.getByRole('button', { name: 'Open' }).click();
  await expect(them.getByText('Wrong password. 4 tries left.')).toBeVisible();
  await them.getByLabel('Password').fill('amber-otter-quill-tango');
  await them.getByRole('button', { name: 'Open' }).click();
  const list = them.getByRole('list', { name: 'Cards' });
  await expect(list.getByText('Yarra card', { exact: true })).toBeVisible();
  await expect(list.getByText('··1111')).toBeVisible();
  await pic('web-public-cards');
  await expect(them.getByText('4111')).toHaveCount(0);
  await them.getByRole('button', { name: 'Ask to see' }).click();
  await expect(them.getByRole('heading', { name: /^Waiting for / })).toBeVisible();
  await expect(them.getByText(/You asked for Yarra card\./)).toBeVisible();
  await pic('web-public-ask');

  // the owner answers on Shared links: the Vault password, then allows
  await kiran.goto('/money/cards/links');
  await expect(kiran.getByText('Them is waiting for you')).toBeVisible({ timeout: 15_000 });
  await kiran.getByRole('button', { name: 'Answer here' }).click();
  const answer = kiran.getByRole('dialog', { name: 'Someone asks to see card details' });
  await answer.getByLabel('Vault password').fill('kiran vault passphrase');
  await answer.getByRole('button', { name: 'Unlock' }).click();
  await answer.getByRole('switch', { name: 'Yarra card: Name on card' }).click();
  await answer.getByRole('button', { name: /^Allow/ }).click();

  // shown to them, only what was allowed
  const shown = them.getByRole('region', { name: 'Shown now' });
  await expect(shown.getByRole('definition').filter({ hasText: '4111 1111 1111 1111' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(shown.getByRole('definition').filter({ hasText: '08/29' })).toBeVisible();
  await expect(shown.getByText('KIRAN RAO')).toHaveCount(0);
  await expect(shown.getByText(/didn’t share this|Not asked for this time/).first()).toBeVisible();
  await expect(shown.getByRole('button', { name: 'Copy number of Yarra card' })).toBeVisible();
  await pic('web-public-shown');

  // End now: their page is told
  await kiran.getByRole('button', { name: 'End now' }).click();
  await expect(kiran.getByText(/^Link ended/)).toBeVisible();
  await expect(them.getByRole('heading', { name: 'This link has ended' })).toBeVisible({ timeout: 10_000 });
});
