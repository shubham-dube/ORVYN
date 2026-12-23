import { type Page, test } from '@playwright/test';
import { API, OWNER, showMoney, signInWithEmail } from './helpers';
import { bankStatementPdf } from './pdf';
import { seedMoney } from './seed-money';

/**
 * Pictures of every Money page at desktop width, to hold next to the Money v3 design (spec 0034). Not a check: it
 * runs only with SCREENS=<folder> and writes the pictures there.
 */
const out = process.env.SCREENS;
test.skip(!out, 'pictures only on request (SCREENS=<folder>)');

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

test('Money pages, as they are', async ({ browser, page }) => {
  test.setTimeout(240_000);
  await signInWithEmail(page, OWNER);
  const email = `screens-${Date.now()}@example.test`;
  const inv = await page.request.post(`${API}/admin/invites`, {
    headers: { authorization: `Bearer ${await token(page)}` },
    data: { email, entitlements: ['money', 'vault'] },
  });
  const path = new URL(((await inv.json()) as { link: string }).link).pathname;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const me = await ctx.newPage();
  await me.goto(path);
  await signInWithEmail(me, email, path);
  const ids = await seedMoney(me, await token(me));
  // shared links: one open with someone waiting, two ended (the sealed parts are left out: these only fill the list)
  let publicLink = '';
  {
    const auth = { authorization: `Bearer ${await token(me)}` };
    const link = async (label: string, cardIds: string[]) => {
      const id = crypto.randomUUID();
      const check = 'c'.repeat(43);
      const r = await me.request.post(`${API}/vault/links`, {
        headers: auth,
        data: {
          id,
          salt: 's'.repeat(22),
          kdf: { ops: 2, memKiB: 19_456 },
          check,
          ends: '1h',
          viewMinutes: 2,
          cardIds,
          label,
          parts: [],
        },
      });
      if (!r.ok()) throw new Error(`link: ${await r.text()}`);
      return { id, check };
    };
    const rohan = await link('Rohan', [ids.coral, ids.regalia, ids.sbiCard]);
    publicLink = `/l/${rohan.id}`;
    const opened = await me.request.post(`${API}/l/${rohan.id}/open`, { data: { check: rohan.check } });
    const { session } = (await opened.json()) as { session: string };
    await me.request.post(`${API}/l/${rohan.id}/ask`, { data: { session, cards: [ids.sbiCard] } });
    for (const [who, cards] of [
      ['Meera', [ids.coral]],
      ['Travel agent', [ids.regalia]],
    ] as const) {
      const l = await link(who, [...cards]);
      await me.request.post(`${API}/vault/links/${l.id}/end`, { headers: auth });
    }
  }

  const shot = async (name: string) => {
    await me.waitForTimeout(1500);
    await me.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  };
  me.on('pageerror', (e) => console.warn('pageerror', e.message));
  await me.goto('/money');
  await showMoney(me, 'Now');
  await me.waitForTimeout(3000);
  await shot('web-now');
  for (const view of ['Spending', 'Accounts', 'Cards', 'History'] as const) {
    await showMoney(me, view);
    await shot(`web-${view.toLowerCase()}`);
  }
  // the pages under Money: ?only=card,cash… picks some
  const only = (process.env.SCREENS_ONLY ?? '').split(',').filter(Boolean);
  const want = (n: string) => !only.length || only.includes(n);
  if (want('card')) {
    await showMoney(me, 'Cards');
    await me.getByRole('link', { name: /ICICI Coral, used/ }).click();
    await me.waitForURL(/\/money\/cards\//);
    await shot('web-card');
  }
  for (const [name, url] of [
    ['cash', '/money/cash'],
    ['cost', '/money/cost'],
    ['stable', '/money/stable'],
    ['check', '/money/check'],
    ['import', '/money/import'],
    ['same-bank', '/money/same-bank'],
    ['share', '/money/cards/share'],
    ['links', '/money/cards/links'],
    ['settings', '/money/settings'],
  ] as const) {
    if (!want(name)) continue;
    await me.goto(url);
    await shot(`web-${name}`);
  }
  if (want('public')) {
    // what the person with the link sees first: the password (board RPass), on a phone
    const them = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await them.newPage();
    await p.goto(publicLink);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: `${out}/web-public-pass.png`, fullPage: true });
    await them.close();
  }
  if (want('import-read')) {
    // a statement dropped in: the file card, then the review
    await me.goto('/money/import');
    await me.getByLabel('Statement files').setInputFiles({
      name: 'Acct_Statement_XX4417.pdf',
      mimeType: 'application/pdf',
      buffer: bankStatementPdf(
        'HDFC Bank',
        '4417',
        [
          ['01/12/2026', 'NEFT CR-ACME SALARY', '', '40,000.00', '58,000.00'],
          ['03/12/2026', 'UPI-ZEPHYR MART-432199990001', '1,250.00', '', '56,750.00'],
          ['05/12/2026', 'UPI-BLUE TOKAI COFFEE-4321', '420.00', '', '56,330.00'],
          ['06/12/2026', 'ATM CASH WDL CHURCH ST', '3,000.00', '', '53,330.00'],
        ],
        '18,000.00',
        '53,330.00',
      ),
    });
    await me.getByRole('button', { name: 'Look and bring in' }).waitFor({ timeout: 20_000 });
    await shot('web-import-read');
    await me.getByRole('button', { name: 'Look and bring in' }).click();
    await me.waitForURL(/review=/);
    await shot('web-import-review');
  }
  await me.goto('/money');
  await me.emulateMedia({ colorScheme: 'dark' });
  await me.evaluate(() => document.documentElement.setAttribute('data-mode', 'dark'));
  await showMoney(me, 'Now');
  await shot('web-now-dark');
});
