import { expect, type Page, test } from '@playwright/test';
import { API, OWNER, openTask, signInWithEmail, showList } from './helpers';

const day = (n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Written through the sync API, as any device would. */
async function push(page: Page, rows: { entity?: string; fields: Record<string, unknown> }[]) {
  const token = await page.evaluate(async (api) => {
    const r = await fetch(`${api}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return ((await r.json()) as { accessToken: string }).accessToken;
  }, API);
  const r = await page.request.post(`${API}/sync/push`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      mutations: rows.map(({ entity, fields }) => ({
        mutationId: crypto.randomUUID(),
        entity: entity ?? 'today.task',
        entityId: crypto.randomUUID(),
        op: 'upsert',
        fields,
        hlc: `${String(Date.now()).padStart(15, '0')}:00000:e2e`,
      })),
    },
  });
  expect((await r.json()).applied).toHaveLength(rows.length);
  await page.reload();
}

test('move or skip, settle what is overdue, and read it back in Review', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await showList(page);
  await push(page, [
    { fields: { title: 'Renew the insurance', dueDate: day(-2) } },
    { fields: { title: 'Reply to the bank', dueDate: day(-1) } },
    { fields: { title: 'Sort the drawer', dueDate: day() } },
    { fields: { title: 'Water the plants', dueDate: day() } },
  ]);
  const today = page.getByRole('list', { name: 'Today', exact: true });
  const closed = page.getByRole('list', { name: 'Closed today' });
  await expect(today.getByText('Sort the drawer')).toBeVisible();

  // skip with a reason; it closes, says how it ended, and Undo brings it back
  await today.getByRole('button', { name: 'Move or skip Sort the drawer' }).click();
  await page
    .getByRole('dialog', { name: /Move or skip/ })
    .getByRole('button', { name: 'Not needed' })
    .click();
  await expect(closed.getByRole('listitem').filter({ hasText: 'Sort the drawer' })).toContainText(
    'Skipped, not needed',
  );
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(today.getByText('Sort the drawer')).toBeVisible();
  await today.getByRole('button', { name: 'Move or skip Sort the drawer' }).click();
  await page
    .getByRole('dialog', { name: /Move or skip/ })
    .getByRole('button', { name: 'Not needed' })
    .click();

  // move by the keyboard: S on a row, then Tomorrow
  await today.getByRole('button', { name: /^Water the plants/ }).focus();
  await page.keyboard.press('s');
  await page
    .getByRole('dialog', { name: /Move or skip/ })
    .getByRole('button', { name: /^Tomorrow/ })
    .click();
  await expect(page.getByRole('list', { name: 'Upcoming' }).getByText('Water the plants')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Upcoming' }).getByText('Moved once')).toBeVisible({
    timeout: 10_000,
  });

  // overdue is an ordinary card with a border: no fill of its own
  const overdue = page.getByRole('region', { name: 'Overdue section' });
  const paint = (r: typeof overdue) => r.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await paint(overdue)).toBe(
    await paint(page.getByRole('region', { name: 'Today section', exact: true })),
  );

  // one at a time
  await page.getByRole('button', { name: /^Settle them/ }).click();
  const deck = page.getByRole('dialog', { name: 'Settle overdue tasks' });
  while (await deck.getByRole('button', { name: 'I did it' }).count()) {
    const n = await deck.getByText(/to settle$/).textContent();
    await deck.getByRole('button', { name: 'I did it' }).click();
    await expect(deck.getByText(n!, { exact: true })).toHaveCount(0);
  }
  await expect(deck.getByText('Nothing hanging over you')).toBeVisible();
  await deck.getByRole('button', { name: 'Back to today' }).click();
  await expect(overdue).toHaveCount(0);
  await expect(closed.getByRole('listitem').filter({ hasText: 'Reply to the bank' })).toContainText('Late');

  // Review: how they ended, and why
  await page.waitForLoadState('networkidle');
  await page.getByRole('radio', { name: 'Review' }).click();
  const review = page.getByTestId('review');
  await expect(review.getByText('Every task you closed')).toBeVisible();
  await review.getByRole('button', { name: /^Skipped \d+%/ }).click();
  await expect(review.getByText(/^1 in every \d+ tasks?$/)).toBeVisible();
  await expect(review.getByRole('region', { name: 'Why you skip' }).getByText('Not needed')).toBeVisible();
  await expect(
    review.getByRole('region', { name: 'Keeps getting moved' }).getByText('Water the plants'),
  ).toBeVisible();
});

test('a meeting shows its link, and Join opens it', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await showList(page);
  const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  await push(page, [
    {
      entity: 'today.event',
      fields: {
        title: 'Design sync',
        start: at(1),
        end: at(2),
        location: 'https://meet.google.com/abc-defg-hij',
      },
    },
  ]);
  const row = page
    .getByRole('list', { name: 'Today' })
    .getByRole('listitem')
    .filter({ hasText: 'Design sync' });
  await expect(row.getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  );
  await expect(row.getByText('meet.google.com/abc-defg-hij')).toBeVisible();
  // a task running right now comes first in the middle of the arc, so pick the meeting
  const day = page.getByRole('region', { name: 'Your day' });
  await day.getByRole('button', { name: /^Design sync,/ }).press('Enter');
  await expect(day.getByRole('link', { name: 'Join meeting' })).toBeVisible();
});

test('nothing runs off the side: every view, wide and narrow, and the task panel', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  for (const width of [390, 820, 1280, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    for (const view of ['Board', 'Calendar', 'Review', 'List']) {
      await page.getByRole('radio', { name: view, exact: true }).click();
      expect(await fits(), `${view} at ${width}`).toBe(true);
    }
  }
  // the repeat options of an open task stay inside the panel
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel('New task', { exact: true }).fill('Water the garden every day');
  await page.keyboard.press('Enter');
  const sheet = await openTask(page, 'Water the garden');
  await expect(sheet.getByRole('radio', { name: 'Weekly' })).toBeVisible();
  const over = await sheet.evaluate(
    (el) =>
      [...el.querySelectorAll('*')].filter(
        (x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right + 1,
      ).length,
  );
  expect(over).toBe(0);
});
