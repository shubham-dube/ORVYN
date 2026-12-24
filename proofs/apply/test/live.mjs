// Live postings, fake person, never sent. node test/live.mjs <name> <url> [the answer to every yes/no question]
import { launch, ME } from './browser.mjs';
const [name, url, say] = process.argv.slice(2);
const b = await launch();
try {
  await b.api('me', { me: ME });
  await b.api('add', { urls: [url] });
  let j = await b.until(url, ['ready', 'needs_me', 'skipped', 'submitted'], 60_000);
  if (say && j.asks.length) {
    await b.api('continue', { id: j.id, answers: Object.fromEntries(j.asks.map((a) => [a.label, say])) });
    j = await b.until(url, ['ready', 'needs_me'], 35_000);
  }
  console.log(`${name}: ${j.state} — ${j.why}\n${j.log.join('\n')}`);
  for (const a of j.asks)
    console.log(
      `? ${a.label.slice(0, 110)} [${a.type}, ${a.options.length} options: ${a.options.slice(0, 4).join(' / ')}] ${a.why}`,
    );
  const how = {};
  for (const f of j.filled) how[f.how] = (how[f.how] ?? 0) + 1;
  console.log(
    'how:',
    how,
    'in background:',
    j.filled.every((f) => f.hidden),
  );
  await b.shot(new URL(url).hostname.split('.').slice(-2)[0], `${process.env.TEMP}/live-${name}.jpg`);
} catch (e) {
  console.log(name, String(e.message));
}
await b.close();
