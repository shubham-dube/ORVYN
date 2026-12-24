// A tab hidden for more than five minutes, when Chrome slows its timers to one a minute. Takes six and a half minutes.
import { launch, ME, sleep } from './browser.mjs';
import { site } from './site.mjs';
const s = await site();
const b = await launch();
const url = `${s.url}/workday?at=2`;
await b.api('me', { me: ME });
await b.api('add', { urls: [url] });
let j = await b.until(url, ['needs_me']);
await sleep(330_000);
await b.api('continue', { id: j.id, answers: { [j.asks[0].label]: 'No' } });
await sleep(1500);
j = await b
  .until(url, ['ready', 'needs_me'], 60_000)
  .catch((e) => ({ state: 'timeout', why: e.message, log: [], asks: [] }));
console.log(j.state, j.why, JSON.stringify(j.asks), `\n${j.log.join('\n')}`, '\nsubmitted:', s.submitted);
await b.close();
s.close();
