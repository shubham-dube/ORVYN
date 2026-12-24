const $ = (id) => document.getElementById(id);
const ask = async (o) => {
  const r = await chrome.runtime.sendMessage(o);
  if (r?.error) alert(r.error);
  return r?.ok;
};
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const NAMES = {
  queued: 'Waiting its turn',
  working: '✍ Filling',
  needs_me: '❓ Needs you',
  ready: '✅ Ready for your Submit',
  submitted: '🎉 Submitted',
  skipped: 'Skipped',
};

$('details').onchange = async (e) => {
  try {
    await ask({ do: 'me', me: { facts: JSON.parse(await e.target.files[0].text()) } });
  } catch {
    alert('That file is not valid JSON.');
  }
  draw(true);
};
$('resume').onchange = (e) => {
  const f = e.target.files[0];
  const r = new FileReader();
  r.onload = async () => {
    await ask({ do: 'me', me: { resume: { name: f.name, type: f.type, b64: r.result.split(',')[1] } } });
    draw(true);
  };
  r.readAsDataURL(f);
};
$('start').onclick = async () => {
  const urls = [...new Set($('links').value.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])];
  if (!urls.length) return alert('No links found in that text.');
  await ask({ do: 'add', urls });
  $('links').value = '';
  draw(true);
};

let last = '';
async function draw(force) {
  const s = await ask({ do: 'state' });
  const now = JSON.stringify(s?.jobs);
  if (!s || (!force && (now === last || $('jobs').contains(document.activeElement)))) return; // never redraw under my typing
  last = now;
  $('me').textContent =
    `${Object.keys(s.me.facts ?? {}).length} details · ${s.me.resume?.name ?? 'no resume yet'} · ${Object.keys(s.me.answers ?? {}).length} remembered answers`;
  $('jobs').replaceChildren(
    ...s.jobs.map((j) => {
      const inputs = (j.asks ?? []).map((q) => {
        const input = q.options?.length
          ? el(
              'select',
              {},
              el('option', { value: '', textContent: '…' }),
              ...q.options.map((o) => el('option', { textContent: o })),
            )
          : el('input');
        return {
          q,
          input,
          row: el('label', {}, q.label || '(no label)', el('br'), el('small', { textContent: q.why }), input),
        };
      });
      const btn = (textContent, onclick, className = '') => el('button', { textContent, onclick, className });
      return el(
        'div',
        { className: 'job' },
        el(
          'div',
          { className: 'row' },
          el('span', { className: 'state', textContent: NAMES[j.state] ?? j.state }),
          el('span', { textContent: j.why }),
        ),
        el('div', { className: 'url', textContent: j.url }),
        ...inputs.filter((i) => i.q.type !== 'file' && i.q.type !== 'checkbox').map((i) => i.row),
        ...inputs
          .filter((i) => i.q.type === 'file' || i.q.type === 'checkbox')
          .map((i) =>
            el('p', {}, `In the tab: ${i.q.label}`, el('br'), el('small', { textContent: i.q.why })),
          ),
        el(
          'p',
          { className: 'row' },
          btn('Show the tab', () => ask({ do: 'show', id: j.id })),
          ...(j.state === 'needs_me'
            ? [
                btn(
                  'Continue',
                  async () => {
                    await ask({
                      do: 'continue',
                      id: j.id,
                      answers: Object.fromEntries(inputs.map((i) => [i.q.label, i.input.value])),
                    });
                    draw(true);
                  },
                  'main',
                ),
              ]
            : []),
          btn('Remove', async () => {
            await ask({ do: 'remove', id: j.id });
            draw(true);
          }),
        ),
        el(
          'details',
          {},
          el('summary', { textContent: `${j.filled?.length ?? 0} answers filled, and the log` }),
          el('pre', { textContent: (j.log ?? []).join('\n') }),
        ),
      );
    }),
  );
}
setInterval(() => {
  void ask({ do: 'tick' });
  void draw();
}, 3000);
void draw(true);
