// Quick add (spec 0002 M5, 0026 §5/§7, 0028 §F): Enter saves through the tray app (same parser and sync as every
// device), Esc closes. While typing, the row under the field shows what it will be and what was understood (chips, display only:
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

  // What the words become (spec 0028 §F): the shared capture router in understood.js, the same rules as the web, the
  // phone and the extension. The first chip is the kind (click it or press Tab to switch); then what was read. Several
  // things ("milk, eggs; call mom at 5") are added together. Without the router (an old bundle), the tray app reads
  // the words itself (capture.rs `read`).
  const reader = window.orvynUnderstood;
  const PLACE = {
    task: 'today',
    event: 'today',
    expense: 'money',
    income: 'money',
    note: 'library',
    link: 'library',
    ask: 'assistant',
    find: 'assistant',
    go: 'core',
  };
  let picked = {};
  let items = [];

  const route = (t) => {
    if (!reader || !reader.route || /^drop:/i.test(t) || t.startsWith('?')) return [];
    const r = reader.route(t, { features: reader.featuresFor(null) });
    // "find" and "go" belong to ORVYN's own search: here a question or a search opens the Assistant
    return r.items
      .map((i) => ({ ...i, candidates: i.candidates.filter((c) => c.kind !== 'go') }))
      .filter((i) => i.candidates.length);
  };
  const pickOf = (i) => i.candidates.find((c) => c.kind === picked[i.text]) || i.candidates[0];
  const cycle = (i, step) => {
    const kinds = i.candidates.map((c) => c.kind);
    const at = kinds.indexOf(pickOf(i).kind);
    picked = { ...picked, [i.text]: kinds[(at + step + kinds.length) % kinds.length] };
    understand();
  };
  const kindChip = (label, place, onClick, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip kind';
    b.dataset.module = place;
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the caret in the field
    b.addEventListener('click', onClick);
    const li = document.createElement('li');
    li.append(b);
    return li;
  };

  // the old reading, for words the router doesn't take (drop:, ?question) or an old bundle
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
    if (!t) {
      items = [];
      return chips.replaceChildren();
    }
    items = route(t);
    if (items.length === 1) {
      const i = items[0];
      const c = pickOf(i);
      const read = c.kind === 'task' ? reader.understood(i.text) : [];
      const alt = i.candidates.length > 1 ? 'Tab or click to switch' : '';
      chips.replaceChildren(
        kindChip(reader.KIND_LABEL[c.kind], PLACE[c.kind], () => cycle(i, 1), alt),
        ...(read.length ? read.map((x) => chip(x.label, x.kind)) : [chip(reader.detail(c))]),
      );
    } else if (items.length > 1) {
      chips.replaceChildren(
        ...items.map((i) => {
          const c = pickOf(i);
          return kindChip(
            `${reader.KIND_LABEL[c.kind]} · ${short(i, c)}`,
            PLACE[c.kind],
            () => cycle(i, 1),
            'Click to switch',
          );
        }),
      );
    } else {
      const [label, place] = kindOf(t);
      const read = place === 'today' && reader ? reader.understood(t) : [];
      chips.replaceChildren(chip(label, null, place), ...read.map((c) => chip(c.label, c.kind)));
    }
    if (status.className !== 'hint') say(hint, 'hint');
  };
  const short = (i, c) => {
    const s =
      c.kind === 'task'
        ? c.task.title
        : c.kind === 'expense' || c.kind === 'income'
          ? reader.detail(c)
          : c.kind === 'event' || c.kind === 'note'
            ? c.title
            : i.text;
    return s.length > 22 ? `${s.slice(0, 21)}…` : s;
  };

  /** What the tray app is asked to save for one item: the kind and, for a note or an event, what was read here. */
  const request = (i) => {
    const c = pickOf(i);
    if (c.kind === 'ask' || c.kind === 'find')
      return { text: c.kind === 'ask' ? c.question : c.query, kind: 'ask' };
    const s = reader.toSave(i, c);
    if (!s) return { text: i.text };
    if (s.kind === 'task') return { text: i.text, kind: 'task', fields: { inbox: s.inbox } };
    if (s.kind === 'expense' || s.kind === 'income') return { text: i.text, kind: 'money' };
    if (s.kind === 'note') return { text: i.text, kind: 'note', fields: { title: s.title, text: s.text } };
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { text: i.text, kind: 'event', fields: { title: s.title, start: s.start, end: s.end, timeZone } };
  };

  const reset = () => {
    input.value = '';
    picked = {};
    items = [];
    chips.replaceChildren();
    say(hint, 'hint');
    input.focus();
  };
  say(hint, 'hint');

  listen('quick-add:open', reset);
  input.addEventListener('input', () => {
    picked = {};
    understand();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && items.length) {
      e.preventDefault();
      cycle(items[0], e.shiftKey ? -1 : 1);
    }
  });

  document.getElementById('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !input.value.trim()) return;
    busy = true;
    const asks = items.length ? items.map(request) : [{ text: input.value }];
    chips.replaceChildren();
    say('Adding…', 'busy');
    try {
      const said = [];
      for (const a of asks) said.push(await invoke('quick_add', a));
      say(said.length === 1 ? said[0] : `Added ${said.length}: ${said.join(' · ')}`, 'ok');
      input.value = '';
      picked = {};
      items = [];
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
