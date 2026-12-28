import { phaseAt } from '@orvyn/design-tokens';
import type { Candidate, CandidateKind, CaptureItem, RouteCategory } from '@orvyn/capture';
import {
  Bell,
  CalendarDays,
  Check,
  CheckSquare,
  Clock,
  ExternalLink,
  FileText,
  Flag,
  FlagTriangleRight,
  Folder,
  Hash,
  Link2,
  LogOut,
  PanelRight,
  Plus,
  Puzzle,
  Repeat,
  Search,
  Send,
  Sparkles,
  StickyNote,
  Timer,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  type KeyboardEvent,
  type ReactNode,
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { WEB_URL } from './config';
import {
  type ApplyPanel,
  type FoundDoc,
  type Glance,
  isLink,
  type Request,
  sourceMarks,
  type Status,
  toCheckCount,
} from './core';
import { clock, dayPlan, type GlanceTask, type Row, span } from './day';
import { DayTab, FillTab, get, PageTab, RecallTab, VaultTab } from './tabs';
import { ApplyTab } from './apply/panel';
import { Btn, Card, Empty, IconBtn, bare, searchBox, Skeleton } from './ui';
import { addLabel, detail, featuresFor, KIND_LABEL, route, type ToSave, toSave, webPath } from './route';
import { type Chip, understood } from './understood';
import type { VaultView } from './vault';
import './popup.css';

document.documentElement.dataset.phase = phaseAt(new Date());

const ask = (req: Request) => chrome.runtime.sendMessage<Request, Status>(req);
const rupees = (minor: number) => `₹${Math.round(minor / 100).toLocaleString('en-IN')}`;
type Tab = 'today' | 'page' | 'fill' | 'vault' | 'recall' | 'day' | 'money' | 'inbox' | 'find' | 'apply';
const spring = { type: 'spring', stiffness: 300, damping: 30 } as const;
const panel = document.documentElement.dataset.surface === 'panel';

function Popup() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState<null | 'connect' | 'test' | 'disconnect'>(null);
  const refresh = useCallback(async () => setS(await ask({ type: 'status' })), []);
  const [tabChoice, setTab] = useState<Tab | null>(null);
  const [glance, setGlance] = useState<Glance | null>(null);
  const [tick, setTick] = useState(0);
  const [pending, setPending] = useState(false);
  const [login, setLogin] = useState(false);
  const [applyHere, setApplyHere] = useState(false);
  useEffect(() => {
    if (!s?.connected) return;
    // a sign-in page in front: open on the Vault
    get<{ login: boolean }>({ type: 'here' }).then(
      (h) => setLogin(h.login),
      () => undefined,
    );
  }, [s?.connected]);
  useEffect(() => {
    if (!s?.connected) return;
    // a sign-in waiting to be saved is what the popup opened for
    get<VaultView>({ type: 'vault' }).then(
      (v) => setPending(!!v.pending && v.state !== 'off'),
      () => undefined,
    );
  }, [s?.connected, tick]);
  const jobs = !!s?.connected && (s.me?.role === 'owner' || !!s.me?.entitlements.includes('jobs'));
  useEffect(() => {
    if (!jobs) return;
    // the tab in front is an application: open on it
    get<ApplyPanel>({ type: 'apply' }).then(
      (a) => setApplyHere(!!a?.here),
      () => undefined,
    );
  }, [jobs]);
  useEffect(() => {
    if (!s?.connected) return;
    void get<Glance>({ type: 'glance' }).then(setGlance, () => undefined);
  }, [s?.connected, tick]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const run = async (kind: 'connect' | 'test' | 'disconnect') => {
    setBusy(kind);
    setS(await ask({ type: kind }));
    setBusy(null);
  };

  if (!s)
    return (
      <Shell>
        <div className="pt-4">
          <Skeleton />
        </div>
      </Shell>
    );

  if (!s.connected) {
    return (
      <Shell>
        <div className="card m-4 flex flex-col items-center gap-5 px-6 py-8 text-center">
          <Mark size="lg" />
          <div>
            <h1 className="text-heading">Bring ORVYN into Chrome</h1>
            <p className="mt-1 text-callout text-orv-text2">
              Keep, fill, find and remember anything on the web.
            </p>
          </div>
          <Btn
            main
            size="md"
            className="w-full"
            busy={busy === 'connect'}
            onClick={() => void run('connect')}
          >
            {busy === 'connect' ? null : (
              <>
                <Puzzle size={16} aria-hidden /> Connect to ORVYN
              </>
            )}
          </Btn>
          {busy === 'connect' ? <p className="text-callout text-orv-text2">Waiting for approval…</p> : null}
          {s.error && s.error !== 'cancelled' ? (
            <p
              role="alert"
              className="rounded-orv-sm bg-orv-danger-soft px-3 py-2 text-callout text-orv-danger"
            >
              Couldn’t connect. Try again from here.
            </p>
          ) : null}
          <p className="text-caption text-orv-text3">
            You’ll approve it on orvyn.dubey.app — no password is typed here.
          </p>
        </div>
      </Shell>
    );
  }

  const unread = s.notifications.filter((n) => !n.readAt).length;
  const can = (k: string) => s.me?.role === 'owner' || !!s.me?.entitlements.includes(k as never);
  const tabs: { id: Tab; label: string }[] = [
    ...(can('today') ? [{ id: 'today' as Tab, label: 'Today' }] : []),
    ...(can('jobs') ? [{ id: 'apply' as Tab, label: 'Apply' }] : []),
    { id: 'page', label: 'Page' },
    ...(can('fill') ? [{ id: 'fill' as Tab, label: 'Fill' }] : []),
    ...(can('vault') ? [{ id: 'vault' as Tab, label: 'Vault' }] : []),
    { id: 'recall', label: 'Recall' },
    ...(can('activity') ? [{ id: 'day' as Tab, label: 'Day' }] : []),
    ...(can('money') ? [{ id: 'money' as Tab, label: 'Money' }] : []),
    { id: 'inbox', label: 'Inbox' },
    ...(can('library') ? [{ id: 'find' as Tab, label: 'Find' }] : []),
  ];
  // a sign-in to save, or a sign-in page: the Vault; otherwise the day (the Inbox shows its count)
  const first =
    (pending || login) && can('vault')
      ? 'vault'
      : applyHere
        ? 'apply'
        : can('today')
          ? 'today'
          : (tabs[0]?.id ?? 'inbox');
  const tab: Tab = tabChoice ?? first;
  return (
    <Shell>
      <header className="flex items-center gap-3 px-4 pt-4">
        <Mark />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-semibold">{s.me?.name || 'ORVYN'}</p>
          <p className="flex items-center gap-1.5 truncate text-caption font-normal text-orv-text2">
            <span
              aria-hidden
              className={`size-1.5 shrink-0 rounded-full ${s.live ? 'bg-orv-success' : 'bg-orv-text3'}`}
            />
            {s.live ? 'Live' : 'Reconnecting…'} · {s.me?.email}
          </p>
        </div>
        {panel ? null : (
          <IconBtn
            label="Open the side panel"
            onClick={() =>
              void chrome.windows
                .getCurrent()
                .then((w) => chrome.sidePanel.open({ windowId: w.id! }))
                .then(() => window.close())
            }
          >
            <PanelRight size={18} strokeWidth={1.75} aria-hidden />
          </IconBtn>
        )}
        <a
          href={WEB_URL}
          target="_blank"
          rel="noreferrer"
          aria-label="Open ORVYN"
          title="Open ORVYN"
          className="grid size-(--orv-size-sm) shrink-0 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-sunken hover:text-orv-text"
        >
          <ExternalLink size={18} strokeWidth={1.75} aria-hidden />
        </a>
      </header>

      <Capture
        s={s}
        categories={glance?.money?.categories}
        onDone={(r) => {
          setS(r);
          setTick((t) => t + 1);
        }}
      />

      <Tabs tabs={tabs} tab={tab} unread={unread} onPick={setTab} />

      <div className="mt-3" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'today' ? <TodayTab glance={glance} onDone={() => setTick((t) => t + 1)} /> : null}
        {tab === 'money' ? <MoneyTab glance={glance} /> : null}
        {tab === 'find' ? <FindTab /> : null}
        {tab === 'apply' ? <ApplyTab /> : null}
        {tab === 'page' ? <PageTab canDrop={can('drop')} canThink={can('assistant')} /> : null}
        {tab === 'fill' ? <FillTab /> : null}
        {tab === 'vault' ? <VaultTab onSaved={() => setTick((t) => t + 1)} /> : null}
        {tab === 'recall' ? <RecallTab /> : null}
        {tab === 'day' ? <DayTab /> : null}
        {tab === 'inbox' ? <Inbox s={s} unread={unread} onChange={setS} /> : null}
      </div>

      <footer className="flex items-center justify-between px-3 pb-3">
        <Btn kind="ghost" busy={busy === 'test'} onClick={() => void run('test')}>
          <Send size={14} aria-hidden /> Send a test
        </Btn>
        <button
          type="button"
          onClick={() => void run('disconnect')}
          disabled={busy !== null}
          className="inline-flex h-(--orv-size-sm) items-center gap-1.5 rounded-orv-sm px-3 text-callout font-medium text-orv-danger hover:bg-orv-danger-soft disabled:opacity-60"
        >
          <LogOut size={14} aria-hidden /> Disconnect
        </button>
      </footer>
    </Shell>
  );
}

