import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { API, OWNER, signInWithEmail } from './helpers';

/**
 * The dashboard (spec 0038) with the design's own invented figures, to be laid beside its canvas image, and with little
 * or nothing to say: whole at every width, nothing off the side, and no holes between the cards. SHOTS=<folder> also
 * saves the pictures.
 */
const f = JSON.parse(readFileSync('e2e/home-design.json', 'utf8')) as Record<
  string,
  { generatedAt: string } & Record<string, unknown>
>;

test('the dashboard draws as designed, wide and narrow, light and dark, full and empty', async ({ page }) => {
  test.setTimeout(180_000);
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await signInWithEmail(page, OWNER);
  let state = 'morning';
  const sent: string[] = [];
  await page.route(`${API}/**`, async (route) => {
    const q = route.request();
    const p = decodeURIComponent(new URL(q.url()).pathname);
    if (p === '/me') {
      const r = await route.fetch();
      return route.fulfill({ response: r, json: { ...((await r.json()) as object), name: 'Sana Sharma' } });
    }
    const act = p.startsWith('/home/items/') || p === '/home/close';
    if (p !== '/home' && !act) return route.continue();
    const headers = {
      'access-control-allow-origin': new URL(page.url()).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type,x-orvyn-tz',
      'access-control-allow-methods': 'GET,POST',
    };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (act) sent.push(`${p.replace('/home/items/', '')} ${q.postData() ?? ''}`);
    await route.fulfill({ json: act ? { ok: true } : f[state], headers });
  });

  for (const [w, scheme] of [
    [1440, 'light'],
    [1440, 'dark'],
    [1024, 'light'],
    [820, 'light'],
    [390, 'light'],
    [390, 'dark'],
  ] as const) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (state of Object.keys(f)) {
      await page.clock.setFixedTime(new Date(f[state]!.generatedAt));
      await page.goto('/');
      await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, `${state} at ${w} runs off the side`).toBeLessThanOrEqual(0);
      // every row of cards ends level: no hole beside a shorter one
      const holes = await page.evaluate(() => {
        const box = (e: Element) => e.getBoundingClientRect();
        const cards = [...document.querySelectorAll('.hd-c')].map(box).filter((r) => r.width > 0);
        const right = Math.max(...cards.map((r) => r.right));
        return cards
          .filter((c) => {
            // the card has a neighbour to its right at the same height, or reaches the edge, down to its last line
            const y = c.bottom - 2;
            return (
              c.right < right - 2 &&
              !cards.some(
                (o) => o.left >= c.right - 1 && o.left < c.right + 24 && o.top <= y && o.bottom >= y - 14,
              )
            );
          })
          .map(
            (c) =>
              `${Math.round(c.left)},${Math.round(c.top)} ${Math.round(c.width)}×${Math.round(c.height)}`,
          );
      });
      expect(holes, `${state} at ${w} has a hole beside`).toEqual([]);
      if (process.env.SHOTS)
        await page.screenshot({
          path: `${process.env.SHOTS}/Home-${state}-${w}-${scheme}.png`,
          fullPage: true,
        });
    }
  }

  // on a phone what to do first keeps its whole title, its button under it
  state = 'morning';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(f.morning!.generatedAt));
  await page.goto('/');
  const first = page.locator('.hd-first .hd-cut').first();
  await expect(first).toBeVisible();
  expect(await first.evaluate((e) => e.scrollWidth <= e.clientWidth && e.clientWidth > 150)).toBe(true);

  // acting in place: the keyboard moves, does and snoozes; the row goes at once
  state = 'morning';
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date(f.morning!.generatedAt));
  await page.goto('/');
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByText('Do first: approve Meera’s mandate')).toBeVisible();
  await needs.getByRole('tab', { name: /Money/ }).click();
  await expect(needs.getByText('Landlord · rent receipt')).toHaveCount(0);
  await needs.getByRole('button', { name: 'Food' }).click();
  await expect.poll(() => sent.at(-1)).toContain('payments/act {"kind":"file_payment","categoryId"');
  await needs.getByRole('tab', { name: /All/ }).click();
  await page.keyboard.press('j');
  await page.keyboard.press('e');
  await expect.poll(() => sent.at(-1)).toMatch(/^mandate:.*"approved"/);
  await page.locator('[data-need^="doc:"]').focus();
  await page.keyboard.press('s');
  await expect.poll(() => sent.at(-1)).toMatch(/^doc:.*\/snooze/);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(() => sent.at(-1)).toMatch(/^doc:.*\/restore/);
  // the ring moves with a tick
  await page.getByRole('checkbox', { name: 'Complete Review checkout copy' }).click();
  await expect(page.getByRole('img', { name: '4 of 6 tasks done' })).toBeVisible();

  state = 'evening';
  await page.clock.setFixedTime(new Date(f.evening!.generatedAt));
  await page.goto('/');
  await page.getByRole('button', { name: 'Passport slot' }).click();
  await page.getByRole('button', { name: 'Close the day' }).click();
  await expect.poll(() => sent.at(-1)).toMatch(/^\/home\/close .*card:.*task:/);
  expect(sent.at(-1)).not.toContain('doc:');
  expect(wrong).toEqual([]);
});
