import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, ME, sleep } from './browser.mjs';
import { site } from './site.mjs';

let b, s;
before(async () => {
  s = await site();
  b = await launch();
  await b.api('me', { me: ME });
});
after(async () => {
  await b?.close();
  s?.close();
});
const run = async (path, states = ['ready', 'needs_me', 'skipped']) => {
  await b.api('add', { urls: [s.url + path] });
  return b.until(s.url + path, states);
};
const got = (j) => Object.fromEntries(j.filled.map((f) => [f.label, f.value]));

test('one page: filled, in a background tab, and left for me', async () => {
  const j = await run('/plain');
  assert.equal(j.state, 'ready', j.log.join('\n'));
  assert.deepEqual(got(j), { 'First name': 'Asha', 'Last name': 'Rao' });
  assert.ok(
    j.filled.every((f) => f.hidden),
    'the tab really was in the background',
  );
  assert.equal(s.submitted, 0);
});
test('traps: nothing is ever sent', async () => {
  assert.equal((await run('/icon')).state, 'needs_me');
  assert.equal((await run('/lying')).state, 'ready');
  const t = await run('/typeless');
  assert.equal(t.state, 'ready', t.log.join('\n'));
  assert.equal(got(t).Country, 'India');
  assert.equal(s.submitted, 0);
});
test('a legal agreement is asked, never ticked', async () => {
  const j = await run('/arbitration');
  assert.equal(j.state, 'needs_me');
  assert.match(j.asks[0].why, /legal agreement/);
});
