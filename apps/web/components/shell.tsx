'use client';

/*
 * The Flood shell (ADR-0020, spec 0025).
 *  - ≥ 1024 px: a 248 px sidebar (search/ask, +, pinned, spaces with their colours and counts, more, you + sync)
 *    and a 48 px top bar (where you are, the screen's primary action with its key).
 *  - 640–1024 px: a 72 px rail instead of the sidebar.
 *  - < 640 px: a header in the screen's colour, a short bottom bar (Home, Today, Money, the current space) and the
 *    contextual button bottom right. Spaces open as a sheet with a search and a grid; hold a tile to pin it.
 * Colours come from the tokens only; the screen's module is set with `data-module` by the layout.
 */
import {
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  LayoutGrid,
  Mic,
  Pin,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Logo, Wordmark } from '@/components/logo';
import { Avatar, useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { useFabSpec } from '@/lib/fab';
import { spring } from '@/lib/motion';
import { useNotifications } from '@/lib/notifications';
import { useSession } from '@/lib/session';
import { fill, onFill, readPins, savePins, SPACES, type Space, spaceOf } from '@/lib/spaces';
import { useSyncMaybe } from '@/lib/sync';
import { groupTasks, useTodayMaybe } from '@/lib/today';

// ---------------------------------------------------------------------------------------------- shared state
export interface ShellActions {
  openCommand(hint?: string): void;
  openBell(): void;
}

/** Live counts per space: tasks due, important mail, unread notifications of its module. */
export function useSpaceCounts(mail: number): Record<string, number> {
  const n = useNotifications();
  const today = useTodayMaybe();
  return useMemo(() => {
    const out: Record<string, number> = {};
    const unread = n.items.filter((i) => !i.readAt && !i.dismissedAt);
    for (const s of SPACES)
      if (s.notify) out[s.key] = unread.filter((i) => s.notify!.includes(i.module)).length;
    if (today?.ready) {
      const g = groupTasks(today.tasks, new Date());
      out.today = g.overdue.length + g.today.length;
    }
    if (mail) out.mail = mail;
    return out;
  }, [n.items, today?.ready, today?.tasks, mail]);
}

function usePins(): [string[], (key: string) => boolean] {
  const [pins, setPins] = useState<string[]>([]);
  useEffect(() => setPins(readPins()), []);
  const toggle = (key: string) => {
    const on = !pins.includes(key);
    const next = on ? [...pins, key].slice(-6) : pins.filter((k) => k !== key);
    setPins(next);
    savePins(next);
    return on;
  };
  return [pins, toggle];
}

const fmt = (n: number) => (n > 99 ? '99+' : String(n));

function Swatch({ space, size = 16 }: { space: Space; size?: number }) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-[5px]"
      style={{ width: size, height: size, background: fill(space.module), color: onFill(space.module) }}
    />
  );
}