/** The sections as a segmented control: one row, scrolls sideways when narrow; arrow keys move between tabs. */
function Tabs({
  tabs,
  tab,
  unread,
  onPick,
}: {
  tabs: { id: Tab; label: string }[];
  tab: Tab;
  unread: number;
  onPick(t: Tab): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-tab='${tab}']`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  const key = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab);
    const to =
      e.key === 'ArrowRight'
        ? i + 1
        : e.key === 'ArrowLeft'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    onPick(next.id);
    list.current?.querySelector<HTMLElement>(`[data-tab='${next.id}']`)?.focus();
  };
  return (
    <div className="mx-4 mt-3 rounded-orv-md bg-orv-sunken p-1">
      <div
        ref={list}
        role="tablist"
        aria-label="Sections"
        onKeyDown={key}
        className="no-scrollbar flex gap-0.5 overflow-x-auto"
      >
        {tabs.map((t) => {
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              data-tab={t.id}
              role="tab"
              aria-selected={on}
              aria-controls={`panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => onPick(t.id)}
              className={`relative flex h-(--orv-size-xs) flex-auto shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-orv-sm px-2.5 text-callout transition-colors duration-(--orv-duration-fast) ${
                on
                  ? 'bg-orv-surface font-semibold text-orv-text shadow-orv-sm'
                  : 'font-medium text-orv-text2 hover:text-orv-text'
              }`}
            >
              {t.label}
              {t.id === 'inbox' && unread ? (
                <span
                  aria-label={`${unread} new`}
                  className="tabular grid h-4 min-w-4 place-items-center rounded-full bg-orv-accent-fill px-1 text-caption leading-none font-semibold text-orv-on-accent"
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const CHIP_ICON: Record<Chip['kind'], ReactNode> = {
  date: <CalendarDays size={13} aria-hidden />,
  time: <Clock size={13} aria-hidden />,
  repeat: <Repeat size={13} aria-hidden />,
  duration: <Timer size={13} aria-hidden />,
  priority: <Flag size={13} aria-hidden />,
  tag: <Hash size={13} aria-hidden />,
  project: <Folder size={13} aria-hidden />,
  deadline: <FlagTriangleRight size={13} aria-hidden />,
  notes: <StickyNote size={13} aria-hidden />,
};

/**
 * Quick capture from any page (spec 0028 §F): the words are routed by the same rules as the web and the phone — a
 * task (undated → Inbox), a payment, an event or a Library note — shown before adding, switchable in one tap; several
 * lines or "a; b" add several. A question opens ORVYN's Assistant. Drop stays for anything to sort out later.
 */
function Capture({
  s,
  categories,
  onDone,
}: {
  s: Status;
  categories?: readonly RouteCategory[];
  onDone(s: Status): void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<null | 'add' | 'drop'>(null);
  const [picked, setPicked] = useState<Record<string, CandidateKind>>({});
  const [removed, setRemoved] = useState<string[]>([]);
  const can = (k: string) => s.me?.role === 'owner' || !!s.me?.entitlements.includes(k as never);
  const features = useMemo(() => featuresFor(s.me), [s.me]);
  const routed = useMemo(() => route(text, { features, categories }), [text, features, categories]);
  const items = routed.items.filter((i) => i.candidates.length && !removed.includes(i.text));
  const pickOf = (i: CaptureItem) => i.candidates.find((c) => c.kind === picked[i.text]) ?? i.candidates[0]!;
  const picks = items.map(pickOf);
  const first = items[0];
  const chips = first && pickOf(first).kind === 'task' ? understood(first.text) : [];
  if (!can('today') && !can('drop') && !can('money')) return null;

  const reset = () => {
    setText('');
    setPicked({});
    setRemoved([]);
  };
  const cycle = (i: CaptureItem, step = 1) => {
    const kinds = i.candidates.map((c) => c.kind);
    const at = kinds.indexOf(pickOf(i).kind);
    setPicked((p) => ({ ...p, [i.text]: kinds[(at + step + kinds.length) % kinds.length]! }));
  };
  const add = async () => {
    if (!items.length) return;
    const saving = items
      .map((i) => ({ text: i.text, save: toSave(i, pickOf(i)) }))
      .filter((x): x is { text: string; save: ToSave } => !!x.save);
    if (!saving.length) {
      // a question, a search or "open money": ORVYN on the web takes it
      const path = picks.map(webPath).find(Boolean);
      if (path) await chrome.tabs.create({ url: new URL(path, WEB_URL).toString() });
      reset();
      return;
    }
    setBusy('add');
    const r = await ask({ type: 'capture', items: saving });
    setBusy(null);
    onDone(r);
    if (!r.error) reset();
  };
  const drop = async () => {
    if (!text.trim()) return;
    setBusy('drop');
    const r = await ask({ type: 'drop', text });
    setBusy(null);
    onDone(r);
    if (!r.error) reset();
  };
  return (
    <section className="mx-4 mt-4" aria-label="Capture">
      <label className="field flex min-h-(--orv-size-lg) items-start gap-2.5 rounded-orv-md py-2 pr-1.5 pl-3.5">
        <Plus size={18} strokeWidth={1.75} className="mt-1 shrink-0 text-orv-text2" aria-hidden />
        <textarea
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            setRemoved([]);
          }}
          onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void add();
            }
            if (e.key === 'Tab' && first && text.trim()) {
              e.preventDefault();
              cycle(first, e.shiftKey ? -1 : 1);
            }
          }}
          aria-label="Capture"
          aria-describedby="understood"
          spellCheck={false}
          placeholder="dentist fri 11, spent 240 lunch, a note…"
          maxLength={2000}
          className={`${bare} field-sizing-content max-h-32 resize-none py-1 leading-snug`}
        />
        {text ? (
          <IconBtn label="Clear" size="xs" onClick={reset}>
            <X size={16} aria-hidden />
          </IconBtn>
        ) : null}
      </label>
      <div id="understood" aria-live="polite">
        {items.length === 1 && first ? (
          <>
            <div role="radiogroup" aria-label="Becomes" className="mt-2 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-caption text-orv-text3">Becomes</span>
              {first.candidates
                .filter((c) => c.kind !== 'find')
                .map((c) => {
                  const on = c.kind === pickOf(first).kind;
                  return (
                    <button
                      key={c.kind}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setPicked((p) => ({ ...p, [first.text]: c.kind }))}
                      className={`inline-flex h-6 items-center gap-1 rounded-orv-sm px-2 text-caption font-semibold transition-colors ${
                        on
                          ? 'bg-orv-accent-soft text-orv-accent-ink'
                          : 'text-orv-text2 hover:bg-orv-sunken hover:text-orv-text'
                      }`}
                    >
                      {KIND_ICON[c.kind]} {KIND_LABEL[c.kind]}
                    </button>
                  );
                })}
            </div>
            <ul aria-label="Understood" className="flex flex-wrap gap-1.5">
              {pickOf(first).kind === 'task'
                ? chips.map((c) => (
                    <li
                      key={`${c.kind}-${c.text}`}
                      title={`“${c.text}”`}
                      className="mt-2 inline-flex h-(--orv-size-xs) items-center gap-1.5 rounded-orv-sm border border-orv-line bg-orv-surface px-2.5 text-callout font-medium text-orv-text"
                    >
                      <span className="text-orv-accent-ink">{CHIP_ICON[c.kind]}</span>
                      <span className="tabular">{c.label}</span>
                    </li>
                  ))
                : null}
              {pickOf(first).kind !== 'task' || !chips.length ? (
                <li className="mt-2 inline-flex h-(--orv-size-xs) max-w-full items-center gap-1.5 rounded-orv-sm border border-orv-line bg-orv-surface px-2.5 text-callout font-medium">
                  <span className="text-orv-accent-ink">{KIND_ICON[pickOf(first).kind]}</span>
                  <span className="tabular truncate">{detail(pickOf(first), { categories })}</span>
                </li>
              ) : null}
            </ul>
          </>
        ) : items.length > 1 ? (
          <ul
            aria-label={`${items.length} things`}
            className="mt-2 flex flex-col divide-y divide-orv-line rounded-orv-md border border-orv-line bg-orv-surface"
          >
            {items.map((i) => {
              const c = pickOf(i);
              return (
                <li key={i.text} className="flex h-10 items-center gap-2 pr-1 pl-2.5">
                  <button
                    type="button"
                    onClick={() => cycle(i)}
                    title="Switch what it becomes"
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-orv-sm bg-orv-accent-soft px-1.5 text-caption font-semibold text-orv-accent-ink"
                  >
                    {KIND_ICON[c.kind]} {KIND_LABEL[c.kind]}
                  </button>
                  <span className="min-w-0 flex-1 truncate text-callout">{rowTitle(i, c)}</span>
                  <span className="tabular shrink-0 text-caption text-orv-text2">
                    {detail(c, { categories })}
                  </span>
                  <IconBtn
                    label={`Remove ${i.text}`}
                    size="xs"
                    onClick={() => setRemoved((r) => [...r, i.text])}
                  >
                    <X size={14} aria-hidden />
                  </IconBtn>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {text.trim() ? (
        <div className="mt-2 flex gap-2">
          {items.length ? (
            <Btn main size="md" className="flex-[2]" onClick={() => void add()} busy={busy === 'add'}>
              {addLabel(picks)}
            </Btn>
          ) : null}
          {can('drop') ? (
            <Btn size="md" className="flex-1" onClick={() => void drop()} busy={busy === 'drop'}>
              Drop
            </Btn>
          ) : null}
        </div>
      ) : null}
      {s.saved ? (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-callout text-orv-success">
          <Check size={14} aria-hidden /> {s.saved}
        </p>
      ) : s.error && s.error !== 'cancelled' ? (
        <p
          role="alert"
          className="mt-2 rounded-orv-sm bg-orv-danger-soft px-3 py-2 text-callout text-orv-danger"
        >
          That didn’t save: {s.error}
        </p>
      ) : null}
    </section>
  );
}

const KIND_ICON: Record<CandidateKind, ReactNode> = {
  task: <CheckSquare size={13} aria-hidden />,
  expense: <Wallet size={13} aria-hidden />,
  income: <Wallet size={13} aria-hidden />,
  event: <CalendarDays size={13} aria-hidden />,
  note: <StickyNote size={13} aria-hidden />,
  link: <Link2 size={13} aria-hidden />,
  ask: <Sparkles size={13} aria-hidden />,
  find: <Search size={13} aria-hidden />,
  go: <ExternalLink size={13} aria-hidden />,
};

/** A row's own words for what it becomes. */
function rowTitle(i: CaptureItem, c: Candidate): string {
  switch (c.kind) {
    case 'task':
      return c.task.title;
    case 'event':
    case 'note':
      return c.title;
    case 'expense':
    case 'income':
      return c.spend.merchant || c.spend.note || i.text;
    case 'link':
      return c.title || c.url;
    default:
      return i.text;
  }
}

/** Today (spec 0026 §7): the summary, overdue, a short timeline with the now line, anytime; ticked off here. */
function TodayTab({ glance, onDone }: { glance: Glance | null; onDone(): void }) {
  const [gone, setGone] = useState<string[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const g = glance?.today;
  if (!glance) return <Skeleton rows={4} />;
  if (!g)
    return (
      <Card label="Today">
        <Empty text="Today isn’t switched on for you." />
      </Card>
    );
  const plan = dayPlan(g, now, gone);
  const complete = async (t: GlanceTask) => {
    setDone((x) => [...x, t.id]);
    await ask({ type: 'complete', id: t.id });
    // the tick shows for a moment, then the row leaves
    setTimeout(() => {
      setGone((x) => [...x, t.id]);
      onDone();
    }, 450);
  };
  const empty = !plan.overdue.length && !plan.timeline.length && !plan.anytime.length;
  return (
    <Card label="Today" module="today" className="!p-0">
      <header className="flex items-end justify-between gap-3 px-4 pt-4 pb-2">
        <div className="min-w-0">
          <p className="eyebrow">
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h2 className="mt-1 text-heading">Today</h2>
          <p className="tabular text-callout text-orv-text2">{plan.summary}</p>
        </div>
        <a
          href={new URL('/today', WEB_URL).toString()}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-(--orv-size-xs) shrink-0 items-center gap-1 rounded-orv-sm px-2 text-callout font-medium text-orv-accent-ink hover:bg-orv-accent-soft"
        >
          Open <ExternalLink size={13} aria-hidden />
        </a>
      </header>

      <div className="px-2 pb-3">
        {plan.overdue.length ? (
          <section
            aria-label="Overdue"
            className="mx-2 mt-1 mb-2 rounded-orv-md bg-orv-warning-soft px-1 py-1"
          >
            <p className="eyebrow px-2 pt-1.5 !text-orv-warning">Overdue · {plan.overdue.length}</p>
            <ul>
              <AnimatePresence initial={false}>
                {plan.overdue.map((t) => (
                  <TaskRow
                    key={t.id}
                    t={t}
                    done={done.includes(t.id)}
                    onDone={() => void complete(t)}
                    meta="late"
                    warn
                  />
                ))}
              </AnimatePresence>
            </ul>
          </section>
        ) : null}

        {plan.timeline.length ? (
          <ul aria-label="Timeline">
            <AnimatePresence initial={false}>
              {plan.timeline.flatMap((r, i) => {
                const rows = [] as ReactNode[];
                if (plan.nowAt === i) rows.push(<NowLine key="now" now={now} />);
                rows.push(
                  r.kind === 'event' ? (
                    <EventRow key={r.id} r={r} />
                  ) : (
                    <TaskRow
                      key={r.id}
                      t={r.task}
                      time={r.at ? clock(r.at) : undefined}
                      done={done.includes(r.id)}
                      onDone={() => void complete(r.task)}
                    />
                  ),
                );
                if (plan.nowAt === plan.timeline.length && i === plan.timeline.length - 1)
                  rows.push(<NowLine key="now" now={now} />);
                return rows;
              })}
            </AnimatePresence>
          </ul>
        ) : null}

        {plan.anytime.length ? (
          <section aria-label="Anytime" className="mt-1">
            {plan.timeline.length ? <p className="eyebrow px-2 pt-2 pb-1">Anytime</p> : null}
            <ul>
              <AnimatePresence initial={false}>
                {plan.anytime.map((t) => (
                  <TaskRow key={t.id} t={t} done={done.includes(t.id)} onDone={() => void complete(t)} />
                ))}
              </AnimatePresence>
            </ul>
          </section>
        ) : null}

        {empty ? (
          <p className="flex flex-col items-center gap-2 px-2 py-6 text-center text-callout text-orv-text2">
            <span className="grid size-(--orv-size-sm) place-items-center rounded-full bg-orv-success-soft text-orv-success">
              <Check size={16} aria-hidden />
            </span>
            Nothing left for today. Add something above.
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function NowLine({ now }: { now: Date }) {
  return (
    <li aria-label={`Now, ${clock(now)}`} className="flex h-5 items-center gap-2 px-2">
      <span className="tabular w-[52px] shrink-0 text-caption font-semibold text-orv-accent-ink">
        {clock(now)}
      </span>
      <span aria-hidden className="-ml-1 size-2 shrink-0 rounded-full bg-orv-accent-fill" />
      <span aria-hidden className="h-px flex-1 bg-orv-accent-fill" />
    </li>
  );
}

const PRIORITY = ['', 'Low priority', 'Medium priority', 'High priority'];

function TaskRow({
  t,
  time,
  done,
  onDone,
  meta,
  warn,
}: {
  t: GlanceTask;
  time?: string;
  done: boolean;
  onDone(): void;
  meta?: string;
  warn?: boolean;
}) {
  return (
    <motion.li
      layout
      exit={{ opacity: 0, height: 0 }}
      transition={spring}
      className="flex min-h-11 items-center gap-3 rounded-orv-sm px-2 hover:bg-orv-sunken/60"
    >
      {time !== undefined || !warn ? (
        <span className="tabular w-[52px] shrink-0 text-caption font-normal text-orv-text2">
          {time ?? ''}
        </span>
      ) : null}
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`Complete ${t.title}`}
        disabled={done}
        onClick={onDone}
        className={`grid size-5 shrink-0 place-items-center rounded-orv-xs border-[1.5px] transition-colors duration-(--orv-duration-fast) ${
          done
            ? 'border-orv-text2 bg-orv-text2 text-orv-surface'
            : `bg-transparent text-transparent hover:text-orv-text3 ${warn ? 'border-orv-warning' : 'border-orv-line-strong hover:border-orv-text2'}`
        }`}
      >
        <Check size={12} strokeWidth={3} aria-hidden />
      </button>
      <span
        className={`min-w-0 flex-1 truncate text-body font-medium transition-colors duration-(--orv-duration-base) ${done ? 'text-orv-text3 line-through' : ''}`}
      >
        {t.title}
      </span>
      {meta ? <span className="shrink-0 text-caption text-orv-warning">{meta}</span> : null}
      {t.priority >= 2 ? (
        <Flag
          size={14}
          aria-label={PRIORITY[t.priority]}
          className={`shrink-0 ${t.priority >= 3 ? 'text-orv-danger' : 'text-orv-warning'}`}
        />
      ) : null}
    </motion.li>
  );
}

function EventRow({ r }: { r: Extract<Row, { kind: 'event' }> }) {
  const long = r.at && r.end ? span(r.at, r.end) : '';
  const meta = r.live
    ? `Now${r.end ? ` · until ${clock(r.end)}` : ''}`
    : [long, r.location].filter(Boolean).join(' · ');
  return (
    <motion.li
      layout
      transition={spring}
      className={`flex min-h-11 items-center gap-3 rounded-orv-sm px-2 py-1 ${r.past ? 'opacity-55' : ''}`}
    >
      <span className="tabular w-[52px] shrink-0 text-caption font-normal text-orv-text2">
        {r.at ? clock(r.at) : 'All day'}
      </span>
      <span aria-hidden className="flex w-5 shrink-0 justify-center">
        <span className="h-7 w-1 rounded-full bg-orv-accent" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{r.title}</span>
        {meta ? (
          <span
            className={`block truncate text-caption font-normal ${r.live ? 'text-orv-accent-ink' : 'text-orv-text2'}`}
          >
            {meta}
          </span>
        ) : null}
      </span>
    </motion.li>
  );
}

/** Money (spec 0027 §E): what waits for a look, spent this month, and the last 3 payments with where they were seen. */
function MoneyTab({ glance }: { glance: Glance | null }) {
  const g = glance?.money;
  if (!glance) return <Skeleton />;
  if (!g)
    return (
      <Card label="Money">
        <Empty text="Money isn’t switched on for you." />
      </Card>
    );
  const toCheck = toCheckCount(g);
  const href = new URL('/money', WEB_URL).toString();
  return (
    <Card label="Money" module="money">
      {toCheck ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="mb-3 flex items-center justify-between rounded-orv-sm bg-orv-accent-soft px-3 py-2 text-callout font-medium text-orv-accent-ink"
        >
          <span>
            <span className="tabular font-semibold">{toCheck}</span> to check
          </span>
          <span aria-hidden>→</span>
        </a>
      ) : null}
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Spent this month</p>
          <p className="tabular mt-0.5 text-title2">{rupees(g.spentMinor)}</p>
        </div>
        {g.earnedMinor ? (
          <p className="tabular pb-1 text-caption text-orv-text2">
            Came in <span className="font-semibold text-orv-success">+{rupees(g.earnedMinor)}</span>
          </p>
        ) : null}
      </div>
      <p className="eyebrow mt-4 mb-1">Latest</p>
      <ul className="divide-y divide-orv-line">
        {g.recent.slice(0, 3).map((t) => (
          <li key={t.id} className="flex min-h-12 items-center gap-3 py-1.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-orv-sm bg-[color-mix(in_srgb,var(--orv-accent)_14%,transparent)] text-orv-accent">
              <Wallet size={16} strokeWidth={1.75} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-medium">{t.merchant || t.category || 'Payment'}</p>
              <p className="flex items-center gap-1.5 truncate text-caption font-normal text-orv-text2">
                <span className="truncate">
                  {t.reviewed ? (t.category ?? 'Uncategorised') : 'To check'} ·{' '}
                  {new Date(t.occurredAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                </span>
                {sourceMarks(t).map((m) => (
                  <span
                    key={m}
                    className="shrink-0 rounded-orv-xs border border-orv-line px-1 text-label normal-case leading-4 tracking-normal text-orv-text2"
                  >
                    {m}
                  </span>
                ))}
              </p>
            </div>
            <span
              className={`tabular text-body font-semibold ${t.direction === 'credit' ? 'text-orv-success' : ''}`}
            >
              {t.direction === 'credit' ? '+' : '−'}
              {rupees(t.amountMinor)}
            </span>
          </li>
        ))}
        {!g.recent.length ? <Empty text="No payments yet." /> : null}
      </ul>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-block text-callout font-medium text-orv-accent-ink"
      >
        Open Money →
      </a>
    </Card>
  );
}

/** The notifications, with their own buttons. */
function Inbox({ s, unread, onChange }: { s: Status; unread: number; onChange(s: Status): void }) {
  return (
    <Card label="Notifications" className="!p-0">
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <h2 className="flex items-center gap-2 text-heading">
          <Bell size={16} strokeWidth={1.75} aria-hidden /> Notifications
        </h2>
        {unread ? (
          <span className="tabular rounded-full bg-orv-accent-soft px-2 py-0.5 text-caption font-semibold text-orv-accent-ink">
            {unread} new
          </span>
        ) : null}
      </div>
      <ul
        className={`flex flex-col overflow-x-hidden overflow-y-auto px-2 pb-2 ${panel ? 'max-h-[calc(100vh-290px)]' : 'max-h-[400px]'}`}
      >
        <AnimatePresence initial={false}>
          {s.notifications.map((n) => (
            <motion.li
              key={n.id}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 40 }}
              transition={spring}
              className="flex gap-3 rounded-orv-md px-2 py-2.5 hover:bg-orv-sunken/60"
            >
              <span
                aria-hidden
                className={`mt-2 size-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-orv-accent-fill'}`}
              />
              <div className="min-w-0 flex-1">
                <a
                  className="block"
                  href={new URL(n.url ?? '/', WEB_URL).toString()}
                  target="_blank"
                  rel="noreferrer"
                >
                  <p className={`truncate text-body ${n.readAt ? 'font-medium' : 'font-semibold'}`}>
                    {n.title}
                  </p>
                  {n.body ? <p className="line-clamp-2 text-callout text-orv-text2">{n.body}</p> : null}
                </a>
                {n.actions.some((a) => !a.open || isLink(a.open)) ? (
                  <div
                    className="mt-2 flex flex-wrap gap-1.5"
                    role="group"
                    aria-label={`Actions for ${n.title}`}
                  >
                    {n.actions
                      .filter((a) => !a.open || isLink(a.open))
                      .map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() =>
                            a.open
                              ? void chrome.tabs.create({ url: a.open })
                              : void ask({ type: 'act', id: n.id, action: a.id }).then(onChange)
                          }
                          className={`h-(--orv-size-xs) rounded-orv-sm px-2.5 text-callout ${
                            a.id === 'done' || a.id === 'join'
                              ? 'bg-orv-accent-fill font-semibold text-orv-on-accent hover:brightness-110'
                              : 'border border-orv-line-strong bg-orv-surface font-medium hover:bg-orv-sunken'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                  </div>
                ) : null}
              </div>
              <IconBtn
                label={`Dismiss ${n.title}`}
                size="xs"
                onClick={() => void ask({ type: 'dismiss', id: n.id }).then(onChange)}
              >
                <X size={16} aria-hidden />
              </IconBtn>
            </motion.li>
          ))}
        </AnimatePresence>
        {!s.notifications.length ? <Empty text="All quiet. Nothing needs you." /> : null}
      </ul>
    </Card>
  );
}

/** Find: the Library, searched in plain words. */
function FindTab() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<FoundDoc[] | null>(null);
  useEffect(() => {
    if (!q.trim()) return setFound(null);
    const t = setTimeout(
      () => void get<FoundDoc[]>({ type: 'search', q }).then(setFound, () => setFound([])),
      250,
    );
    return () => clearTimeout(t);
  }, [q]);
  return (
    <Card label="Find" module="library">
      <label className={searchBox}>
        <Search size={16} strokeWidth={2} className="shrink-0 text-orv-text2" aria-hidden />
        <input
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
          placeholder="passport, insurance, rent agreement…"
          aria-label="Search your Library"
          className={bare}
        />
      </label>
      <ul className="mt-2 flex max-h-[260px] flex-col overflow-y-auto">
        {(found ?? []).map((d) => (
          <li key={d.id}>
            <a
              href={new URL(`/library?doc=${d.id}`, WEB_URL).toString()}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-12 items-center gap-3 rounded-orv-sm px-2 py-1.5 hover:bg-orv-sunken"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-orv-sm bg-[color-mix(in_srgb,var(--orv-accent)_14%,transparent)] text-orv-accent">
                <FileText size={16} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">{d.title || 'Untitled'}</span>
                <span className="block truncate text-caption font-normal text-orv-text2">
                  {d.category}
                  {d.expiresOn ? ` · expires ${d.expiresOn}` : ''}
                </span>
              </span>
            </a>
          </li>
        ))}
        {found && !found.length ? <Empty text="Nothing found." /> : null}
      </ul>
    </Card>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <main className="relative min-h-[480px]">{children}</main>
    </MotionConfig>
  );
}

/** The ORVYN mark (the same artwork as the app icons). */
function Mark({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  const px = size === 'lg' ? 56 : 32;
  return (
    <img
      src="/icons/icon-128.png"
      width={px}
      height={px}
      alt=""
      aria-hidden
      className={`block shrink-0 ${size === 'lg' ? 'rounded-orv-md' : 'rounded-orv-sm'}`}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
