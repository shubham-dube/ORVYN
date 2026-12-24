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

test('Workday: disclosures, then the Next that has become Submit; I press it', async () => {
  let j = await run('/workday?at=2');
  assert.match(j.asks[0]?.label ?? '', /sponsorship/, j.log.join('\n')); // its list stays open under the next question
  await b.api('continue', { id: j.id, answers: { [j.asks[0].label]: 'No' } });
  await sleep(1500);
  j = await b.until(s.url + '/workday?at=2', ['ready', 'needs_me']);
  assert.equal(j.state, 'ready', JSON.stringify(j.asks) + j.log.join('\n'));
  assert.equal(got(j).Gender, 'I do not wish to answer');
  assert.equal(s.submitted, 0);
  const p = await b.page('/workday');
  await p.eval(`document.getElementById('next').click()`);
  p.close();
  await sleep(500);
  await b.api('tick');
  await b.until(s.url + '/workday?at=2', ['submitted'], 40_000);
  assert.equal(s.submitted, 1);
});
