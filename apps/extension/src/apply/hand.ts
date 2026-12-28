import type { Aim, Field, HandApi, HandButton, HandPage, LoginPage, Thing } from './hand.types';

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
  /** The inside of a component, the closed ones too: Chrome shows those to extensions. */
  const shadow = (el: HTMLElement): ShadowRoot | null => {
    if (el.shadowRoot) return el.shadowRoot;
    if (!el.tagName.includes('-')) return null;
    try {
      return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? null;
    } catch {
      return null;
    }
  };
  function all(sel: string, root: ParentNode = document): El[] {
    const out = [...root.querySelectorAll<El>(sel)];
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const inner = shadow(el);
      if (inner) out.push(...all(sel, inner));
    }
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
  const CONTROL =
    'input:not([type=hidden]),select,textarea,[role=combobox],[role=listbox],[role=radio],button[aria-haspopup=listbox]';
  /** Other questions in the same box: then the box's heading is not this one's label. */
  const others = (n: Element, el: El) =>
    [...n.querySelectorAll<El>(CONTROL)].some(
      (x) =>
        x !== el &&
        !x.contains(el) &&
        !el.contains(x) &&
        !(x.name && x.name === el.name) &&
        x.closest('[role=radiogroup],[role=group],fieldset') !==
          (el.closest('[role=radiogroup],[role=group]') ?? el) &&
        visible(x),
    );
  /** The words that stand right before a control, in the largest box that holds no other question. */
  function nearText(el: El): string {
    let n: Element = el;
    for (let i = 0; i < 8; i++) {
      const up = n.parentElement;
      if (!up || up === document.body || others(up, el)) break;
      n = up;
    }
    if (n === el) return '';
    const walk = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    const words: string[] = [];
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (el.contains(t) || !(el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING)) break;
      const p = t.parentElement;
      // what an empty list shows ("Select…") is not part of the question
      if (p?.closest('[class*=placeholder i],[aria-live]')) continue;
      if (p && !/^(STYLE|SCRIPT)$/.test(p.tagName) && visible(p) && t.textContent!.trim())
        words.push(t.textContent!.trim());
    }
    const all = words.join(' ').replace(/\s+/g, ' ').trim();
    return all.length < 400 ? all : '';
  }
  function boxLabel(el: El, own: Element[] = []) {
    const near = nearText(el);
    const nearLabel = clean(near).length > 1 && !UPLOAD.test(clean(near)) ? clean(near) : '';
    for (let n: HTMLElement | null = el.parentElement, i = 0; n && i < 7; i++, n = n.parentElement) {
      const isBox =
        n.tagName === 'FIELDSET' ||
        /^(group|radiogroup)$/.test(n.getAttribute('role') ?? '') ||
        BOX.test(String(n.className)) ||
        /^formfield/.test(auto(n));
      if (!isBox) continue;
      const by = byIds(n, 'aria-labelledby');
      if (by) return by;
      if (nearLabel && others(n, el)) return nearLabel;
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
    return nearLabel;
  }
  const BARE = /^(amount|value|number|date|from|to|min(imum)?|max(imum)?|currency|period|text|other)$/i;
  /** The last label before a control in the boxes around it, not further than its own row. */
  function rowLabel(el: El): string {
    for (let n = el.parentElement, i = 0; n && i < 5; i++, n = n.parentElement) {
      const before = [...n.querySelectorAll<HTMLElement>('legend,label,[class*=label i]')].filter(
        (l) =>
          !l.contains(el) &&
          l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
          visible(l) &&
          text(l) &&
          !BARE.test(text(l)),
      );
      if (before.length) return before.length < 3 ? text(before.at(-1)) : '';
    }
    return '';
  }
  const KNOWN: Record<string, string> = {
    'given-name': 'First name',
    'family-name': 'Last name',
    name: 'Full name',
    email: 'Email',
    tel: 'Phone number',
    'tel-national': 'Phone number',
    'address-line1': 'Address line 1',
    'postal-code': 'Postcode',
    'address-level2': 'City',
    'country-name': 'Country',
    organization: 'Current company',
  };
  /** What the box itself says it is for, when no words stand by it. */
  const known = (el: El) =>
    KNOWN[(el.getAttribute('autocomplete') ?? '').trim().split(/\s+/).at(-1) ?? ''] ??
    (el.tagName === 'INPUT' ? (KNOWN[el.type ?? ''] ?? '') : '');
  function labelOf(el: El): string {
    const by = byIds(el, 'aria-labelledby');
    if (by) return by;
    const l = clean([...(el.labels ?? [])].map(text).join(' '));
    if (l && !UPLOAD.test(l)) return l;
    const isMenu = el.tagName === 'BUTTON';
    const aria = clean(el.getAttribute('aria-label'));
    const box = boxLabel(el, [...(el.labels ?? [])]);
    // a menu button's own name holds its value ("Country India Required"): the box says it better
    // "Amount" next to a currency: the question stands over the row
    const bare = [aria || box || clean(el.placeholder)].find((x) => BARE.test(x));
    const over = bare && rowLabel(el);
    if (over && norm(over) !== norm(bare)) return `${over} — ${bare}`;
    return isMenu || el.type === 'file'
      ? box || aria || clean((el.name || el.id || '').replace(/[-_]+/g, ' '))
      : aria || box || clean(el.placeholder) || known(el) || clean(el.name);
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
    (/^(true|false|on|off|yes|1|0|)$/i.test(clean(el.value)) ? besides(el) : '') ||
    clean(el.value);
  /** The words around a tick that is tied to no label. */
  const besides = (el: El): string => {
    for (let n = el.parentElement, i = 0; n && i < 5 && !others(n, el); i++, n = n.parentElement) {
      const t = text(n);
      if (t) return t.length < 900 ? t : '';
    }
    return '';
  };
  function required(el: El, label: string): boolean {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/\brequired\b/i.test(el.getAttribute('aria-label') ?? '')) return true;
    const raw = [...(el.labels ?? [])].map((l) => l.textContent).join(' ');
    if (/[*✱]/.test(raw)) return true;
    if (/[*✱]\s*$|\(required\)\s*$/i.test(nearText(el))) return true;
    // the star drawn by the page's style, on the words right before the control (Pinpoint)
    for (let n = el.parentElement, i = 0; n && i < 7 && !others(n, el); i++, n = n.parentElement)
      for (const l of n.querySelectorAll<HTMLElement>('label,legend,[class*=label i]'))
        if (
          !l.contains(el) &&
          l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
          (/(^|[\s_-])(is-?)?required(\s|$)/i.test(String(l.className)) ||
            /[*✱]/.test(getComputedStyle(l, '::after').content + getComputedStyle(l, '::before').content))
        )
          return true;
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
  const SUBMIT =
    /^(submit|send|finish|complete)\b|\bsubmit\b|^(apply|apply now|send application|apply for (this|the) (job|role|position))$/i;
  /** the same in the languages of the sites I use */
  const SUBMIT_ELSEWHERE =
    /^(jetzt )?(bewerbung )?(absenden|abschicken|einreichen|senden)$|bewerbung (ab)?(senden|schicken)|^(envoyer|soumettre|postuler)\b|^(enviar|solicitar|postularme?)\b|^(invia|candidati)\b|^(verstuur|versturen|verzenden|solliciteer)\b|^(skicka|ansök)\b|^(wyślij|aplikuj)\b|^(送信|応募|提交|投递)/i;
  /** these only send where a form is and nothing better is there */
  const WEAK =
    /^(done|confirm|save|ok|okay|go|register|confirm (and|&) (send|submit|apply)|i'?m interested)$/i;
  const NEXT =
    /^(next|continue|save (and|&) (continue|next)|proceed|next step|go to next|weiter|suivant|continuer|siguiente|continuar|volgende|avanti|nästa|dalej|次へ|下一步|review( (my |your )?application)?)( |$|:|→|›|»)/i;
  const NOT_THIS =
    /newsletter|job alert|subscribe|search|feedback|report|coupon|cookie|comment|refer a|login|log in|sign in/i;
  const wordsOf = (b: El) => clean(b.innerText || b.value || b.getAttribute('aria-label') || b.title);
  /** Words, or what stands in for them on a button that is only a picture. */
  const nameOf = (b: El) =>
    wordsOf(b) ||
    clean(
      b.querySelector('title')?.textContent ||
        b.querySelector('img')?.getAttribute('alt') ||
        b.querySelector('[aria-label]')?.getAttribute('aria-label'),
    ) ||
    '(a button without words)';
  const sendsBy = (b: El) =>
    [wordsOf(b), clean(b.getAttribute('aria-label')), clean(b.title), clean(b.value)].some(
      (t) => SUBMIT.test(t) || SUBMIT_ELSEWHERE.test(t),
    );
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
      // any hint of sending wins over Next, in the words shown or the ones only a reader hears
      if (sendsBy(b)) return 'submit';
      if (NEXT.test(t)) return 'next';
      return null;
    }
    return /^(easy )?apply( (now|for (this|the) (job|role|position|opening)|here|online|on company (web)?site|to (this )?(job|position|role)|today))?( ?[→›»↗])?$|^((start|begin) (your |the |my )?application|i'?m interested|apply on .{2,40}|(jetzt |hier |online )?bewerben|postuler( .{2,30})?|solliciteer( .{2,30})?|aplicar( .{2,30})?|inscribirme|candidati( ora)?|ansök( .{2,20})?|aplikuj( .{2,20})?|応募する|立即申请)$/i.test(
      t,
    )
      ? 'apply'
      : null;
  }
  type Found = HandButton & { el: El; n: number };
  function byKind(inForm: boolean) {
    const best: Partial<Record<HandButton['kind'], Found>> = {};
    const from = scope();
    for (const b of all('button,input[type=submit],[role=button],a', from)) {
      if (!visible(b)) continue;
      const kind = kindOf(b, inForm);
      if (!kind || kind === 'submit') continue;
      // the pages of a list are not the pages of a form
      if (
        kind === 'next' &&
        (b.closest('nav,[class*=paginat i],[aria-label*=paginat i]') || (b.tagName === 'A' && leaves(b)))
      )
        continue;
      const off = b.disabled || b.getAttribute('aria-disabled') === 'true';
      // the last one: the foot of the form
      best[kind] = { kind, text: wordsOf(b), off, el: b, id: idOf([b]), n: (best[kind]?.n ?? 0) + 1 };
    }
    if (inForm) {
      const s = submitOf(from);
      if (s) best.submit = s;
    }
    return best;
  }
  /** A link that goes to another page by itself, not one that stands in for a button. */
  const leaves = (b: El) => {
    const href = b.getAttribute('href') ?? '';
    return !!href && !/^(#|javascript:)/i.test(href);
  };
  /** pointed out by the pilot */
  let marked: El | null = null;
  /** The form that was filled: the one most of its fields are in. */
  function mainForm(from: ParentNode): { form: HTMLFormElement | null; last: El | null } {
    const own = all('input,select,textarea,[role=combobox]', from).filter(
      (e) =>
        !SKIP.has((e.getAttribute('type') ?? '').toLowerCase()) &&
        (visible(e) || e.getAttribute('type') === 'file'),
    );
    const n = new Map<HTMLFormElement, number>();
    for (const e of own) {
      const f = e.closest('form');
      if (f) n.set(f, (n.get(f) ?? 0) + 1);
    }
    const form = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return { form, last: (form ? own.filter((e) => e.closest('form') === form) : own).at(-1) ?? null };
  }
  /** Every button is weighed: its words, its type, whose form it is in, where it stands. The best is Submit, or none is. */
  function submitOf(from: ParentNode): Found | null {
    const made = (el: El, n: number, guess: boolean): Found => ({
      kind: 'submit',
      text: nameOf(el).slice(0, 80),
      off: el.disabled || el.getAttribute('aria-disabled') === 'true',
      el,
      id: idOf([el]),
      n,
      guess,
    });
    if (marked?.isConnected && visible(marked)) return made(marked, 1, !SUBMIT.test(nameOf(marked)));
    marked = null;
    const { form, last } = mainForm(from);
    const hits: { el: El; words: string; score: number; strong: boolean }[] = [];
    const seen = new Set<El>();
    const weigh = (b: El, drawn: boolean) => {
      if (seen.has(b) || !visible(b)) return;
      seen.add(b);
      const words = wordsOf(b);
      const strong = sendsBy(b);
      if (words.length > 60 || (!strong && NEXT.test(words)) || NOT_THIS.test(words)) return;
      const own = b.closest('form');
      const sends = !drawn && b.tagName !== 'A' && b.type === 'submit' && !!own;
      if (!strong && !(sends && own === form && (!words || WEAK.test(words)))) return;
      let score = strong ? 5 : 1;
      if (/\b(application|apply|bewerbung)\b/i.test(words)) score += 1;
      if (sends) score += 2;
      if (form && own === form) score += 3;
      else if (own && own !== form && own.querySelector('input:not([type=hidden]),textarea')) score -= 6;
      if (last) score += last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 2 : -1;
      if (b.tagName === 'A' && leaves(b)) score -= 5;
      if (b.closest('header,nav')) score -= 3;
      if (score >= 4) hits.push({ el: b, words, score, strong });
    };
    for (const b of all('button,input[type=submit],input[type=image],[role=button],a', from)) weigh(b, false);
    // a drawn button: a plain element with exactly such words that shows a hand
    if (!hits.length)
      for (const b of all('div,span,li,p', from)) {
        if (b.childElementCount > 3) continue;
        const words = wordsOf(b);
        if (
          words.length < 30 &&
          (SUBMIT.test(words) || SUBMIT_ELSEWHERE.test(words)) &&
          getComputedStyle(b).cursor === 'pointer'
        )
          weigh(b, true);
      }
    if (!hits.length) return null;
    const top = Math.max(...hits.map((h) => h.score));
    const best = hits.filter((h) => h.score === top).at(-1)!;
    // the same button twice, at the top and at the foot, is one; two different ones that weigh the same are a question
    const rivals = new Set(hits.filter((h) => h.strong && h.score >= top - 1).map((h) => norm(h.words)));
    return made(best.el, best.strong ? Math.max(1, rivals.size) : 1, !best.strong);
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
  /** A newsletter, a job alert, the site's search: not part of any application. */
  const ASIDE =
    /newsletter|subscribe|stay (up to date|in the loop|informed)|job alerts?|get (notified|updates|industry)|insights and updates|sign up for (updates|news)/i;
  function aside(el: El): boolean {
    if (el.closest('[class*=chat i],[id*=chat i],[class*=cookie i],[id*=cookie i],#cc-main,[id*=onetrust i]'))
      return true;
    if (el.closest('[role=search],footer,[role=contentinfo]'))
      return !el.closest('form')?.querySelector('input[type=file]');
    const box = el.closest('form') ?? el.closest('section,aside');
    if (!box || box.querySelector('input[type=file]')) return false;
    if (box.querySelectorAll('input:not([type=hidden]),select,textarea').length > 3) return false;
    const near = `${text(box).slice(0, 500)} ${text(box.previousElementSibling).slice(0, 200)} ${el.getAttribute('aria-label') ?? ''}`;
    return ASIDE.test(near);
  }
  /** Fields that ask about a person, not the filters of a list of jobs. */
  const ABOUT_ME =
    /\b(name|e-?mail|phone|mobile|linkedin|github|resume|résumé|cv|cover letter|salary|notice|authori[sz]|sponsor|vorname|nachname|nom|prénom|nombre|correo|telefon|téléphone)\b/i;
  const isForm = (fs: Field[]) =>
    fs.some((f) => f.required || f.type === 'file' || ABOUT_ME.test(f.label)) ||
    scope() !== document ||
    !!all('[data-automation-id=progressBarActiveStep],[aria-current=step]').find(visible) ||
    fs.some((f) => ['radio', 'multi', 'textarea'].includes(f.type));
  /** A box only a program would fill in: whoever does is taken for a robot. */
  const trap = (el: El) =>
    /honey[-_ ]?pot|hp-field|do[-_ ]?not[-_ ]?fill|beecatcher|leave (this )?(field )?(empty|blank)/i.test(
      `${el.className} ${el.id} ${el.name ?? ''} ${auto(el)} ${el.getAttribute('for') ?? ''} ${el.getAttribute('aria-label') ?? ''} ${text(el.labels?.[0])} ${el.tagName === 'LABEL' ? text(el) : ''}`,
    );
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
      if (aside(el)) continue;
      if (type !== 'file' && el.closest('[aria-hidden=true]')) continue;
      if (trap(el)) continue;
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
      // the country code before a phone number is often called "Search" or nothing
      const label =
        (el.tagName === 'SELECT' || role === 'combobox') && /^\+\d{1,3}\b/.test(chosenIn(el))
          ? 'Country phone code'
          : labelOf(el);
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
    const broke = /(something went wrong|an (unexpected )?error (has )?occurred)[^\n]{0,80}/i.exec(
      document.body?.innerText ?? '',
    )?.[0];
    if (broke && !out.some((t) => t.includes(broke))) out.push(clean(broke));
    return out.slice(0, 12);
  }

  let keyAt = 0;
  let quiet = 0;
  const hush = (ms: number) => void (quiet = Date.now() + ms);
  addEventListener('keydown', (e) => e.isTrusted && Date.now() > quiet && (keyAt = Date.now()), true);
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
    // a chat's hidden upload box beside "Apply now" is a job page, not a form whose last button is "Apply now"
    const words = Object.values(byKind(true)).map((b) => b.text);
    const posting =
      fs.every((f) => f.type === 'file' || f.type === 'checkbox') &&
      words.some((w) => /^apply\b/i.test(w)) &&
      !words.some((w) => !/^apply\b/i.test(w));
    const real = isForm(fs) && !posting ? fs.filter((f) => f.type !== 'checkbox').length : 0;
    const bs = buttons(real >= 1 && !passwords);
    const has = (k: HandButton['kind']) => bs.some((b) => b.kind === k);
    const body = clean(document.body?.innerText);
    const low = body.toLowerCase();
    /** Said as a fact, not "once your application is received" or "until the position is filled". */
    const says = (re: RegExp) =>
      [...low.matchAll(new RegExp(re.source, 'g'))].some(
        (m) =>
          !/\b(once|after|when|if|before|until|till|unless|as soon as|whether|sobald|wenn|nachdem)\b[^.!?]{0,60}$/.test(
            low.slice(Math.max(0, m.index - 80), m.index),
          ),
      );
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
      says(
        /(thank(s| you) for (applying|your application)|(application|bewerbung|candidature|solicitud) (has been |have been |was |is |wurde |a été |ha sido )?(successfully |erfolgreich |bien )?(received|submitted|sent|gesendet|übermittelt|envoyée|enviada)|we('ve| have) (received|got) your application|application complete|vielen dank für (deine|ihre) bewerbung|merci (pour|d'avoir)|your response has been recorded|received your application|successfully (applied|submitted)|you('ve| have) (already )?applied)/,
      ) &&
      !has('apply') &&
      real < 2
    )
      kind = 'done';
    else if (
      says(
        /(no longer (accepting|available|open|active|online)|(position|job|role|vacancy|ad) (has |was |is )?(already )?(been )?(filled|closed|expired)|nicht mehr (verfügbar|online|aktiv)|n.est plus disponible|ya no está disponible|job (posting )?(is )?(not found|closed|expired)|page (you are looking for )?(not found|doesn.t exist))/,
      ) &&
      !has('apply') &&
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
    // a "Log in" somewhere on a long page is not what the page is about
    else if ((has('google') || has('signin')) && body.length < 2500) kind = 'login';
    else if (has('submit') || has('next')) kind = 'form';
    // a last page that only shows what was typed has no fields, just Submit
    const foot =
      kind === 'other' || kind === 'job'
        ? buttons(true).filter((b) => b.kind === 'submit' && !b.guess && /submit|send/i.test(b.text))
        : [];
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
      buttons: [...bs, ...foot].map(({ kind, text: t, off, id, n, guess }) => ({
        kind,
        text: t,
        off,
        id,
        n,
        ...(guess ? { guess } : {}),
      })),
      login: who,
      text: body.slice(0, 20_000),
      typing: document.hasFocus() && Date.now() - keyAt < 8000,
      errors: errors(),
      hidden: document.visibilityState === 'hidden',
      // a check that the visitor is human which has not passed yet (Turnstile keeps Submit off until then)
      guarded: all('[name=cf-turnstile-response],[name=h-captcha-response],[name=frc-captcha-response]').some(
        (e) => !e.value,
      ),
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
    // lists that do not say what they are (older react-select)
    if (!opts.length)
      opts = all('[class*=__option],[class*="-option"]').filter(
        (o) => !o.querySelector('[class*=__option],[class*="-option"]') && o.closest('[class*=menu]'),
      );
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
  /** The entries of a list that hangs right under a box, wherever the page keeps it. */
  function under(el: El): HTMLElement[] {
    const r = el.getBoundingClientRect();
    return all(
      '[role=option],[role=menuitem],[class*=option i],[class*=suggest i] li,[role=listbox] li',
    ).filter((o) => {
      const b = o.getBoundingClientRect();
      const t = text(o);
      return (
        visible(o) &&
        t.length > 1 &&
        t.length < 200 &&
        !o.querySelector('[role=option],[class*=option i]') &&
        b.top >= r.bottom - 4 &&
        b.top < r.bottom + 420 &&
        b.left < r.right &&
        b.right > r.left
      );
    });
  }
  /** What a plain text box suggests under itself (Lever's and Google's place lists): only its own box is looked at. */
  function nearEls(id: string): HTMLElement[] {
    const el = get(id)?.[0];
    if (!el) return [];
    const own = el.closest('li,label,fieldset,[class*=field],[class*=question]') ?? el.parentElement!;
    const near = [
      ...own.querySelectorAll<HTMLElement>(
        '[class*=dropdown-result] > *,[class*=suggestion] > *,[role=option]',
      ),
      ...document.querySelectorAll<HTMLElement>('.pac-item'),
    ].filter((e) => visible(e) && !!text(e) && text(e).length < 200);
    // drawn elsewhere on the page, right under the box
    return near.length ? near : under(el);
  }
  /** null: this box has no list of its own to wait for */
  function near(id: string): string[] | null {
    const el = get(id)?.[0];
    const own = el?.closest('li,label,fieldset,[class*=field],[class*=question]') ?? el?.parentElement;
    const now = nearEls(id);
    if (now.length) return now.slice(0, 40).map(text);
    if (
      !el?.hasAttribute('aria-autocomplete') &&
      !own?.querySelector('[class*=dropdown],[class*=suggestion]') &&
      !document.querySelector('.pac-container')
    )
      return null;
    return [];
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
  function wanted(kind: string): { b?: Found; no?: string } {
    if (!['next', 'apply', 'manual', 'signin', 'create', 'verify'].includes(kind))
      return { no: 'refused: not a button ORVYN presses' };
    const b = byKind(kind === 'next')[kind as HandButton['kind']];
    if (!b) return { no: 'no such button' };
    if (b.off) return { no: 'the button is off' };
    if (kind === 'next' && kindOf(b.el, true) !== 'next') return { no: 'refused: this would submit' };
    if (kind === 'apply' && fields().filter((f) => f.type !== 'checkbox').length > 1 && scope() !== document)
      return { no: 'refused: there is a form here' };
    return { b };
  }
  function press(kind: string): string {
    const { b, no } = wanted(kind);
    return b ? go(b.el, kind !== 'apply' && kind !== 'manual') : no!;
  }
  const NOWHERE: Aim = { x: 0, y: 0, hit: false };
  /** The middle of it, in this frame's view, and whether it is really this that lies there. */
  function point(el: El): Aim {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    let at = document.elementFromPoint(x, y) as HTMLElement | null;
    for (let i = 0; at && i < 10; i++) {
      const inner = shadow(at)?.elementFromPoint(x, y) as HTMLElement | null | undefined;
      if (!inner || inner === at) break;
      at = inner;
    }
    const label = el.labels?.[0];
    const hit = !!at && (el.contains(at) || at.contains(el) || !!label?.contains(at));
    // an ancestor that covers half the page is no hit
    const big = !!at && at !== el && at.contains(el) && !el.contains(at) && at.childElementCount > 6;
    const link = el.closest('a');
    const go = link?.target === '_blank' && /^https?:/.test(link.href) ? { go: link.href } : {};
    return { x, y, hit: hit && !big && r.width > 1 && r.height > 1, ...go };
  }
  function aim(kind: string): Aim {
    const { b, no } = wanted(kind);
    if (!b) return { ...NOWHERE, no };
    allowed = kind !== 'apply' && kind !== 'manual';
    return point(b.el);
  }
  const arm = (on: boolean) => void (allowed = on);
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
  function theOne(words: string): { b?: Found; no?: string } {
    const b = submitOf(scope());
    if (!b || !words || b.text !== words) return { no: 'the Submit button is not the one that was read' };
    if (b.n !== 1) return { no: 'there is more than one Submit' };
    if (b.off) return { no: 'the Submit button is off' };
    return { b };
  }
  function send(words: string): string {
    const { b, no } = theOne(words);
    if (!b) return no!;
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
  function aimSend(words: string): Aim {
    const { b, no } = theOne(words);
    if (!b) return { ...NOWHERE, no };
    const at = point(b.el);
    if (at.hit) guarding = false;
    return at;
  }

  // ---------------------------------------------------------------- for the pilot: everything one could press, by number
  let things: El[] = [];
  const PRESS =
    'button,a[href],input,select,textarea,summary,label,[role=button],[role=link],[role=combobox],[role=option],[role=radio],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[contenteditable=true],[onclick],[tabindex]';
  const isOf = (el: El): string => {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    const role = el.getAttribute('role') ?? '';
    if (el.tagName === 'INPUT' && type === 'file') return 'file';
    if (type === 'checkbox' || role === 'checkbox' || role === 'switch') return 'tick';
    if (type === 'radio' || role === 'radio') return 'choice';
    if (role === 'option' || role === 'menuitem') return 'option';
    if (el.tagName === 'SELECT' || role === 'combobox') return 'list';
    if (['INPUT', 'TEXTAREA'].includes(el.tagName) && !['submit', 'button', 'image', 'reset'].includes(type))
      return 'box';
    if (el.isContentEditable) return 'box';
    return el.tagName === 'A'
      ? 'link'
      : el.tagName === 'BUTTON' || role === 'button' || type
        ? 'button'
        : 'thing';
  };
  const inView = (r: DOMRect) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  function map(): Thing[] {
    const out: { el: El; t: Thing; d: number }[] = [];
    const taken = new Set<Element>();
    const add = (el: El) => {
      if (taken.has(el) || !visible(el) || trap(el)) return;
      const is = isOf(el);
      if (is === 'thing' && el.tagName === 'LABEL' && el.querySelector('input,select,textarea')) return;
      const boxy = ['box', 'list', 'tick', 'choice', 'file'].includes(is);
      const words = boxy
        ? is === 'tick' || is === 'choice'
          ? `${optionLabel(el)}${boxLabel(el, [...(el.labels ?? [])]) ? ` — ${boxLabel(el, [...(el.labels ?? [])])}` : ''}`
          : labelOf(el)
        : nameOf(el);
      if (!words && !boxy) return;
      if (!boxy && words.length > 160) return;
      taken.add(el);
      const r = el.getBoundingClientRect();
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      const shown = type === 'password' ? '' : is === 'box' || is === 'list' ? chosenIn(el) : '';
      out.push({
        el,
        d: r.top < 0 ? -r.top : Math.max(0, r.top - innerHeight),
        t: {
          is,
          text: words.slice(0, 160),
          value: clean(shown).slice(0, 200),
          off: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
          on: on(el) || el.getAttribute('aria-selected') === 'true',
          sends:
            !boxy &&
            ((sendsBy(el) && !/^apply/i.test(words)) ||
              (el.type === 'submit' &&
                !!el.closest('form') &&
                !NEXT.test(words) &&
                el.closest('form') === mainForm(document).form)),
          seen: inView(r),
        },
      });
    };
    for (const el of all(PRESS)) add(el);
    // things drawn by hand: they show a hand, and nothing around them does
    for (const el of all('div,span,li,p,svg,img')) {
      if (taken.has(el) || el.childElementCount > 4 || getComputedStyle(el).cursor !== 'pointer') continue;
      const up = el.parentElement;
      if (up && (getComputedStyle(up).cursor === 'pointer' || up.closest('button,a,label,[role=button]')))
        continue;
      add(el);
    }
    // what is in view first, then what is near; read in the order of the page
    const keep = new Set([...out].sort((a, b) => a.d - b.d).slice(0, 110));
    const used = out.filter((x) => keep.has(x));
    things = used.map((x) => x.el);
    return used.map((x) => x.t);
  }
  let paper: HTMLElement | null = null;
  function tags(from: number | null) {
    paper?.remove();
    paper = null;
    if (from === null) return;
    paper = document.createElement('div');
    paper.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const root = paper.attachShadow({ mode: 'closed' });
    things.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (!inView(r)) return;
      const edge = document.createElement('div');
      edge.style.cssText = `position:fixed;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;outline:1px solid #d00`;
      const tag = document.createElement('div');
      tag.textContent = String(from + i);
      tag.style.cssText = `position:fixed;left:${Math.max(0, r.x)}px;top:${Math.max(0, r.y - 7)}px;font:bold 11px/13px sans-serif;background:#d00;color:#fff;padding:0 2px`;
      root.append(edge, tag);
    });
    document.documentElement.append(paper);
  }
  const secret = () =>
    all('input').some(
      (i) =>
        visible(i) &&
        (i.type === 'password' ||
          /one-time-code|cc-number|cc-csc/.test(i.autocomplete ?? '') ||
          /\b(otp|passcode|cvv)\b/i.test(`${i.name} ${i.id}`)),
    );
  /** The last word on a press that is not send(): never something that could send the form. */
  function mayPress(i: number, sends: boolean): { el?: El; no?: string } {
    const el = things[i];
    if (!el?.isConnected) return { no: 'the page changed' };
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { no: 'it is switched off' };
    const words = nameOf(el);
    if (
      !sends &&
      sendsBy(el) &&
      !/^apply/i.test(words) &&
      !/^(complete|finish|start) .*application/i.test(words)
    )
      return { no: 'refused: this could send' };
    return { el };
  }
  function aimAt(i: number, sends: boolean): Aim {
    const { el, no } = mayPress(i, sends);
    if (!el) return { ...NOWHERE, no };
    allowed = sends;
    return point(el);
  }
  function pressAt(i: number, sends: boolean): string {
    const { el, no } = mayPress(i, sends);
    return el ? go(el, sends) : no!;
  }
  function typeAt(i: number, value: string): string {
    const el = things[i];
    if (!el?.isConnected) return 'the page changed';
    const box = isOf(el) === 'box' || isOf(el) === 'list' ? el : el.querySelector<El>('input,textarea');
    if (!box) return 'not a box to type in';
    if (box.tagName === 'SELECT') {
      const o = [...(box as unknown as HTMLSelectElement).options].find((x) => norm(x.text) === norm(value));
      if (!o) return 'no such option';
      setText(box, o.value);
      return '';
    }
    setText(box, value, !box.matches('[role=combobox],[aria-autocomplete]'));
    const last = value.slice(-1);
    if (last) key(box, last, last.toUpperCase().charCodeAt(0));
    return '';
  }
  function valueAt(i: number): string {
    const el = things[i];
    if (!el?.isConnected || el.type === 'password') return '';
    return clean(el.value ?? el.textContent).slice(0, 6000);
  }
  function mine(i: number): string {
    const el = things[i];
    if (!el?.isConnected) return '';
    marked = el;
    return nameOf(el).slice(0, 80);
  }
  function keyOn(k: string) {
    const el = document.activeElement as El | null;
    const code = { Enter: 13, Escape: 27, ArrowDown: 40, Tab: 9 }[k] ?? 0;
    if (el) key(el, k, code);
  }
  function scroll(down: boolean) {
    const by = innerHeight * 0.8 * (down ? 1 : -1);
    // the page itself, or the part of it that scrolls
    const box = [document.scrollingElement as HTMLElement | null, ...all('main,div,section')].find(
      (e) =>
        e &&
        e.clientHeight > innerHeight * 0.4 &&
        e.scrollHeight > e.clientHeight + 40 &&
        (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)),
    );
    (box ?? document.documentElement).scrollBy({ top: by, behavior: 'instant' });
  }
  // where an embedded frame stands in the page around it: it knocks, and the parent looks who it was
  const knocks = new Map<string, MessageEventSource | null>();
  addEventListener('message', (e) => {
    const t = (e.data as { orvynKnock?: unknown } | null)?.orvynKnock;
    if (typeof t === 'string' && t.length < 60) {
      if (knocks.size > 20) knocks.clear();
      knocks.set(t, e.source);
    }
  });
  const knock = (token: string) => {
    if (window.parent !== window) window.parent.postMessage({ orvynKnock: token }, '*');
  };
  function heard(token: string) {
    const from = knocks.get(token);
    const f = from && all('iframe').find((x) => (x as unknown as HTMLIFrameElement).contentWindow === from);
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: r.x + f.clientLeft, y: r.y + f.clientTop };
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
          '[class*=cookie i],[id*=cookie i],[class*=consent i],[id*=consent i],[data-automation-id*=legal i],#cc-main,[id*=onetrust i]',
        ) &&
        !/cookie/i.test(
          text(b.closest('[role=dialog],section,aside') ?? b.parentElement?.parentElement).slice(0, 1500),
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
    aim,
    aimSend,
    arm,
    map,
    tags,
    secret,
    aimAt,
    pressAt,
    typeAt,
    valueAt,
    mine,
    keyOn,
    hush,
    scroll,
    knock,
    heard,
    sign,
    code,
    mark,
    guard,
    banners,
  };
})();
