// Quick add (spec 0002 M5, 0026 §5/§7): Enter saves through the tray app (same parser and sync as every device), Esc
// closes. While typing, the row under the field shows what it will be and what was understood (chips, display only:
// the app still reads the words with POST /today/parse when it saves).
(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const input = document.getElementById('text');
  const status = document.getElementById('status');
  const chips = document.getElementById('chips');
  const hint = status.textContent.trim();
  let busy = false;

  const say = (text, tone) => {
    status.textContent = text;
    status.className = tone || '';
  };

  // Lucide icons (stroke), one path list per kind of chip
  const ICONS = {
    date: 'M8 2v4M16 2v4M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18',
    time: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2',
    repeat: 'm17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
    duration: 'M10 2h4M12 14l3-3M12 6a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
    priority: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
    tag: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
    project:
      'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z',
    deadline: 'M7 22V2l10 5-10 5',
    notes: 'M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8zM15 3v4a2 2 0 0 0 2 2h4',
  };
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (d) => {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  };
  const chip = (label, kind, place) => {
    const li = document.createElement('li');
    li.className = place ? 'chip kind' : 'chip';
    if (place) li.dataset.module = place;
    if (kind && ICONS[kind]) li.append(icon(ICONS[kind]));
    li.append(label);
    return li;
  };

  // what the words are, read the same way the tray app reads them (capture.rs `read`)
  const MONEY = ['spent', 'paid', 'received', 'got', 'earned'];
  const kindOf = (t) => {
    if (t.startsWith('?')) return ['Ask ORVYN', 'assistant'];
    if (/^drop:/i.test(t)) return ['Drop', 'drop'];
    const first = (t.split(/\s+/)[0] || '').toLowerCase();
    if (/\d/.test(t) && MONEY.includes(first)) return ['Money', 'money'];
    return ['Today', 'today'];
  };

  const understand = () => {
    const t = input.value.trim();
    if (!t) return chips.replaceChildren();
    const [label, place] = kindOf(t);
    const read = place === 'today' && window.orvynUnderstood ? window.orvynUnderstood.understood(t) : [];
    chips.replaceChildren(chip(label, null, place), ...read.map((c) => chip(c.label, c.kind)));
    if (status.className !== 'hint') say(hint, 'hint');
  };

  const reset = () => {
    input.value = '';
    chips.replaceChildren();
    say(hint, 'hint');
    input.focus();
  };
  say(hint, 'hint');

  listen('quick-add:open', reset);
  input.addEventListener('input', understand);

  document.getElementById('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !input.value.trim()) return;
    busy = true;
    chips.replaceChildren();
    say('Adding…', 'busy');
    try {
      const title = await invoke('quick_add', { text: input.value });
      say(title, 'ok');
      input.value = '';
      setTimeout(() => invoke('quick_add_hide'), 900);
    } catch (err) {
      say(String(err), 'error');
    } finally {
      busy = false;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') invoke('quick_add_hide');
  });
})();
