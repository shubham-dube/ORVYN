// What the hand sees on a page: node test/peek.mjs <url> [js to run in the page]
import { launch, sleep } from './browser.mjs';
const b = await launch();
await b.eval(`chrome.tabs.create({ url: ${JSON.stringify(process.argv[2])}, active: false })`);
await sleep(7000);
const r =
  await b.eval(`(async () => { const [t] = (await chrome.tabs.query({})).filter(t => t.url.startsWith('http'));
 await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['hand.js'] });
 return (await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => globalThis.__orvynHand.read() }))[0].result })()`);
console.log(r.kind, r.step, r.url, JSON.stringify(r.buttons), r.errors);
for (const f of r.fields)
  console.log(
    JSON.stringify([f.label.slice(0, 80), f.type, f.widget, f.required, f.value, f.options.length]),
  );
if (process.argv[3]) {
  const p = await b.page(new URL(process.argv[2]).hostname);
  console.log(await p.eval(process.argv[3]));
}
await b.close();
