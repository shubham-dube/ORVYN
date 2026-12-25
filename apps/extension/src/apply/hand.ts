import type { Field, HandApi, HandButton, HandPage, LoginPage } from './hand.types';

/**
 * The hand (spec 0036). Runs isolated in every frame of a tab of the "ORVYN Apply" group, and nowhere else. Every function
 * is one short, synchronous step: Chrome slows the timers of a background tab, so all the waiting is done by the
 * conductor, never here. press() refuses a final submit, and a form's submit event is stopped unless this file caused it.
 * Only send() presses Submit; the conductor calls it once, with the server's permit in hand.
 */
type El = HTMLElement &
  Partial<
    Pick<
      HTMLInputElement,
      | 'value'
      | 'checked'
      | 'type'
      | 'name'
      | 'labels'
      | 'files'
      | 'maxLength'
      | 'required'
      | 'disabled'
      | 'readOnly'
      | 'placeholder'
      | 'autocomplete'
    >
  >;
const g = globalThis as unknown as { __orvynHand?: HandApi };
(() => {
  if (g.__orvynHand) return;

  const clean = (s: string | null | undefined): string =>
    (s ?? '').replace(/[✱*]+/g, ' ').replace(/\s+/g, ' ').trim();
  const norm = (s: string) =>
    clean(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
      .trim();
  const text = (el: Element | null | undefined): string =>
    el ? clean((el as HTMLElement).innerText || el.textContent) : '';
  const auto = (el: Element) => (el.getAttribute('data-automation-id') ?? '').toLowerCase();
  const visible = (el: Element | null | undefined): boolean => {
    if (!el?.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  function all(sel: string, root: ParentNode = document): El[] {
    const out = [...root.querySelectorAll<El>(sel)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...all(sel, el.shadowRoot));
    return out;
  }
  const byIds = (el: Element, attr: string) =>
    clean(
      (el.getAttribute(attr) ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => text((el.getRootNode() as Document).getElementById?.(id)))
        .join(' '),
    );

  // an element keeps its id for as long as it lives, so reading twice gives the same ids
  const ids = new WeakMap<El, string>();
  const found = new Map<string, El[]>();
  let next = 1;
  const idOf = (els: El[]) => {
    const id = ids.get(els[0]!) ?? `e${next++}`;
    ids.set(els[0]!, id);
    found.set(id, els);
    return id;
  };

  // ---------------------------------------------------------------- labels
  const BOX = /(question|field|form-group|formgroup|input-wrapper|form-item|form-row|fieldset|upload)/i;
  // the ways to add a file, not the name of the file wanted
  const UPLOAD = /^(attach|upload|browse|select files?|enter manually|dropbox|google drive|paste)$/i;
  function boxLabel(el: El, own: Element[] = []) {
    for (let n: HTMLElement | null = el.parentElement, i = 0; n && i < 7; i++, n = n.parentElement) {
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
        // a page of explanation with the question at its end
        if (t.length >= 600 && t.length < 4000)
          return (
            t
              .split(/(?<=[.?!])\s+/)
              .filter((x) => x.length > 15)
              .at(-1) ?? t
          ).slice(-300);
      }
    }
    return '';
  }
  function labelOf(el: El): string {
    const by = byIds(el, 'aria-labelledby');
    if (by) return by;
    const l = clean([...(el.labels ?? [])].map(text).join(' '));
    if (l && !UPLOAD.test(l)) return l;
    const isMenu = el.tagName === 'BUTTON';
    const aria = clean(el.getAttribute('aria-label'));
    const box = boxLabel(el, [...(el.labels ?? [])]);
    // a menu button's own name holds its value ("Country India Required"): the box says it better
    return isMenu || el.type === 'file'
      ? box || aria || clean((el.name || el.id || '').replace(/[-_]+/g, ' '))
      : aria || box || clean(el.placeholder) || clean(el.name);
  }
  /** An upload box puts the file's name and its buttons into its own label; the question stays the same one. */
  function fileLabel(l: string): string {
    const name = clean(l.replace(/\S+\.(pdf|docx?)\b.*$/i, ''));
    return clean(name.replace(/\b(attach|choose|replace|upload|browse)\b.*$/i, '')) || name || 'Resume';
  }
  const optionLabel = (el: El): string =>
    text(el.labels?.[0]) ||
    clean(el.getAttribute('aria-label')) ||
    text(el.closest('label')) ||
    text(el) ||
    clean(el.value);
  function required(el: El, label: string): boolean {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/\brequired\b/i.test(el.getAttribute('aria-label') ?? '')) return true;
    const raw = [...(el.labels ?? [])].map((l) => l.textContent).join(' ');
    if (/[*✱]/.test(raw)) return true;
    // the group says it, not each of its choices; or the words the question is named by carry the star
    const group = el.closest('[role=radiogroup],[role=group],[role=list],[role=listbox]');
    if (group?.getAttribute('aria-required') === 'true') return true;
    for (const id of (group ?? el).getAttribute('aria-labelledby')?.split(/\s+/) ?? []) {
      const named = (el.getRootNode() as Document).getElementById?.(id);
      if (/[*✱]\s*$|required question/i.test(named?.textContent ?? '')) return true;
    }
    const item = el.closest('[role=listitem]')?.querySelector('[role=heading]');
    if (/[*✱]\s*$|required question/i.test(item?.textContent ?? '')) return true;
    const BOXES =
      'fieldset,[role=group],[data-automation-id^=formField],[class*=field],[class*=question],[class*=upload]';
    let box = el.closest(BOXES);
    for (let i = 0; box && i < 3; i++, box = box.parentElement?.closest(BOXES) ?? null) {
      const head = box.querySelector('legend,label,[class*=label i]');
      const words = head?.textContent ?? '';
      if (!words) continue;
      if (label && !norm(words).startsWith(norm(label).slice(0, 20))) continue;
      // the star is often drawn by the page's style, and only the class says it (Ashby)
      return /[*✱]/.test(words) || /(^|[\s_-])(is-?)?required/i.test(String(head!.className));
    }
    return false;
  }

  // ---------------------------------------------------------------- what is chosen now
  function chosenIn(el: El): string {
    for (let n: HTMLElement | null = el.parentElement, i = 0; n && i < 6; i++, n = n.parentElement) {
      if (n.querySelectorAll('[role=combobox],[data-uxi-widget-type=selectinput]').length > 1) break;
      const c = n.querySelectorAll(
        '[class*=single-value],[class*=singleValue],[class*=multi-value__label],[data-automation-id=selectedItem]',
      );
      if (c.length) return [...c].map(text).filter(Boolean).join(' | ');
    }
    return el.value ?? '';
  }
  /** Chosen: a real radio or tick, one drawn by the page, or a button that stays pressed. */
  const on = (e: El) =>
    e.checked || e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-pressed') === 'true';
  const MARK = /^(✍|❓|✅|⏳) /;
  const PLACEHOLDER = /^(select|choose|please|--|search)\b.{0,20}$/i;
  function valueOf(els: El[], type: string, widget: string): string {
    const el = els[0]!;
    if (type === 'radio' || type === 'multi') return els.filter(on).map(optionLabel).join(' | ');
    if (type === 'checkbox') return el.checked || el.getAttribute('aria-checked') === 'true' ? 'yes' : '';
    if (type === 'file') {
      if (el.files?.length) return el.files[0]!.name;
      const box = el.closest('[class*=field],[class*=upload],[data-automation-id*=upload i],div');
      return /[^\s]+\.(pdf|docx?)\b/i.exec(box?.parentElement?.innerText ?? '')?.[0] ?? '';
    }
    if (widget === 'native') {
      const o = (el as unknown as HTMLSelectElement).selectedOptions[0];
      return o && o.value !== '' && !PLACEHOLDER.test(o.text.trim()) ? clean(o.text) : '';
    }
    if (widget === 'gmenu') {
      const o = el.querySelector<El>('[role=option][aria-selected=true]');
      const t = o ? clean(o.getAttribute('data-value')) || text(o) : '';
      return PLACEHOLDER.test(t) ? '' : t;
    }
    if (widget === 'menu') return PLACEHOLDER.test(text(el)) ? '' : text(el);
    if (widget === 'combo') return clean(chosenIn(el));
    return el.value ?? el.textContent ?? '';
  }

  // ---------------------------------------------------------------- buttons, and which of them sends the form
  const SUBMIT = /^(submit|send|finish|complete)\b|\bsubmit\b|^(apply|apply now)$/i;
  const NEXT = /^(next|continue|save (and|&) continue|proceed|next step|review( (my )?application)?)( |$)/i;
  const wordsOf = (b: El) => clean(b.innerText || b.value || b.getAttribute('aria-label') || b.title);
  function kindOf(b: El, inForm: boolean): HandButton['kind'] | null {
    const t = wordsOf(b);
    const a = auto(b);
    if (!t || t.length > 60) return null;
    if (/^(sign in|log in|continue|login) with google$/i.test(t) || a === 'googlesigninbutton')
      return 'google';
    if (/^(create (an |your |my )?(new )?account|sign up|register( now)?|join now|new user\??)$/i.test(t))
      return 'create';
    if (/^(already have an account\? )?(sign in|log in|login|signin)( with e-?mail)?$/i.test(t))
      return 'signin';
    if (/^(verify|confirm)( (code|e-?mail|account))?$/i.test(t)) return 'verify';
    if (/^(apply manually|fill (out|in) (the )?application|enter manually and apply)$/i.test(t))
      return 'manual';
    if (inForm) {
      if (SUBMIT.test(t)) return 'submit';
      if (NEXT.test(t)) return 'next';
      return null;
    }
    return /^(easy )?apply( (now|for (this|the) (job|role|position|opening)|here|online|on company (web)?site|to this job))?$|^(start (your )?application|i'?m interested|apply on .{2,40})$/i.test(
      t,
    )
      ? 'apply'
      : null;
  }
  function byKind(inForm: boolean) {
    const best: Partial<Record<HandButton['kind'], HandButton & { el: El; n: number }>> = {};
    for (const b of all('button,input[type=submit],[role=button],a', scope())) {
      if (!visible(b)) continue;
      const kind = kindOf(b, inForm);
      if (!kind) continue;
      const off = b.disabled || b.getAttribute('aria-disabled') === 'true';
      // the last one: the foot of the form
      best[kind] = { kind, text: wordsOf(b), off, el: b, id: idOf([b]), n: (best[kind]?.n ?? 0) + 1 };
    }
    return best;
  }
  const buttons = (inForm: boolean) => Object.values(byKind(inForm));

  /** A form in a window over the page (LinkedIn's Easy Apply): only that window counts, not the page behind it. */
  function scope(): ParentNode {
    const box = [...document.querySelectorAll<HTMLElement>('[role=dialog],dialog[open]')]
      .filter(visible)
      .filter(
        (d) =>
          d.querySelector('input,select,textarea,[role=combobox]') ||
          /submit application|review/i.test(text(d)),
      )
      .filter(
        (d) =>
          !/cookie|consent|privacy preference/i.test(
            `${d.id} ${d.className} ${d.getAttribute('aria-label') ?? ''}`,
          ),
      );
    return box.at(-1) ?? document;
  }

  // ---------------------------------------------------------------- reading
  const SKIP = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'search', 'password']);
  function fields(): Field[] {
    const out: Field[] = [];
    const seen = new Set<Element>();
    const push = (els: El[], type: string, widget: string, label: string, extra: Partial<Field> = {}) =>
      out.push({
        id: idOf(els),
        label: clean(label),
        type,
        widget,
        options: [],
        required: els.some((e) => required(e, label)),
        invalid: els.some((e) => e.getAttribute('aria-invalid') === 'true'),
        max: (els[0]!.maxLength ?? 0) > 0 ? els[0]!.maxLength! : 0,
        value: valueOf(els, type, widget),
        ...extra,
      });
    for (const el of all(
      'input,select,textarea,[role=combobox],[role=radiogroup],[role=checkbox],div[role=listbox][aria-required],div[role=listbox][data-initvalue],[contenteditable=true],button[aria-haspopup=listbox],[role=group] button[aria-pressed]',
      scope(),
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
      if (el.tagName === 'BUTTON' && el.hasAttribute('aria-pressed')) {
        // Yes / No as two buttons (Ashby), with a hidden tick of its own that is not another question
        const box = el.closest('[role=group]')!;
        const els = [...box.querySelectorAll<El>('button[aria-pressed]')];
        [...els, ...box.querySelectorAll('input')].forEach((e) => seen.add(e));
        const q = boxLabel(el);
        if (els.length > 1 && els.length < 9 && q && els.every(visible) && !box.closest('header,nav'))
          push(els, 'radio', 'choice', q, { options: els.map(optionLabel) });
        continue;
      }
      if (role === 'listbox') {
        // Google Forms draws its own list, options inside
        push([el], 'select', 'gmenu', byIds(el, 'aria-labelledby') || googleQuestion(el), {
          options: [...el.querySelectorAll('[role=option]')]
            .map((o) => clean(o.getAttribute('data-value')) || text(o))
            .filter((o) => o && !PLACEHOLDER.test(o)),
          required: required(el, ''),
        });
        continue;
      }
      if (role === 'checkbox' && el.tagName !== 'INPUT') {
        const box = el.closest('[role=list],[role=group],fieldset');
        const els = box ? [...box.querySelectorAll<El>('[role=checkbox]')] : [el];
        els.forEach((e) => seen.add(e));
        if (!els.some(visible)) continue;
        const q = googleQuestion(el) || boxLabel(el);
        if (els.length > 1) push(els, 'multi', 'choice', q, { options: els.map(optionLabel) });
        else
          push(
            els,
            'checkbox',
            'choice',
            [optionLabel(el), q].filter((t, i, a) => t && a.indexOf(t) === i).join(' — '),
          );
        continue;
      }
      if (role === 'radiogroup' || type === 'radio' || type === 'checkbox') {
        let els: El[];
        const box = el.closest('fieldset,[role=group],[role=radiogroup]');
        const mates = box && type ? [...box.querySelectorAll<El>(`input[type=${type}]`)] : [];
        if (role === 'radiogroup') {
          // a drawn choice often has the real one hidden inside it (Workable): one choice, not two
          els = [...el.querySelectorAll<El>('[role=radio]')];
          if (!els.length) els = [...el.querySelectorAll<El>('input[type=radio]')];
          el.querySelectorAll('input').forEach((e) => seen.add(e));
        } else if (mates.length > 1) els = mates;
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
          : boxLabel(els[0]!, own) ||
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
          options: [...(el as unknown as HTMLSelectElement).options]
            .filter((o) => o.value !== '' && !PLACEHOLDER.test(o.text.trim()))
            .map((o) => clean(o.text)),
        });
      else if (el.tagName === 'BUTTON') {
        // a menu in the site's header (language, account) is not a question
        if (el.closest('header,nav,[role=banner]') || !label) continue;
        push([el], 'select', 'menu', label);
      } else if (type === 'file') push([el], 'file', 'file', fileLabel(label));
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

  /** The words of the question a Google Forms control sits in. */
  function googleQuestion(el: El): string {
    return text(el.closest('[role=listitem]')?.querySelector('[role=heading]'));
  }

  function errors() {
    const out: string[] = [];
    for (const e of all(
      '[role=alert],[aria-live=assertive],[class*=error-message],[class*=errorMessage],[class*=helper-text--error],[data-automation-id*=error i]',
      scope(),
    )) {
      const t = visible(e) ? text(e) : '';
      if (t && t.length < 300 && !out.includes(t)) out.push(t);
    }
    return out.slice(0, 12);
  }

  let keyAt = 0;
  addEventListener('keydown', (e) => e.isTrusted && (keyAt = Date.now()), true);
  /** The words a login or sign-up page stands on. */
  function login(): LoginPage | null {
    const pass = all('input[type=password]').filter(visible);
    if (!pass.length) return null;
    const box = pass[0]!.closest('form') ?? pass[0]!.closest('section,main,[role=main]') ?? document.body;
    const words = `${all('h1,h2,h3').filter(visible).map(text).join(' ')} ${text(box).slice(0, 400)}`;
    const signup =
      pass.length > 1 ||
      (/create (an |your )?account|sign up|register/i.test(words) &&
        !buttons(false).some((b) => b.kind === 'signin'));
    return { signup, passwords: pass.length };
  }

  function read(): HandPage {
    const fs = fields();
    const who = login();
    const passwords = who?.passwords ?? 0;
    const real = fs.filter((f) => f.type !== 'checkbox').length;
    const bs = buttons(real >= 1 && !passwords);
    const has = (k: HandButton['kind']) => bs.some((b) => b.kind === k);
    const body = clean(document.body?.innerText);
    const low = body.toLowerCase();
    const captcha = all('iframe').some((f) => {
      const r = f.getBoundingClientRect();
      return (
        /captcha|challenge|turnstile/i.test((f as unknown as HTMLIFrameElement).src) &&
        r.width > 250 &&
        r.height > 250 &&
        visible(f)
      );
    });
    let kind: HandPage['kind'] = 'other';
    if (
      /linkedin\.com$/.test(location.hostname) &&
      (/\/checkpoint\//.test(location.pathname) ||
        /unusual activity|temporarily restricted|let.s do a quick security check/i.test(low))
    )
      kind = 'warning';
    else if (
      /linkedin\.com$/.test(location.hostname) &&
      /^\/(authwall|login|uas|signup)/.test(location.pathname)
    )
      kind = 'login';
    else if (
      /(thank(s| you) for (applying|your (application|interest))|application (has been |was |is )?(successfully )?(received|submitted|sent)|your response has been recorded|received your application|successfully (applied|submitted)|you('ve| have) (already )?applied)/.test(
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
    else if (who) kind = who.signup ? 'signup' : 'login';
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
    const heads = all('h1,h2,h3', scope()).filter(visible).map(text).slice(0, 8);
    return {
      url: location.href,
      title: document.title.replace(MARK, ''),
      kind,
      step,
      heads,
      fields: fs,
      buttons: [...bs, ...foot].map(({ kind, text: t, off, id, n }) => ({ kind, text: t, off, id, n })),
      login: who,
      text: body.slice(0, 20_000),
      typing: document.hasFocus() && Date.now() - keyAt < 8000,
      errors: errors(),
      hidden: document.visibilityState === 'hidden',
      busy: all('[aria-busy=true],[data-automation-id=loading]').some(visible),
      size: body.length,
    };
  }

  // ---------------------------------------------------------------- doing
  const get = (id: string): El[] | null => {
    const els = found.get(id);
    return els?.[0]?.isConnected ? els : null;
  };
  function click(el: HTMLElement) {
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
  function setText(el: El, value: string, leave = true) {
    // a tab in the background gets no focus events at all, and many forms keep a value only when its field is left
    const front = document.hasFocus();
    const said = (...names: string[]) =>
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
        (el as Element) instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement
          : (el as Element) instanceof HTMLSelectElement
            ? HTMLSelectElement
            : HTMLInputElement;
      Object.getOwnPropertyDescriptor(P.prototype, 'value')!.set!.call(el, value);
    }
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }),
    );
    if (!leave) return;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    if (!front) said('blur', 'focusout');
  }
  function key(el: El, k: string, code: number) {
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
  function set(id: string, value: string | string[]): string {
    const els = get(id);
    if (!els) return 'gone';
    const el = els[0]!;
    const type = el.getAttribute('type');
    if (
      type === 'radio' ||
      type === 'checkbox' ||
      /^(radio|checkbox)$/.test(el.getAttribute('role') ?? '') ||
      el.hasAttribute('aria-pressed')
    ) {
      const wants = Array.isArray(value) ? value : [value];
      for (const w of wants) {
        const hit = els.length === 1 ? el : els.find((e) => optionLabel(e) === w);
        if (!hit) return 'no such option';
        if (on(hit)) continue;
        // a drawn choice may listen only to the real one hidden in it (Workable)
        const inner =
          hit.tagName === 'INPUT' ? null : hit.querySelector<El>('input[type=radio],input[type=checkbox]');
        (inner ?? hit).click();
        if (inner?.checked) continue;
        // a pressed button may be redrawn a moment later: a second press could undo the first
        if (!on(hit) && !hit.hasAttribute('aria-pressed')) (hit.labels?.[0] ?? hit.parentElement)?.click();
      }
      return '';
    }
    if (Array.isArray(value)) return 'one answer only';
    if (el.tagName === 'SELECT') {
      const o = [...(el as unknown as HTMLSelectElement).options].find((x) => clean(x.text) === value);
      if (!o) return 'no such option';
      setText(el, o.value);
      return '';
    }
    if ((el.maxLength ?? 0) > 0 && value.length > el.maxLength!) return `longer than ${el.maxLength}`;
    setText(el, value);
    return '';
  }
  function file(id: string, f: { name: string; type: string; b64: string }): string {
    const el = get(id)?.[0] as HTMLInputElement | undefined;
    if (!el) return 'gone';
    const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], f.name, { type: f.type }));
    el.files = dt.files;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return el.files?.length === 1 ? '' : 'the page refused the file';
  }

  /** Is this file's name on the page? Many forms swap the upload box for the name once they have it. */
  const shows = (name: string) => (document.body?.innerText ?? '').includes(name);

  /** Opens a dropdown. */
  function open(id: string): string {
    const el = get(id)?.[0];
    if (!el) return 'gone';
    if (el.getAttribute('role') === 'listbox') {
      click(el.querySelector<HTMLElement>('[role=option][aria-selected=true]') ?? el);
      return '';
    }
    if (el.getAttribute('aria-expanded') !== 'true') click(el);
    return '';
  }
  function optionEls(id: string): El[] {
    const el = get(id)?.[0];
    if (!el) return [];
    if (el.getAttribute('role') === 'listbox')
      return [...el.querySelectorAll<El>('[role=option]')].filter(
        (o) => o.getAttribute('data-value') && visible(o),
      );
    const own = (el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '')
      .split(/\s+/)
      .flatMap((i) => (i && document.getElementById(i)) || []);
    const roots = own.length ? own : all('[role=listbox]').filter(visible);
    let opts = roots.flatMap((r) => [
      ...r.querySelectorAll<El>('[role=option],[data-automation-id=promptOption]'),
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
  const options = (id: string) => optionEls(id).slice(0, 400).map(text);
  function type(id: string, q: string): string {
    const el = get(id)?.[0];
    if (!el) return 'gone';
    if (el.tagName === 'BUTTON') return 'not a box to type in';
    setText(el, q, false);
    // some lists search only when they hear a key (Lever)
    const last = q.slice(-1);
    if (last) key(el, last, last.toUpperCase().charCodeAt(0));
    return '';
  }
  /** What a plain text box suggests under itself (Lever's and Google's place lists): only its own box is looked at. */
  function nearEls(id: string): HTMLElement[] {
    const el = get(id)?.[0];
    if (!el) return [];
    const own = el.closest('li,label,fieldset,[class*=field],[class*=question]') ?? el.parentElement!;
    return [
      ...own.querySelectorAll<HTMLElement>(
        '[class*=dropdown-result] > *,[class*=suggestion] > *,[role=option]',
      ),
      ...document.querySelectorAll<HTMLElement>('.pac-item'),
    ].filter((e) => visible(e) && !!text(e) && text(e).length < 200);
  }
  /** null: this box has no list of its own to wait for */
  function near(id: string): string[] | null {
    const el = get(id)?.[0];
    const own = el?.closest('li,label,fieldset,[class*=field],[class*=question]') ?? el?.parentElement;
    if (
      !own?.querySelector('[class*=dropdown],[class*=suggestion]') &&
      !document.querySelector('.pac-container')
    )
      return null;
    return nearEls(id).slice(0, 40).map(text);
  }
  function pickNear(id: string, label: string): string {
    const o = nearEls(id).find((e) => text(e) === label);
    if (!o) return 'no such option';
    click(o);
    return '';
  }
  function enter(id: string) {
    const el = get(id)?.[0];
    if (el) key(el, 'Enter', 13); // made by script, so it cannot send the form as a real Enter could
  }
  function pick(id: string, label: string): string {
    const o = optionEls(id).find((e) => text(e) === label);
    if (!o) return 'no such option';
    click(o.querySelector<HTMLElement>('[data-automation-id=promptLeafNode],input[type=radio]') ?? o);
    return '';
  }
  function close(id: string) {
    const el = get(id)?.[0];
    if (!el) return;
    key(el, 'Escape', 27);
    el.blur();
  }
  function rect(id: string, label?: string) {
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
  const guard = (on: boolean) => void (guarding = on);
  /** Clicks a button of this kind. Its words are read again at this moment: Workday's Next becomes Submit in place. */
  function press(kind: string): string {
    if (!['next', 'apply', 'manual', 'signin', 'create', 'verify'].includes(kind))
      return 'refused: not a button ORVYN presses';
    const inForm = kind === 'next';
    const b = byKind(inForm)[kind as HandButton['kind']];
    if (!b) return 'no such button';
    if (b.off) return 'the button is off';
    if (kind === 'next' && (SUBMIT.test(wordsOf(b.el)) || kindOf(b.el, true) !== 'next'))
      return 'refused: this would submit';
    if (kind === 'apply' && fields().filter((f) => f.type !== 'checkbox').length > 1 && scope() !== document)
      return 'refused: there is a form here';
    return go(b.el, kind !== 'apply' && kind !== 'manual');
  }
  function go(el: El, sends: boolean): string {
    allowed = sends;
    try {
      const a = el as unknown as HTMLAnchorElement;
      if (el.tagName === 'A' && a.target === '_blank' && /^https?:/.test(a.href)) return `go ${a.href}`;
      click(el);
    } finally {
      allowed = false;
    }
    return '';
  }

  /** The one way to send: this button, with exactly these words, once. */
  function send(words: string): string {
    const b = byKind(true).submit ?? null;
    if (!b || !words || b.text !== words) return 'the Submit button is not the one that was read';
    if (b.n !== 1) return 'there is more than one Submit';
    if (b.off) return 'the Submit button is off';
    allowed = true;
    try {
      click(b.el);
    } finally {
      // a page may send after its own check of the fields: my hand stays off it, its own submit is let through
      guarding = false;
      allowed = false;
    }
    return '';
  }

  /** The visible buttons and links by number, for a page nobody wrote a rule for. */
  let numbered: { el: El; text: string }[] = [];
  function links(): { n: number; text: string }[] {
    numbered = [];
    const seen = new Set<string>();
    for (const el of all('button,[role=button],a[href]', scope())) {
      const t = wordsOf(el);
      if (!visible(el) || !t || t.length > 60 || seen.has(t) || el.closest('header,nav,footer')) continue;
      seen.add(t);
      numbered.push({ el, text: t });
      if (numbered.length >= 60) break;
    }
    return numbered.map((x, n) => ({ n, text: x.text }));
  }
  function choose(n: number, words: string): string {
    const x = numbered[n];
    if (!x?.el.isConnected || wordsOf(x.el) !== words) return 'the page changed';
    if (SUBMIT.test(words) && !/^apply/i.test(words)) return 'refused: this could send';
    return go(x.el, false);
  }

  /** My name and password, from the Vault, typed only into a page of the host they belong to. */
  function sign(host: string, user: string, password: string): string {
    if (location.hostname !== host || window.top !== window) return 'not the page this login is for';
    const pass = all('input[type=password]').filter(visible);
    if (!pass.length) return 'no password box here';
    const box = pass[0]!.closest('form') ?? document;
    const name = [...box.querySelectorAll<El>('input')].filter(
      (i) =>
        visible(i) &&
        /^(text|email|tel|)$/.test(i.getAttribute('type') ?? '') &&
        /user|e-?mail|login|account/i.test(`${i.name} ${i.id} ${i.autocomplete} ${auto(i)} ${labelOf(i)}`),
    );
    for (const n of name) if (n.value !== user) setText(n, user);
    for (const p of pass) setText(p, password);
    return '';
  }
  /** A code from my mail, into the one box that asks for it. */
  function code(c: string): string {
    const box = all('input').filter(
      (i) => visible(i) && /^(text|number|tel|)$/.test(i.getAttribute('type') ?? '') && !i.disabled,
    );
    const named = box.filter((i) =>
      /code|otp|pin|token|one-time/i.test(`${i.name} ${i.id} ${i.autocomplete} ${labelOf(i)}`),
    );
    if (box.length === c.length && box.every((i) => i.maxLength === 1)) {
      box.forEach((i, k) => setText(i, c[k]!));
      return '';
    }
    const one = named.length === 1 ? named[0] : box.length === 1 ? box[0] : null;
    if (!one) return 'no box for the code';
    setText(one, c);
    return '';
  }
  function mark(sign: string) {
    const bare = document.title.replace(MARK, '');
    document.title = sign ? `${sign} ${bare}` : bare;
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

  g.__orvynHand = {
    read,
    set,
    file,
    shows,
    open,
    options,
    type,
    enter,
    pick,
    near,
    pickNear,
    close,
    rect,
    press,
    send,
    links,
    choose,
    sign,
    code,
    mark,
    guard,
    banners,
  };
})();
