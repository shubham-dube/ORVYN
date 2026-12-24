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

test('Workday: Apply, the wall, my questions, then a worker killed in the middle of a page', async () => {
  let j = await run('/workday');
  assert.equal(j.wait, 'login', j.log.join('\n'));
  const p = await b.page('/workday');
  await p.eval(`document.querySelector('main button').click()`); // I create the account; it goes on by itself
  p.close();
  await b.api('tick');
  await sleep(1500);
  j = await b.until(s.url + '/workday', ['ready', 'needs_me']);
  assert.deepEqual(
    j.asks.map((a) => a.label),
    ['How Did You Hear About Us?', 'Have you previously worked here?'],
    j.log.join('\n'),
  );
  assert.deepEqual(j.asks[1].options, ['Yes', 'No']);
  await b.api('continue', {
    id: j.id,
    answers: { 'How Did You Hear About Us?': 'LinkedIn', 'Have you previously worked here?': 'No' },
  });
  await sleep(4000);
  assert.ok(await b.killWorker(), 'the worker really stopped');
  j = await b.until(s.url + '/workday', ['ready', 'needs_me']);
  assert.match(j.asks[0]?.label ?? '', /sponsorship/, j.log.join('\n')); // two pages further
  assert.deepEqual(j.asks[0].options, ['Yes', 'No']);
  assert.equal(got(j).Country, 'India');
  assert.equal(got(j)['Resume/CV'], 'asha-rao.pdf');
  assert.equal(s.submitted, 0);
  assert.equal((await b.api('state')).jobs.length, 1);
});
