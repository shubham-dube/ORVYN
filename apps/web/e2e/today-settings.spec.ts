import { expect, test } from '@playwright/test';
import { OWNER, signInWithEmail, openTask, showList } from './helpers';

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('working hours and reminders are mine: set once, change from a date, used on every device', async ({
  page,
  browser,
}) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/settings');
  const today = page.locator('section', { has: page.getByRole('heading', { name: 'Today', exact: true }) });
  await expect(today.getByText('Not set up yet.')).toBeVisible();

  // hours change from a future date: a new pattern copied from the current one
  const future = new Date();
  future.setDate(future.getDate() + 14);
  await today.getByLabel('Hours change from').fill(iso(future));
  await today.getByRole('button', { name: 'Add a new pattern' }).click();
  const newer = today.getByRole('group', { name: /Working pattern From/ });
  await expect(newer).toBeVisible();
  // in the new pattern, Saturday becomes a working day
  await newer.getByRole('button', { name: /Add .* Sat range/ }).click();

  // a day off next week
  const off = new Date();
  off.setDate(off.getDate() + 7);
  await today.getByLabel('Date', { exact: true }).fill(iso(off));
  await today.getByRole('button', { name: 'Day off' }).click();

  // reminders: 1 day before as well, and one summary at 08:30
  await today
    .getByRole('combobox', { name: /Add a reminder \(For things with a time\)/ })
    .selectOption('1440');
  await today.getByLabel('At', { exact: true }).fill('08:30');
  await today.getByRole('button', { name: 'Use these settings' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(today.getByText('Not set up yet.')).toHaveCount(0);

  // another device sees exactly the same
  const other = await (await browser.newContext()).newPage();
  await signInWithEmail(other, OWNER);
  await other.goto('/settings');
  const t2 = other.locator('section', { has: other.getByRole('heading', { name: 'Today', exact: true }) });
  await expect(t2.getByRole('group', { name: /Working pattern From/ })).toBeVisible({ timeout: 10_000 });
  await expect(t2.getByText('1 day before')).toBeVisible();
  await expect(t2.getByText('10 min before')).toBeVisible();
  await expect(t2.getByLabel('At', { exact: true })).toHaveValue('08:30');

  // bad input is explained, not saved
  await t2.getByRole('button', { name: /Remove 1 day before/ }).click();
  await t2.getByLabel('Don’t plan after').fill('');
  await expect(t2.getByRole('alert').filter({ hasText: 'HH:MM' })).toBeVisible();
  await expect(t2.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('a new browser never says “not set up” before my settings have arrived', async ({ page }) => {
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  await page.route(/\/sync\/pull/, async (route) => {
    await held;
    await route.continue();
  });
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await expect(page.getByRole('button', { name: 'Plan my day' })).toBeDisabled();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.getByText('Not set up yet.')).toHaveCount(0);
  open();
  await expect(page.getByRole('group', { name: /Working pattern From/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Not set up yet.')).toHaveCount(0);
  await page.goto('/today');
  await expect(page.getByRole('button', { name: 'Plan my day' })).toBeEnabled();
});

test('a task can have its own reminders, or none', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await showList(page);
  await page.getByLabel('New task', { exact: true }).fill('Team call today');
  await page.keyboard.press('Enter');
  await openTask(page, 'Team call');
  await page.getByRole('button', { name: 'Time', exact: true }).click();
  await page.locator('input[aria-label="Time"]').fill('18:00');
  await page.getByRole('dialog', { name: 'Task' }).getByRole('button', { name: 'Reminders' }).click();
  await expect(page.getByText(/1 day before, 10 min before/)).toBeVisible(); // my defaults from the previous test
  await page.getByRole('radio', { name: 'Just for this task' }).click();
  await page.getByRole('button', { name: 'Remove 1 day before' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await openTask(page, 'Team call');
  await expect(page.getByRole('radio', { name: 'Just for this task' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('button', { name: 'Remove 10 min before' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove 1 day before' })).toHaveCount(0);
});

test('with working hours set, the river shows free time and plans the day with reasons', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/today');
  await showList(page);
  await page.getByLabel('New task', { exact: true }).fill('Prepare slides today 45 min');
  await page.keyboard.press('Enter');
  await page.getByRole('radio', { name: 'Calendar' }).click();
  const cal = page.getByRole('region', { name: 'Calendar' });
  await expect(page.getByText('Set your working hours in Today settings')).toHaveCount(0);
  await page.getByRole('button', { name: 'Plan my day' }).click();
  const plan = page.getByRole('dialog', { name: 'Your plan' });
  await expect(plan.getByText('Prepare slides')).toBeVisible();
  // depending on the day and the hour this runs, it is placed with a reason or explained
  await expect(
    plan.getByText(/due today · 45 min|no working hours on this day|longest free stretch/).first(),
  ).toBeVisible();
  if (await plan.getByRole('list', { name: 'Placed' }).getByText('Prepare slides').count()) {
    await plan.getByRole('button', { name: 'Accept plan' }).click();
    await expect(cal.getByRole('button', { name: /^Prepare slides, .*task$/ })).toBeVisible();
  } else {
    await plan.getByRole('button', { name: 'Not now' }).click();
  }
});

test('calendars: the connect button explains when Google isn’t set up on this server', async ({ page }) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/settings');
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Calendars' }) });
  await expect(
    section.getByText('Connect as many Google accounts as you use.', { exact: false }),
  ).toBeVisible();
  await section.getByRole('button', { name: 'Connect a Google account' }).click();
  await expect(page.getByText('Google Calendar isn’t set up on this server yet')).toBeVisible();
  // coming back from Google says how it went
  await page.goto('/settings?calendar=cancelled');
  await expect(page.getByText('Nothing was connected')).toBeVisible();
  await expect(page).toHaveURL(/\/settings#calendars$/);
});

test('reminders can come any way: my defaults, a task of its own, and "try it now" shows up in the bell', async ({
  page,
}) => {
  await signInWithEmail(page, OWNER);
  await page.goto('/settings');
  const today = page.locator('section', { has: page.getByRole('heading', { name: 'Today', exact: true }) });
  await page.waitForLoadState('networkidle'); // my saved settings are in before the first tick
  // defaults: an alarm and an email as well
  const ways = today.getByRole('group', { name: 'Remind me by' });
  await ways.getByRole('checkbox', { name: 'Alarm' }).click();
  await ways.getByRole('checkbox', { name: 'Email' }).click();
  await expect(ways.getByText(/Rings like an alarm/)).toBeVisible();
  await today.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  // a task of its own: hard notification only
  await page.goto('/today');
  await showList(page);
  await page.getByLabel('New task', { exact: true }).fill('Pick up the parcel today');
  await page.keyboard.press('Enter');
  await openTask(page, 'Pick up the parcel');
  await page.getByRole('button', { name: 'Time', exact: true }).click();
  await page.locator('input[aria-label="Time"]').fill('17:00');
  await page.getByRole('dialog', { name: 'Task' }).getByRole('button', { name: 'Reminders' }).click();
  await expect(page.getByText(/· Notification, Alarm and Email/)).toBeVisible();
  await page.getByRole('radio', { name: 'Just for this task' }).click();
  const own = page.getByRole('group', { name: 'By' });
  await own.getByRole('checkbox', { name: 'Hard notification' }).click();
  await own.getByRole('checkbox', { name: 'Alarm' }).click();
  await own.getByRole('checkbox', { name: 'Email' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await openTask(page, 'Pick up the parcel');
  await expect(
    page.getByRole('group', { name: 'By' }).getByRole('checkbox', { name: 'Hard notification' }),
  ).toHaveAttribute('aria-checked', 'true');
  await expect(
    page.getByRole('group', { name: 'By' }).getByRole('checkbox', { name: 'Alarm' }),
  ).toHaveAttribute('aria-checked', 'false');

  // try it: a sample reaches the bell
  await page.getByRole('group', { name: 'By' }).getByRole('button', { name: 'Try it now' }).click();
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /^Notifications/ })
    .first()
    .click();
  await expect(page.getByLabel('Notifications').getByText('Sample reminder')).toBeVisible({
    timeout: 10_000,
  });
});
