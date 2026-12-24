/**
 * The hand (spec 0036 step 0). Runs isolated in every frame. Every function here is one short, synchronous step: Chrome
 * slows the timers of a background tab, so all the waiting is done by the conductor, never here.
 * Nothing here can submit: press() refuses a final submit, and a form's submit event is stopped unless press() allowed it.
 */
(() => {
  if (globalThis.__orvynHand) return;

  const clean = (s) => (s ?? '').replace(/[✱*]+/g, ' ').replace(/\s+/g, ' ').trim();
  const norm = (s) =>
    clean(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
      .trim();
  const text = (el) => (el ? clean(el.innerText || el.textContent) : '');
  const auto = (el) => (el.getAttribute?.('data-automation-id') ?? '').toLowerCase();
  const visible = (el) => {
    if (!el?.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  function all(sel, root = document) {
    const out = [...root.querySelectorAll(sel)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...all(sel, el.shadowRoot));
    return out;
  }
  const byIds = (el, attr) =>
    clean(
      (el.getAttribute(attr) ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => text(el.getRootNode().getElementById?.(id)))
        .join(' '),
    );

  // an element keeps its id for as long as it lives, so reading twice gives the same ids
  const ids = new WeakMap();
  const found = new Map();
  let next = 1;
  const idOf = (els) => {
    if (!ids.has(els[0])) ids.set(els[0], `e${next++}`);
    const id = ids.get(els[0]);
    found.set(id, els);
    return id;
  };

  // ---------------------------------------------------------------- labels
  const BOX = /(question|field|form-group|formgroup|input-wrapper|form-item|form-row|fieldset|upload)/i;
  // the ways to add a file, not the name of the file wanted
  const UPLOAD = /^(attach|upload|browse|select files?|enter manually|dropbox|google drive|paste)$/i;
  function boxLabel(el, own = []) {
    for (let n = el.parentElement, i = 0; n && i < 7; i++, n = n.parentElement) {
      const isBox =
        n.tagName === 'FIELDSET' ||
        /^(group|radiogroup)$/.test(n.getAttribute('role') ?? '') ||
        BOX.test(String(n.className)) ||
        /^formfield/.test(auto(n));
      if (!isBox) continue;
      const by = byIds(n, 'aria-labelledby');
      if (by) return by;
      for (const l of n.querySelectorAll(
        'legend,label,[class*=label i],[data-automation-id*=label i],h3,h4',
      )) {
        if (own.includes(l) || l.contains(el) || l.querySelector('input,select,textarea')) continue;
        const t = text(l);
        if (t && t.length < 600 && !UPLOAD.test(t)) return t;
      }
    }
    return '';
  }
  function labelOf(el) {
    const by = byIds(el, 'aria-labelledby');
    if (by) return by;
    const l = clean([...(el.labels ?? [])].map(text).join(' '));
    if (l && !UPLOAD.test(l)) return l;
    const isMenu = el.tagName === 'BUTTON';
    const aria = clean(el.getAttribute('aria-label'));
    const box = boxLabel(el, [...(el.labels ?? [])]);
    // a menu button's own name holds its value ("Country India Required"): the box says it better
    return isMenu || el.type === 'file'
      ? box || aria || clean((el.name || el.id).replace(/[-_]+/g, ' '))
      : aria || box || clean(el.placeholder) || clean(el.name);
  }
  const optionLabel = (el) =>
    text(el.labels?.[0]) ||
    clean(el.getAttribute('aria-label')) ||
    text(el.closest('label')) ||
    text(el) ||
    clean(el.value);
  function required(el, label) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/\brequired\b/i.test(el.getAttribute('aria-label') ?? '')) return true;
    const raw = [...(el.labels ?? [])].map((l) => l.textContent).join(' ');
    if (/[*✱]/.test(raw)) return true;
    const box = el.closest(
      'fieldset,[role=group],[data-automation-id^=formField],[class*=field],[class*=question],[class*=upload]',
    );
    const head = box?.querySelector('legend,label,[class*=label i]')?.textContent ?? '';
    return /[*✱]/.test(head) && (!label || norm(head).startsWith(norm(label).slice(0, 20)));
  }

  // ---------------------------------------------------------------- what is chosen now
  function chosenIn(el) {
    for (let n = el.parentElement, i = 0; n && i < 6; i++, n = n.parentElement) {
      if (n.querySelectorAll('[role=combobox],[data-uxi-widget-type=selectinput]').length > 1) break;
      const c = n.querySelectorAll(
        '[class*=single-value],[class*=singleValue],[class*=multi-value__label],[data-automation-id=selectedItem]',
      );
      if (c.length) return [...c].map(text).filter(Boolean).join(' | ');
    }
    return el.value ?? '';
  }
  const PLACEHOLDER = /^(select|choose|please|--|search)\b.{0,20}$/i;
  function valueOf(els, type, widget) {
    const el = els[0];
    if (type === 'radio' || type === 'multi')
      return els
        .filter((e) => e.checked || e.getAttribute('aria-checked') === 'true')
        .map(optionLabel)
        .join(' | ');
    if (type === 'checkbox') return el.checked || el.getAttribute('aria-checked') === 'true' ? 'yes' : '';
    if (type === 'file') {
      if (el.files?.length) return el.files[0].name;
      const box = el.closest('[class*=field],[class*=upload],[data-automation-id*=upload i],div');
      return /[^\s]+\.(pdf|docx?)\b/i.exec(box?.parentElement?.innerText ?? '')?.[0] ?? '';
    }
    if (widget === 'native') {
      const o = el.selectedOptions[0];
      return o && o.value !== '' && !PLACEHOLDER.test(o.text.trim()) ? clean(o.text) : '';
    }
    if (widget === 'menu') return PLACEHOLDER.test(text(el)) ? '' : text(el);
    if (widget === 'combo') return clean(chosenIn(el));
    return el.value ?? el.textContent ?? '';
  }

  // ---------------------------------------------------------------- buttons, and which of them sends the form
  const SUBMIT = /^(submit|send|finish|complete)\b|\bsubmit\b|^(apply|apply now)$/i;
  const NEXT = /^(next|continue|save (and|&) continue|proceed|next step|review( (my )?application)?)( |$)/i;
  const wordsOf = (b) => clean(b.innerText || b.value || b.getAttribute('aria-label') || b.title);
  function kindOf(b, inForm) {
    const t = wordsOf(b);
    const a = auto(b);
    if (!t || t.length > 60) return null;
    if (/^(sign in|log in|continue|login) with google$/i.test(t) || a === 'googlesigninbutton')
      return 'google';
    if (/^(create (an )?account|sign up|register)$/i.test(t)) return 'create';
    if (/^(sign in|log in|login)( with e-?mail)?$/i.test(t)) return 'signin';
    if (/^apply manually$/i.test(t)) return 'manual';
    if (inForm) {
      if (SUBMIT.test(t)) return 'submit';
      if (NEXT.test(t)) return 'next';
      return null;
    }
    return /^(apply( (now|for this (job|role|position)|here|online))?|start application|i'?m interested)$/i.test(
      t,
    )
      ? 'apply'
      : null;
  }
  function buttons(inForm) {
    const best = {};
    for (const b of all('button,input[type=submit],[role=button],a')) {
      if (!visible(b)) continue;
      const kind = kindOf(b, inForm);
      if (!kind) continue;
      const off = b.disabled || b.getAttribute('aria-disabled') === 'true';
      best[kind] = { kind, text: wordsOf(b), off, el: b }; // the last one: the foot of the form
      best[kind].id = idOf([b]);
    }
    return Object.values(best);
  }

  // ---------------------------------------------------------------- reading
  const SKIP = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'search', 'password']);
  function fields() {
    const out = [];
    const seen = new Set();
    const push = (els, type, widget, label, extra = {}) =>
      out.push({
        id: idOf(els),
        label: clean(label),
        type,
        widget,
        options: [],
        required: els.some((e) => required(e, label)),
        invalid: els.some((e) => e.getAttribute('aria-invalid') === 'true'),
        max: els[0].maxLength > 0 ? els[0].maxLength : 0,
        value: valueOf(els, type, widget),
        ...extra,
      });
    for (const el of all(
      'input,select,textarea,[role=combobox],[role=radiogroup],[contenteditable=true],button[aria-haspopup=listbox]',
    )) {
      if (seen.has(el)) continue;
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      const role = el.getAttribute('role');
      if (el.tagName === 'INPUT' && SKIP.has(type) && role !== 'combobox') continue;
      if (el.disabled || (el.readOnly && role !== 'combobox')) continue;
      if (type !== 'file' && el.closest('[aria-hidden=true]')) continue;
      if (
        /honeypot|hp-field|do[-_]?not[-_]?fill|beecatcher/i.test(
          `${el.className} ${el.name ?? ''} ${auto(el)}`,
        )
      )
        continue;
      if (role === 'radiogroup' || type === 'radio' || type === 'checkbox') {
        let els;
        const box = el.closest('fieldset,[role=group],[role=radiogroup]');
        const mates = box ? [...box.querySelectorAll(`input[type=${type}]`)] : [];
        if (role === 'radiogroup') els = [...el.querySelectorAll('[role=radio],input[type=radio]')];
        else if (mates.length > 1) els = mates;
        else if (type === 'radio' && el.name)
          els = all('input[type=radio]').filter((e) => e.name === el.name);
        else els = [el];
        if (!els.length) continue;
        els.forEach((e) => seen.add(e));
        if (!els.some((e) => visible(e) || visible(e.labels?.[0]) || visible(e.parentElement))) continue;
        const own = els.flatMap((e) => [...(e.labels ?? [])]);
        const one = type === 'checkbox' && els.length === 1;
        const label = one
          ? [optionLabel(el), boxLabel(el, own)].filter((t, i, a) => t && a.indexOf(t) === i).join(' — ')
          : boxLabel(els[0], own) ||
            byIds(el, 'aria-labelledby') ||
            clean(el.getAttribute('aria-label')) ||
            clean(el.name);
        push(els, one ? 'checkbox' : type === 'checkbox' ? 'multi' : 'radio', 'choice', label, {
          options: one ? [] : els.map(optionLabel),
        });
        continue;
      }
      if (type !== 'file' && !visible(el)) continue;
      // helper inputs of a styled dropdown carry no name of their own
      if (el.tagName === 'INPUT' && type !== 'file' && !el.id && !el.name && !labelOf(el)) continue;
      const label = labelOf(el);
      if (el.tagName === 'SELECT')
        push([el], 'select', 'native', label, {
          options: [...el.options]
            .filter((o) => o.value !== '' && !PLACEHOLDER.test(o.text.trim()))
            .map((o) => clean(o.text)),
        });
      else if (el.tagName === 'BUTTON') {
        // a menu in the site's header (language, account) is not a question
        if (el.closest('header,nav,[role=banner]') || !label) continue;
        push([el], 'select', 'menu', label);
      } else if (type === 'file') push([el], 'file', 'file', label);
      else if (role === 'combobox' || el.getAttribute('data-uxi-widget-type') === 'selectinput')
        push([el], 'select', 'combo', label);
      else
        push(
          [el],
          el.tagName === 'TEXTAREA' || el.isContentEditable ? 'textarea' : type || 'text',
          'text',
          label,
        );
    }
    return out;
  }

  function errors() {
    const out = [];
    for (const e of all(
      '[role=alert],[aria-live=assertive],[class*=error-message],[class*=errorMessage],[class*=helper-text--error],[data-automation-id*=error i]',
    )) {
      const t = visible(e) ? text(e) : '';
      if (t && t.length < 300 && !out.includes(t)) out.push(t);
    }
    return out.slice(0, 12);
  }

  function read() {
    const fs = fields();
    const passwords = all('input[type=password]').filter(visible).length;
    const real = fs.filter((f) => f.type !== 'checkbox').length;
    const bs = buttons(real >= 1 && !passwords);
    const has = (k) => bs.some((b) => b.kind === k);
    const body = clean(document.body?.innerText);
    const low = body.toLowerCase();
    const captcha = all('iframe').some((f) => {
      const r = f.getBoundingClientRect();
      return /captcha|challenge|turnstile/i.test(f.src) && r.width > 250 && r.height > 250 && visible(f);
    });
    let kind = 'other';
    if (
      /(thank(s| you) for (applying|your (application|interest))|application (has been |was )?(received|submitted)|received your application|successfully (applied|submitted)|you('ve| have) (already )?applied)/.test(
        low,
      ) &&
      real < 2
    )
      kind = 'done';
    else if (
      /(no longer (accepting|available|open)|position (has been )?(filled|closed)|job (posting )?(is )?(not found|closed|expired)|page (you are looking for )?(not found|doesn.t exist))/.test(
        low,
      ) &&
      real < 2
    )
      kind = 'closed';
    else if (captcha) kind = 'captcha';
    else if (passwords) kind = 'login';
    else if (/(verify your (email|account)|verification code|check your (email|inbox))/.test(low) && real < 3)
      kind = 'code';
    else if (has('manual')) kind = 'chooser';
    else if (real >= 2 || (real >= 1 && (has('next') || has('submit')))) kind = 'form';
    else if (has('apply')) kind = 'job';
    else if (has('google') || has('signin')) kind = 'login';
    else if (has('submit') || has('next')) kind = 'form';
    // a last page that only shows what was typed has no fields, just Submit
    const foot =
      kind === 'other' || kind === 'job' ? buttons(true).filter((b) => /submit/i.test(b.text)) : [];
    if (foot.length) kind = 'form';
    const step = text(all('[data-automation-id=progressBarActiveStep],[aria-current=step]').find(visible));
    const heads = all('h1,h2,h3').filter(visible).map(text).slice(0, 8);
    return {
      url: location.href,
      title: document.title,
      kind,
      step,
      heads,
      fields: fs,
      buttons: [...bs, ...foot].map(({ el: _el, ...b }) => b),
      errors: errors(),
      hidden: document.visibilityState === 'hidden',
      busy: all('[aria-busy=true],[data-automation-id=loading]').some(visible),
      size: body.length,
    };
  }

  // ---------------------------------------------------------------- doing
  const get = (id) => {
    const els = found.get(id);
    return els?.[0]?.isConnected ? els : null;
  };
  function click(el) {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const at = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      clientX: r.x + r.width / 2,
      clientY: r.y + r.height / 2,
    };
    el.dispatchEvent(
      new PointerEvent('pointerdown', { ...at, buttons: 1, isPrimary: true, pointerType: 'mouse' }),
    );
    el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
    el.focus?.({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', { ...at, isPrimary: true, pointerType: 'mouse' }));
    el.dispatchEvent(new MouseEvent('mouseup', at));
    el.click();
  }
  function setText(el, value, leave = true) {
    // a tab in the background gets no focus events at all, and many forms keep a value only when its field is left
    const front = document.hasFocus();
    const said = (...names) =>
      names.forEach((n) =>
        el.dispatchEvent(
          new FocusEvent(n, { bubbles: n.startsWith('focus') && n !== 'focus', composed: true }),
        ),
      );
    el.focus({ preventScroll: true });
    if (!front) said('focus', 'focusin');
    if (el.isContentEditable) {
      el.textContent = value;
    } else {
      const P =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement
          : el instanceof HTMLSelectElement
            ? HTMLSelectElement
            : HTMLInputElement;
      Object.getOwnPropertyDescriptor(P.prototype, 'value').set.call(el, value);
    }
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }),
    );
    if (!leave) return;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    if (!front) said('blur', 'focusout');
  }
  function key(el, k, code) {
    const o = {
      key: k,
      code: k,
      keyCode: code,
      which: code,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    el.dispatchEvent(new KeyboardEvent('keydown', o));
    el.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  /** Text, native select, radio, checkbox. `value` must be one of the options where there are options. */
  function set(id, value) {
    const els = get(id);
    if (!els) return 'gone';
    const el = els[0];
    const type = el.getAttribute('type');
    if (type === 'radio' || type === 'checkbox' || el.getAttribute('role') === 'radio') {
      const wants = Array.isArray(value) ? value : [value];
      for (const w of wants) {
        const hit = els.length === 1 ? el : els.find((e) => optionLabel(e) === w);
        if (!hit) return 'no such option';
        if (hit.checked || hit.getAttribute('aria-checked') === 'true') continue;
        hit.click();
        if (!hit.checked && hit.getAttribute('aria-checked') !== 'true')
          (hit.labels?.[0] ?? hit.parentElement).click();
      }
      return '';
    }
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find((x) => clean(x.text) === value);
      if (!o) return 'no such option';
      setText(el, o.value);
      return '';
    }
    if (el.maxLength > 0 && value.length > el.maxLength) return `longer than ${el.maxLength}`;
    setText(el, value);
    return '';
  }
  function file(id, f) {
    const el = get(id)?.[0];
    if (!el) return 'gone';
    const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], f.name, { type: f.type }));
    el.files = dt.files;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return el.files.length === 1 ? '' : 'the page refused the file';
  }

  /** Is this file's name on the page? Many forms swap the upload box for the name once they have it. */
  const shows = (name) => (document.body?.innerText ?? '').includes(name);

  /** Opens a dropdown. */
  function open(id) {
    const el = get(id)?.[0];
    if (!el) return 'gone';
    if (el.getAttribute('aria-expanded') !== 'true') click(el);
    return '';
  }
  function optionEls(id) {
    const el = get(id)?.[0];
    if (!el) return [];
    const own = (el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '')
      .split(/\s+/)
      .map((i) => i && document.getElementById(i))
      .filter(Boolean);
    const roots = own.length ? own : all('[role=listbox]').filter(visible);
    let opts = roots.flatMap((r) => [
      ...r.querySelectorAll('[role=option],[data-automation-id=promptOption]'),
    ]);
    if (!opts.length) opts = all('[role=option],[data-automation-id=promptOption]');
    // what is already chosen is also drawn as an option in some lists
    return opts.filter(
      (o) =>
        visible(o) &&
        !o.closest('[data-automation-id=selectedItem],[data-automation-id=selectedItemList]') &&
        !PLACEHOLDER.test(text(o)),
    );
  }
  const options = (id) => optionEls(id).slice(0, 400).map(text);
  function type(id, q) {
    const el = get(id)?.[0];
    if (!el) return 'gone';
    if (el.tagName === 'BUTTON') return 'not a box to type in';
    setText(el, q, false);
    return '';
  }
  function enter(id) {
    const el = get(id)?.[0];
    if (el) key(el, 'Enter', 13); // made by script, so it cannot send the form as a real Enter could
  }
  function pick(id, label) {
    const o = optionEls(id).find((e) => text(e) === label);
    if (!o) return 'no such option';
    click(o.querySelector('[data-automation-id=promptLeafNode],input[type=radio]') ?? o);
    return '';
  }
  function close(id) {
    const el = get(id)?.[0];
    if (!el) return;
    key(el, 'Escape', 27);
    el.blur();
  }
  function rect(id, label) {
    const el = label === undefined ? get(id)?.[0] : optionEls(id).find((e) => text(e) === label);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }

  // ---------------------------------------------------------------- moving on, never sending
  let allowed = false;
  let guarding = false;
  addEventListener(
    'submit',
    (e) => {
      if (!guarding || allowed) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  const guard = (on) => void (guarding = on);
  /** Clicks a button of this kind. Its words are read again at this moment: Workday's Next becomes Submit in place. */
  function press(kind) {
    if (!['next', 'apply', 'manual'].includes(kind)) return 'refused: not a button ORVYN presses';
    const inForm = kind === 'next';
    const b = buttons(inForm).find((x) => x.kind === kind);
    if (!b) return 'no such button';
    if (b.off) return 'the button is off';
    if (kind === 'next' && (SUBMIT.test(wordsOf(b.el)) || kindOf(b.el, true) !== 'next'))
      return 'refused: this would submit';
    if (kind === 'apply' && fields().filter((f) => f.type !== 'checkbox').length)
      return 'refused: there is a form here';
    allowed = kind === 'next';
    try {
      const href = b.el.tagName === 'A' && b.el.target === '_blank' ? b.el.href : '';
      if (href) return `go ${href}`;
      click(b.el);
    } finally {
      allowed = false;
    }
    return '';
  }
  function banners() {
    for (const b of all('button')) {
      if (
        !/^(reject all|reject|decline|deny|only necessary|necessary only|decline all)$/i.test(wordsOf(b)) ||
        !visible(b)
      )
        continue;
      if (
        !b.closest(
          '[class*=cookie i],[id*=cookie i],[class*=consent i],[id*=consent i],[data-automation-id*=legal i]',
        )
      )
        continue;
      b.click();
      return true;
    }
    return false;
  }

  globalThis.__orvynHand = {
    read,
    set,
    file,
    shows,
    open,
    options,
    type,
    enter,
    pick,
    close,
    rect,
    press,
    guard,
    banners,
  };
})();
