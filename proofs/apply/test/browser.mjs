/** Chromium with the proof loaded. Attaches to the extension's worker only: attaching to a page would make it "visible". */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXE =
  process.env.CHROMIUM ??
  join(homedir(), 'AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe');
const EXT = resolve(import.meta.dirname, '../ext');

class Target {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.n = 0;
    this.wait = new Map();
    this.ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      this.wait.get(d.id)?.(d);
      this.wait.delete(d.id);
    };
    this.open = new Promise((ok, no) => ((this.ws.onopen = ok), (this.ws.onerror = no)));
  }
  async send(method, params = {}) {
    await this.open;
    const id = ++this.n;
    const r = await new Promise(
      (ok) => (this.wait.set(id, ok), this.ws.send(JSON.stringify({ id, method, params }))),
    );
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  close = () => this.ws.close();
}

export async function launch(profile = mkdtempSync(join(tmpdir(), 'orvyn-apply-'))) {
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const proc = spawn(
    EXE,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      `--load-extension=${EXT}`,
      `--disable-extensions-except=${EXT}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  for (let i = 0; i < 60 && !existsSync(portFile); i++) await sleep(250);
  await sleep(300);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const list = () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  let sw;
  async function worker() {
    for (let i = 0; i < 60; i++) {
      const t = (await list()).find((x) => x.type === 'service_worker' && x.url.endsWith('/conductor.js'));
      if (t) {
        sw?.close();
        sw = new Target(t.webSocketDebuggerUrl);
        for (let k = 0; k < 40; k++) {
          if (await sw.eval('!!globalThis.orvynApply && !!chrome.tabGroups').catch(() => false)) return sw;
          await sleep(250);
        }
      }
      await sleep(500);
    }
    throw new Error('the extension worker did not start');
  }
  await worker();
  const api = (name, arg = {}) => sw.eval(`globalThis.orvynApply.${name}(${JSON.stringify(arg)})`);
  return {
    profile,
    list,
    worker,
    api,
    eval: (e) => sw.eval(e),
    /** Stops the worker as Chrome does when it is idle or short of memory, then opens ORVYN's own page, as I would. */
    async killWorker() {
      const id = (await list()).find((x) => x.type === 'service_worker').url.split('/')[2];
      await sw.eval('globalThis.sameWorker = true');
      sw.close();
      const blank = await this.page('about:blank');
      await blank.send('ServiceWorker.enable');
      await blank.send('ServiceWorker.stopAllWorkers');
      blank.close();
      await sleep(1000);
      await fetch(`http://127.0.0.1:${port}/json/new?chrome-extension://${id}/run.html`, { method: 'PUT' });
      await worker();
      const gone = !(await sw.eval('!!globalThis.sameWorker'));
      return gone;
    },
    /** Looks at a page only at the end, once the background test no longer matters. */
    async page(match) {
      const t = (await list()).find((x) => x.type === 'page' && x.url.includes(match));
      return t && new Target(t.webSocketDebuggerUrl);
    },
    async shot(match, file) {
      const t = await this.page(match);
      if (!t) return;
      const r = await t.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 60,
        captureBeyondViewport: true,
      });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
      t.close();
    },
    async until(url, states, ms = 120_000) {
      const end = Date.now() + ms;
      let j;
      while (Date.now() < end) {
        j = (await api('state')).jobs.find((x) => x.url === url);
        if (j && states.includes(j.state)) return j;
        await sleep(700);
      }
      throw new Error(`${url} is still "${j?.state}" (${j?.why})\n${(j?.log ?? []).join('\n')}`);
    },
    close: async () => {
      sw?.close();
      proc.kill();
      await sleep(500);
    },
  };
}

const PDF = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
export const ME = {
  facts: {
    first_name: 'Asha',
    last_name: 'Rao',
    full_name: 'Asha Rao',
    email: 'asha.rao@example.com',
    phone: '+919800000000',
    phone_national: '9800000000',
    phone_country: 'India',
    phone_type: 'Mobile',
    city: 'Bengaluru',
    state: 'Karnataka',
    country: 'India',
    postal_code: '560001',
    address_line1: '1 Test Road',
    linkedin: 'https://www.linkedin.com/in/example',
    github: 'https://github.com/example',
    website: 'https://example.com',
    school: 'Example Institute',
    degree: 'B.Tech',
    notice_period: '30 days',
  },
  resume: { name: 'asha-rao.pdf', type: 'application/pdf', b64: Buffer.from(PDF).toString('base64') },
};
