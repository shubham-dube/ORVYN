import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { API, OWNER, signInWithEmail } from './helpers';

/**
 * Every IPO screen of the redesign (spec 0035 §12) with the design's own invented people and figures, so the page can
 * be laid beside its canvas image. Checks that each one draws, whole, at the design's width and on a phone's.
 * SHOTS=<folder> also saves the pictures.
 */
const f = JSON.parse(readFileSync('e2e/ipo-design.json', 'utf8')) as Record<string, unknown>;
const SCREENS = [
  ['Desk', '/ipo', 'Needs you'],
  ['Ipo', '/ipo/nexa', 'My round'],
  ['Allot', '/ipo/meridian/allotment', 'What happens to the money'],
  ['Settle', '/ipo/settle', 'Record money'],
  ['Month', '/ipo/month', 'Each IPO'],
  ['People', '/ipo/people?id=ravi', 'Their IPOs'],
  ['Book', '/ipo/book', 'Where the profit went'],
  ['BookImport', '/ipo/book/import?id=imp', 'Your columns'],
  ['Link', '/p/abc', 'Apply for Nexa Mobility?'],
] as const;

test('the IPO screens draw as designed, wide and narrow, light and dark', async ({ page }) => {
  test.setTimeout(150_000);
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(e.message));
  await signInWithEmail(page, OWNER);
  await page.clock.setFixedTime(new Date('2025-12-24T15:40:00+05:30'));
  await page.route(`${API}/**`, async (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname;
    const body =
      p === '/ipo/desk'
        ? f.desk
        : p === '/ipo/issues/nexa'
          ? f.issue
          : p.endsWith('/round')
            ? { round: f.round }
            : p.endsWith('/allotment')
              ? f.allot
              : p.endsWith('/captcha')
                ? f.captcha
                : p === '/ipo/people'
                  ? f.people
                  : p.startsWith('/ipo/people/')
                    ? f.person
                    : p === '/ipo/settle'
                      ? f.settle
                      : p === '/ipo/month'
                        ? f.month
                        : p === '/ipo/book'
                          ? f.book
                          : p.startsWith('/ipo/book/imports/')
                            ? f.imported
                            : p.startsWith('/pool-links/')
                              ? f.link
                              : null;
    if (p === '/me') {
      const r = await route.fetch();
      return route.fulfill({ response: r, json: { ...((await r.json()) as object), name: 'Aarav Sharma' } });
    }
    if (!body) return route.continue();
    await route.fulfill({
      json: body,
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'access-control-allow-credentials': 'true',
      },
    });
  });
  for (const [w, scheme] of [
    [1504, 'light'],
    [390, 'light'],
    [1504, 'dark'],
  ] as const) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    for (const [name, path, has] of SCREENS) {
      await page.goto(path);
      await expect(page.getByText(has, { exact: true }).first()).toBeVisible();
      await expect(page.locator('.skeleton')).toHaveCount(0);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, `${name} at ${w} runs off the side`).toBeLessThanOrEqual(0);
      if (process.env.SHOTS)
        await page.screenshot({ path: `${process.env.SHOTS}/${name}-${w}-${scheme}.png`, fullPage: true });
    }
  }
  expect(wrong).toEqual([]);
});
