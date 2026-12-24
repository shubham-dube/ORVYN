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

test('a form inside a frame, and a closed job', async () => {
  assert.equal((await run('/embed')).state, 'ready');
  assert.equal((await run('/closed')).state, 'skipped');
});
test('a field that ignores scripts gets real typing, in the background too', async () => {
  const j = await run('/strict');
  assert.equal(j.state, 'ready', j.log.join('\n'));
  assert.equal(j.filled.find((f) => f.label === 'City').how, 'real input');
});
