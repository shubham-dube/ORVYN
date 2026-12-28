// Pilot's box (spec 0039): a wish goes in, then the steps, the questions and the result are shown. Everything it shows is
// set as text: names on the screen come from other programs.
(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const $ = (id) => document.getElementById(id);
  const BUSY = ['thinking', 'working', 'paused', 'allow', 'asking'];
  const TITLE = {
    thinking: 'Thinking…',
    working: 'Working…',
    paused: 'Paused',
    allow: 'May I?',
    asking: 'A question',
    done: 'Done',
    failed: 'It didn’t work',
    stopped: 'Stopped',
  };
  const NAMES = { anthropic: 'Anthropic', gemini: 'Gemini', openrouter: 'OpenRouter' };
  let view = null;
  let place = 'ask';

  const say = (t, tone) => {
    $('status').textContent = t;
    $('status').className = tone || '';
  };
  const run = async (what, args) => {
    try {
      say('');
      return await invoke(what, args);
    } catch (e) {
      say(String(e), 'error');
      return undefined;
    }
  };

  function entry(text, act, go) {
    const li = document.createElement('li');
    li.className = 'row';
    const t = document.createElement('span');
    t.textContent = text;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost small';
    b.textContent = act;
    b.setAttribute('aria-label', `${act} ${text}`);
    b.addEventListener('click', go);
    li.append(t, b);
    return li;
  }

  function draw() {
    if (!view) return;
    const s = view.status;
    for (const id of ['ask', 'work', 'settings']) $(id).hidden = id !== place;
    $('left').textContent = view.keys.length
      ? `$${view.spent.toFixed(2)} of $${view.cap.toFixed(2)} today`
      : 'Only simple commands: add an AI key in Settings';
    $('keys').textContent = view.keys.length
      ? `Saved: ${view.keys.map((k) => NAMES[k]).join(', ')}. The first that answers is used.`
      : 'None yet.';
    if (document.activeElement !== $('cap')) $('cap').value = view.cap;
    $('title').textContent = TITLE[s] || '';
    $('title').title = view.wish;
    $('say').textContent = view.say;
    $('allow').hidden = s !== 'allow';
    $('answer-form').hidden = s !== 'asking';
    $('go-on').hidden = s !== 'paused';
    $('stop').hidden = !BUSY.includes(s);
    $('again').hidden = BUSY.includes(s);
    $('wrong').hidden = BUSY.includes(s) || !view.skill;
    $('steps').replaceChildren(
      ...view.steps.map((d) => {
        const li = document.createElement('li');
        li.textContent = d.text;
        li.className = d.ok === true ? 'ok' : d.ok === false ? 'bad' : 'now';
        return li;
      }),
    );
    const later = view.later || [];
    $('later').hidden = !later.length;
    $('laters').replaceChildren(
      ...later.map((l) => entry(`${l.wish}: ${l.when}`, 'Remove', () => run('pilot_drop', { id: l.id }))),
    );
    $('steps').scrollTop = $('steps').scrollHeight;
  }

  listen('pilot:changed', (e) => {
    view = e.payload;
    if (BUSY.includes(view.status)) place = 'work';
    draw();
  });
  listen('pilot:open', async (e) => {
    view = (await run('pilot_view')) || view;
    place = e.payload ? 'ask' : 'work';
    draw();
    if (e.payload) $('wish').focus();
  });

  $('ask-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const wish = $('wish').value.trim();
    if (!wish) return;
    if ((await run('pilot_start', { wish })) !== undefined) $('wish').value = '';
  });
  $('wish').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $('ask-form').requestSubmit();
    }
  });
  $('speak').addEventListener('click', () => {
    $('wish').focus();
    void run('pilot_do', { what: 'speak' });
  });
  $('stop').addEventListener('click', () => run('pilot_do', { what: 'stop' }));
  $('go-on').addEventListener('click', () => run('pilot_do', { what: 'continue' }));
  $('again').addEventListener('click', () => run('pilot_do', { what: 'again' }));
  $('wrong').addEventListener('click', () => run('pilot_do', { what: 'wrong' }));
  $('yes').addEventListener('click', () => run('pilot_answer', { yes: true, n: view.steps.length }));
  $('no').addEventListener('click', () => run('pilot_answer', { yes: false }));
  $('answer-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ((await run('pilot_answer', { text: $('answer').value })) !== undefined) $('answer').value = '';
  });

  async function learned(forget) {
    const all = (await run('pilot_learned', forget || {})) || [];
    $('learned').hidden = !all.length;
    $('skills').replaceChildren(
      ...all.map((wish) => entry(wish.replace('{}', '…'), 'Forget', () => learned({ forget: wish }))),
    );
  }
  $('forget-all').addEventListener('click', () => learned({ all: true }));

  $('settings-open').addEventListener('click', () => {
    place = 'settings';
    void learned();
    draw();
  });
  $('settings-close').addEventListener('click', () => {
    place = 'ask';
    say('');
    draw();
  });
  $('key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = await run('pilot_key', { provider: $('provider').value, key: $('key').value });
    if (!v) return;
    say($('key').value ? 'Saved' : 'Removed', 'ok');
    $('key').value = '';
    view = v;
    draw();
  });
  $('cap-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ((await run('pilot_cap', { usd: Number($('cap').value) })) !== undefined) say('Saved', 'ok');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') void run('pilot_do', { what: 'hide' });
  });

  void run('pilot_view').then((v) => {
    view = v || view;
    if (view && BUSY.includes(view.status)) place = 'work';
    draw();
  });
})();