// ---------------------------------------------------------------------------------------------- sidebar
export function Sidebar({
  spaces,
  counts,
  actions,
  onPlus,
}: {
  spaces: Space[];
  counts: Record<string, number>;
  actions: ShellActions;
  onPlus(): void;
}) {
  const pathname = usePathname();
  const { me } = useSession();
  const n = useNotifications();
  const [pins] = usePins();
  const current = spaceOf(pathname, spaces);
  const main = spaces.filter((s) => s.group === 'spaces');
  const more = spaces.filter((s) => s.group === 'more');
  const pinned = pins.map((k) => spaces.find((s) => s.key === k)).filter((s): s is Space => !!s);

  const item = (s: Space) => {
    const on = current.key === s.key;
    const c = counts[s.key];
    return (
      <Link
        key={s.key}
        href={s.href}
        aria-current={on ? 'page' : undefined}
        className={cn(
          'group flex h-8 shrink-0 items-center gap-2.5 rounded-orv-sm px-2 text-[13.5px] transition-colors',
          on
            ? 'bg-orv-sel font-semibold text-orv-text'
            : 'text-orv-muted hover:bg-orv-chip hover:text-orv-text',
        )}
      >
        {s.group === 'more' ? <s.icon size={16} aria-hidden className="shrink-0" /> : <Swatch space={s} />}
        <span className="min-w-0 flex-1 truncate">{s.label}</span>
        {c ? (
          <span className="num text-[12px] text-orv-muted" aria-hidden>
            {fmt(c)}
          </span>
        ) : null}
      </Link>
    );
  };

  return (
    <aside
      aria-label="Spaces"
      className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-orv-hairline bg-orv-side lg:flex"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 pl-4 pr-2">
        <Link href="/" aria-label="ORVYN home" className="rounded-orv-sm">
          <Wordmark size={22} />
        </Link>
        <span className="flex-1" />
        <BellButton count={n.unread} onClick={actions.openBell} />
      </div>
      <div className="flex shrink-0 gap-1.5 px-3 pb-3">
        <button
          type="button"
          onClick={() => actions.openCommand()}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-orv-sm border border-orv-edge bg-orv-card px-2.5 text-[13px] text-orv-muted transition-colors hover:text-orv-text"
        >
          <Search size={14} aria-hidden />
          <span className="truncate">Search or ask</span>
          <span className="kbd ml-auto">⌘K</span>
        </button>
        <button
          type="button"
          onClick={onPlus}
          aria-label="New…"
          title="New (C)"
          className="grid size-8 shrink-0 place-items-center rounded-orv-sm bg-orv-ink text-orv-ink-on transition-opacity hover:opacity-90"
        >
          <Plus size={16} aria-hidden />
        </button>
      </div>
      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
        {pinned.length ? (
          <>
            <GroupLabel>Pinned</GroupLabel>
            {pinned.map(item)}
          </>
        ) : null}
        <GroupLabel>Spaces</GroupLabel>
        {main.map(item)}
        <GroupLabel>More</GroupLabel>
        {more.map(item)}
      </nav>
      <footer className="flex shrink-0 items-center gap-2.5 border-t border-orv-hairline px-3 py-2.5">
        <Avatar name={me?.name || me?.email || '?'} src={me?.avatarUrl} size={28} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight">{me?.name || 'You'}</p>
          <SyncState />
        </div>
      </footer>
    </aside>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <p className="px-2 pb-1 pt-3 text-[11.5px] font-semibold text-orv-faint first:pt-0">{children}</p>;
}

function SyncState() {
  const sync = useSyncMaybe();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  const pending = sync?.pending ?? 0;
  const [tone, text] = !online
    ? ['bg-orv-warning', pending ? `Offline · ${pending} waiting` : 'Offline']
    : pending
      ? ['bg-orv-warning', `Saving ${pending}…`]
      : ['bg-orv-success', 'Synced'];
  return (
    <p className="flex items-center gap-1.5 text-[11.5px] text-orv-muted">
      <span aria-hidden className={cn('size-1.5 rounded-full', tone)} />
      {text}
    </p>
  );
}

// ---------------------------------------------------------------------------------------------- rail (tablets)
export function Rail({
  spaces,
  counts,
  actions,
}: {
  spaces: Space[];
  counts: Record<string, number>;
  actions: ShellActions;
}) {
  const pathname = usePathname();
  const current = spaceOf(pathname, spaces);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-y-0 left-0 z-30 hidden w-[72px] flex-col items-center gap-1 overflow-y-auto border-r border-orv-hairline bg-orv-side py-2 sm:flex lg:hidden"
    >
      <Link href="/" aria-label="ORVYN home" className="mb-1 grid size-10 place-items-center">
        <Logo size={26} glyph />
      </Link>
      <button
        type="button"
        onClick={() => actions.openCommand()}
        aria-label="Search or ask"
        className="mb-2 grid size-10 place-items-center rounded-orv-md border border-orv-edge bg-orv-card text-orv-muted"
      >
        <Search size={17} aria-hidden />
      </button>
      {spaces.map((s) => {
        const on = current.key === s.key;
        const c = counts[s.key];
        return (
          <Link
            key={s.key}
            href={s.href}
            aria-current={on ? 'page' : undefined}
            className="relative flex w-full flex-col items-center gap-0.5 py-1 text-[10.5px] font-semibold"
          >
            <span
              className={cn(
                'grid h-8 w-12 place-items-center rounded-full transition-colors',
                !on && 'text-orv-muted hover:bg-orv-chip',
              )}
              style={on ? { background: fill(s.module), color: onFill(s.module) } : undefined}
            >
              <s.icon size={18} aria-hidden />
            </span>
            <span className={cn('max-w-full truncate px-1', on ? 'text-orv-text' : 'text-orv-muted')}>
              {s.label.replace('IPO desk', 'IPO')}
            </span>
            {c ? (
              <span className="num absolute right-2.5 top-0.5 min-w-4 rounded-full bg-orv-ink px-1 text-center text-[10px] leading-4 text-orv-ink-on">
                {fmt(c)}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------- top bars
/** Wide screens: where you are and the screen's primary action. */
export function TopBar({
  spaces,
  actions,
  onPlus,
}: {
  spaces: Space[];
  actions: ShellActions;
  onPlus(): void;
}) {
  const pathname = usePathname();
  const space = spaceOf(pathname, spaces);
  const spec = useFabSpec();
  const n = useNotifications();
  return (
    <header className="sticky top-0 z-20 hidden h-12 items-center gap-3 border-b border-orv-hairline bg-orv-bg px-5 sm:flex">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13.5px]">
        <span className="text-orv-faint">{space.group === 'more' ? 'More' : 'Spaces'}</span>
        <span className="text-orv-faint">/</span>
        {space.group === 'more' ? null : <Swatch space={space} size={12} />}
        <span className="truncate font-semibold">{space.label}</span>
      </nav>
      <span className="flex-1" />
      <button
        type="button"
        onClick={() => (spec ? spec.run() : onPlus())}
        aria-label={spec?.label ?? 'New'}
        aria-keyshortcuts="c"
        className="flood flex h-8 items-center gap-1.5 rounded-orv-sm pl-2.5 pr-1.5 text-[13px] font-semibold transition-opacity hover:opacity-90"
      >
        {spec?.icon ? <spec.icon size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
        {spec?.label ?? 'New'}
        <span
          aria-hidden
          className="ml-1 grid h-[18px] min-w-[18px] place-items-center rounded-[5px] bg-black/10 px-1 text-[11px] dark:bg-white/15"
        >
          C
        </span>
      </button>
      <span className="lg:hidden">
        <BellButton count={n.unread} onClick={actions.openBell} />
      </span>
    </header>
  );
}

/** Phones: the screen's colour starts here, with its name; the page continues the flood below. */
export function PhoneHeader({ spaces, actions }: { spaces: Space[]; actions: ShellActions }) {
  const pathname = usePathname();
  const space = spaceOf(pathname, spaces);
  const n = useNotifications();
  return (
    <header className="flood sticky top-0 z-30 flex items-center gap-1 pl-4 pr-2 pt-[env(safe-area-inset-top)] sm:hidden">
      <div className="flex h-12 min-w-0 flex-1 items-center gap-2">
        {space.key === 'home' ? <Logo size={22} glyph dot="currentColor" /> : null}
        <h1 className="truncate text-[17px] font-[680] tracking-[-0.01em]">
          {space.key === 'home' ? 'orvyn' : space.label}
        </h1>
      </div>
      <button
        type="button"
        aria-label="Search or ask"
        onClick={() => actions.openCommand()}
        className="grid size-10 place-items-center rounded-orv-md hover:bg-black/10"
      >
        <Search size={19} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={n.unread ? `Notifications, ${n.unread} unread` : 'Notifications'}
        onClick={actions.openBell}
        className="relative grid size-10 place-items-center rounded-orv-md hover:bg-black/10"
      >
        <Bell size={19} aria-hidden />
        {n.unread ? (
          <span className="absolute right-2 top-2 size-2.5 rounded-[3px] border-2 border-[var(--orv-flood)] bg-[var(--orv-on-flood)]" />
        ) : null}
      </button>
    </header>
  );
}

export function BellButton({ count, onClick }: { count: number; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
      className="relative grid size-8 place-items-center rounded-orv-sm text-orv-muted transition-colors hover:bg-orv-chip hover:text-orv-text"
    >
      <Bell size={17} aria-hidden />
      {count ? (
        <span className="num absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-[5px] bg-[var(--orv-ipo-fill)] px-1 text-[10px] leading-none text-[var(--orv-ipo-on)]">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------- phone bar
export function BottomBar({
  spaces,
  counts,
  onSpaces,
}: {
  spaces: Space[];
  counts: Record<string, number>;
  onSpaces(): void;
}) {
  const pathname = usePathname();
  const current = spaceOf(pathname, spaces);
  const keys = ['home', 'today', 'money'];
  const main = keys.map((k) => spaces.find((s) => s.key === k)).filter((s): s is Space => !!s);
  // someone without Today or Money still gets three places
  for (const s of spaces) if (main.length < 3 && s.group === 'spaces' && !main.includes(s)) main.push(s);
  const inMain = main.some((s) => s.key === current.key);

  const slot = (s: Space, on: boolean, extra?: { onClick(): void; label?: string; icon?: LucideIcon }) => {
    const Icon = extra?.icon ?? s.icon;
    const body = (
      <>
        <span
          className={cn(
            'relative grid h-8 w-14 place-items-center rounded-full transition-colors',
            !on && 'text-orv-muted',
          )}
          style={on ? { background: fill(s.module), color: onFill(s.module) } : undefined}
        >
          <Icon size={19} aria-hidden strokeWidth={on ? 2.25 : 2} />
          {counts[s.key] && !on ? (
            <span
              className="absolute right-2.5 top-1 size-2 rounded-[3px] bg-[var(--orv-ipo-fill)]"
              aria-hidden
            />
          ) : null}
        </span>
        <span className={cn('text-[11px] font-semibold', on ? 'text-orv-text' : 'text-orv-muted')}>
          {extra?.label ?? s.label.replace('IPO desk', 'IPO')}
        </span>
      </>
    );
    const cls = 'flex h-16 flex-col items-center justify-center gap-0.5';
    return extra ? (
      <button key="spaces" type="button" onClick={extra.onClick} className={cls} aria-haspopup="dialog">
        {body}
      </button>
    ) : (
      <Link key={s.key} href={s.href} aria-current={on ? 'page' : undefined} className={cls}>
        {body}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-orv-hairline bg-orv-card pb-[env(safe-area-inset-bottom)] sm:hidden"
    >
      {main.map((s) => slot(s, s.key === current.key))}
      {inMain
        ? slot(spaces[0]!, false, { onClick: onSpaces, label: 'Spaces', icon: LayoutGrid })
        : slot(current, true, { onClick: onSpaces })}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------- contextual button
export function Fab({ onMenu }: { onMenu(): void }) {
  const spec = useFabSpec();
  const [short, setShort] = useState(false);
  // the label shows at first, then the button tucks into its icon once you scroll
  useEffect(() => {
    setShort(false);
    const on = () => setShort(window.scrollY > 120);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [spec?.label]);
  const Icon = spec?.icon ?? Plus;
  const labelled = !!spec && !short;
  return (
    <motion.button
      type="button"
      layout
      transition={spring.snappy}
      whileTap={{ scale: 0.94 }}
      onClick={() => (spec ? spec.run() : onMenu())}
      aria-label={spec?.label ?? 'New…'}
      className={cn(
        'flood fixed bottom-[calc(76px+env(safe-area-inset-bottom))] right-4 z-40 flex h-14 items-center justify-center gap-2 rounded-[16px] shadow-[var(--orv-shadow-big)] sm:hidden',
        labelled ? 'px-5' : 'w-14',
      )}
    >
      <Icon size={22} aria-hidden strokeWidth={2.25} />
      {labelled ? <span className="text-[15px] font-bold">{spec.label}</span> : null}
    </motion.button>
  );
}

interface MenuAction {
  key: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  module: Space['module'];
  run(): void;
}

/** Home's contextual menu (and the sidebar's +): the six things you start most. */
export function FabMenu({
  open,
  onClose,
  actions,
}: {
  open: boolean;
  onClose(): void;
  actions: ShellActions;
}) {
  const router = useRouter();
  const { me } = useSession();
  const has = (e: string) => me?.role === 'owner' || !!me?.entitlements.includes(e);
  const items: MenuAction[] = [
    ...(has('assistant')
      ? [
          {
            key: 'ask',
            label: 'Ask Orvyn',
            hint: 'Anything, in your words',
            icon: Sparkles,
            module: 'assistant' as const,
            run: () => actions.openCommand('Ask anything…'),
          },
        ]
      : []),
    ...(has('today')
      ? [
          {
            key: 'task',
            label: 'Task',
            hint: '“dentist fri 11 for 45m”',
            icon: CheckCircle2,
            module: 'today' as const,
            run: () => actions.openCommand('Add a task — “call mum tomorrow 7pm”'),
          },
        ]
      : []),
    ...(has('money')
      ? [
          {
            key: 'spend',
            label: 'Spend',
            hint: '₹450 zomato yesterday',
            icon: Wallet,
            module: 'money' as const,
            run: () => router.push('/money?add=spend'),
          },
        ]
      : []),
    ...(has('drop')
      ? [
          {
            key: 'note',
            label: 'Note to Drop',
            hint: 'Text, a link or a file',
            icon: ArrowDownToLine,
            module: 'drop' as const,
            run: () => router.push('/drop?add=note'),
          },
        ]
      : []),
    ...(has('money')
      ? [
          {
            key: 'scan',
            label: 'Scan a bill',
            hint: 'A photo becomes an expense',
            icon: ScanLine,
            module: 'money' as const,
            run: () => router.push('/money?add=scan'),
          },
        ]
      : []),
    ...(has('assistant')
      ? [
          {
            key: 'say',
            label: 'Say it',
            hint: 'Speak; ORVYN files it',
            icon: Mic,
            module: 'assistant' as const,
            run: () => router.push('/assistant?voice=1'),
          },
        ]
      : []),
  ];
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[55]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <button
            aria-label="Close"
            tabIndex={-1}
            className="absolute inset-0 bg-orv-scrim lg:bg-transparent"
            onClick={onClose}
          />
          <motion.div
            role="menu"
            aria-label="New"
            initial={{ y: 12, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 8, opacity: 0 }}
            transition={spring.snappy}
            className="absolute bottom-[calc(144px+env(safe-area-inset-bottom))] right-4 w-[min(300px,calc(100vw-32px))] rounded-orv-lg border border-orv-edge bg-orv-card p-1.5 shadow-[var(--orv-shadow-big)] sm:bottom-auto sm:right-5 sm:top-14 lg:left-[150px] lg:right-auto lg:top-[86px]"
          >
            {items.map((a, i) => (
              <button
                key={a.key}
                role="menuitem"
                type="button"
                autoFocus={i === 0}
                onClick={() => {
                  onClose();
                  a.run();
                }}
                className="flex w-full items-center gap-3 rounded-orv-md px-2 py-2 text-left hover:bg-orv-chip focus-visible:bg-orv-chip"
              >
                <span
                  aria-hidden
                  className="grid size-9 shrink-0 place-items-center rounded-orv-sm"
                  style={{ background: fill(a.module), color: onFill(a.module) }}
                >
                  <a.icon size={18} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold leading-tight">{a.label}</span>
                  <span className="block truncate text-[12px] text-orv-muted">{a.hint}</span>
                </span>
              </button>
            ))}
          </motion.div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute bottom-[calc(76px+env(safe-area-inset-bottom))] right-4 grid size-14 place-items-center rounded-[16px] bg-orv-ink text-orv-ink-on shadow-[var(--orv-shadow-big)] sm:hidden"
          >
            <X size={22} aria-hidden />
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------------------------------------- spaces sheet
export function SpacesSheet({
  open,
  onClose,
  spaces,
  counts,
}: {
  open: boolean;
  onClose(): void;
  spaces: Space[];
  counts: Record<string, number>;
}) {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [pins, toggle] = usePins();
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  useEffect(() => {
    if (open) setQ('');
  }, [open]);
  const list = spaces.filter((s) => s.label.toLowerCase().includes(q.trim().toLowerCase()));
  const ordered = [...list.filter((s) => pins.includes(s.key)), ...list.filter((s) => !pins.includes(s.key))];
  const go = (s: Space) => {
    onClose();
    router.push(s.href);
  };
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[55] sm:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <button
            aria-label="Close"
            tabIndex={-1}
            className="absolute inset-0 bg-orv-scrim"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Spaces"
            initial={{ y: 60 }}
            animate={{ y: 0 }}
            exit={{ y: 80, opacity: 0 }}
            transition={spring.smooth}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.4 }}
            onDragEnd={(_, i) => i.offset.y > 90 && onClose()}
            className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-orv-xl bg-orv-card px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-2 shadow-[var(--orv-shadow-big)]"
          >
            <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-orv-edge" />
            <div className="field-ring mb-3 flex h-10 items-center gap-2 rounded-orv-md px-3">
              <Search size={16} className="text-orv-faint" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && ordered[0] && go(ordered[0])}
                placeholder="Find a space"
                aria-label="Find a space"
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-orv-faint"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {ordered.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onPointerDown={() => {
                    held.current = false;
                    hold.current = setTimeout(() => {
                      held.current = true;
                      const on = toggle(s.key);
                      navigator.vibrate?.(12);
                      toast({ title: on ? `${s.label} pinned` : `${s.label} unpinned`, duration: 1800 });
                    }, 480);
                  }}
                  onPointerUp={() => hold.current && clearTimeout(hold.current)}
                  onPointerLeave={() => hold.current && clearTimeout(hold.current)}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => !held.current && go(s)}
                  className="relative flex aspect-[1/0.86] flex-col justify-between rounded-orv-lg p-2.5 text-left"
                  style={{ background: fill(s.module), color: onFill(s.module) }}
                >
                  <s.icon size={20} aria-hidden />
                  <span>
                    <span className="num block text-[22px] leading-none">
                      {counts[s.key] ? fmt(counts[s.key]!) : ''}
                    </span>
                    <span className="block truncate text-[13px] font-semibold">
                      {s.label.replace('IPO desk', 'IPO')}
                    </span>
                  </span>
                  {pins.includes(s.key) ? (
                    <Pin size={13} aria-label="Pinned" className="absolute right-2 top-2.5 opacity-80" />
                  ) : null}
                </button>
              ))}
            </div>
            <p className="mt-3 text-center text-[12px] text-orv-faint">Hold a space to pin it to the top.</p>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
