'use client';

import type { ApplyHome } from '@orvyn/contracts';
import type { ModuleKey } from '@orvyn/design-tokens';
import {
  Activity,
  ArrowDownToLine,
  Bell,
  BriefcaseBusiness,
  BookOpen,
  CalendarCheck2,
  Home,
  KeyRound,
  LayoutGrid,
  Mail,
  MessagesSquare,
  Plus,
  Receipt,
  Search,
  Settings,
  Shield,
  Sparkles,
  SquareTerminal,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { type CaptureSeed, CommandBar } from '@/components/command-bar';
import { MeetingHost } from '@/components/connections';
import { Ic, type IconName } from '@/components/home/icons';
import { InkMark } from '@/components/logo';
import { NotificationCenter } from '@/components/notification-center';
import { Avatar, Sheet } from '@/components/ui/bits';
import { CaptureButton, LoadingMark } from '@/components/ui/capture';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { NotificationsProvider, useNotifications } from '@/lib/notifications';
import { realtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import { Shell as ShellContext } from '@/lib/shell';
import { DropProvider } from '@/lib/drop';
import { LibraryProvider } from '@/lib/library';
import { VaultProvider } from '@/lib/vault';
import { MoneyProvider } from '@/lib/money';
import { SyncProvider, useSync } from '@/lib/sync';
import { groupTasks, TodayProvider, useTodayMaybe } from '@/lib/today';
import { useChatDelivery } from '@/lib/chat';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (status === 'signedOut') router.replace('/sign-in');
  }, [status, router]);
  if (status !== 'signedIn') return <Splash />;
  return (
    <NotificationsProvider>
      <SyncProvider>
        <MaybeToday>
          <MaybeMoney>
            <MaybeDrop>
              <MaybeLibrary>
                <MaybeVault>
                  <Shell>{children}</Shell>
                </MaybeVault>
              </MaybeLibrary>
            </MaybeDrop>
          </MaybeMoney>
        </MaybeToday>
      </SyncProvider>
    </NotificationsProvider>
  );
}

/** Today syncs app-wide (so the command bar can add tasks anywhere) — only for people who have it. */
function MaybeToday({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return me?.role === 'owner' || me?.entitlements.includes('today') ? (
    <TodayProvider>{children}</TodayProvider>
  ) : (
    children
  );
}

function MaybeMoney({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return me?.role === 'owner' || me?.entitlements.includes('money') ? (
    <MoneyProvider>{children}</MoneyProvider>
  ) : (
    children
  );
}

function MaybeDrop({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return me?.role === 'owner' || me?.entitlements.includes('drop') ? (
    <DropProvider>{children}</DropProvider>
  ) : (
    children
  );
}

function MaybeLibrary({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return me?.role === 'owner' || me?.entitlements.includes('library') ? (
    <LibraryProvider>{children}</LibraryProvider>
  ) : (
    children
  );
}

function MaybeVault({ children }: { children: ReactNode }) {
  const { me } = useSession();
  return me?.role === 'owner' || me?.entitlements.includes('vault') ? (
    <VaultProvider>{children}</VaultProvider>
  ) : (
    children
  );
}

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LoadingMark size={40} />
    </div>
  );
}

type Group = 'Daily' | 'Money' | 'Keep' | 'Devices' | 'You';
interface Place {
  href: string;
  label: string;
  icon: LucideIcon;
  module: ModuleKey;
  group: Group;
  /** the entitlement that switches it on; none = everyone */
  needs?: string;
  owner?: boolean;
}

/** Every place, grouped as in spec 0025 "Navigation". Entitlements decide what a person sees (the server enforces). */
const PLACES: Place[] = [
  { href: '/', label: 'Home', icon: Home, module: 'core', group: 'Daily' },
  { href: '/today', label: 'Today', icon: CalendarCheck2, module: 'today', group: 'Daily', needs: 'today' },
  { href: '/drop', label: 'Drop', icon: ArrowDownToLine, module: 'drop', group: 'Daily', needs: 'drop' },
  { href: '/mail', label: 'Mail', icon: Mail, module: 'mail', group: 'Daily', needs: 'today' },
  { href: '/chat', label: 'Chat', icon: MessagesSquare, module: 'chat', group: 'Daily', needs: 'chat' },
  {
    href: '/assistant',
    label: 'Assistant',
    icon: Sparkles,
    module: 'assistant',
    group: 'Daily',
    needs: 'assistant',
  },
  { href: '/apply', label: 'Apply', icon: BriefcaseBusiness, module: 'jobs', group: 'Daily', needs: 'jobs' },
  { href: '/money', label: 'Money', icon: Wallet, module: 'money', group: 'Money', needs: 'money' },
  { href: '/split', label: 'Split', icon: Receipt, module: 'split', group: 'Money', needs: 'split' },
  { href: '/ipo', label: 'IPO', icon: TrendingUp, module: 'ipo', group: 'Money', needs: 'ipo' },
  { href: '/library', label: 'Library', icon: BookOpen, module: 'library', group: 'Keep', needs: 'library' },
  { href: '/vault', label: 'Vault', icon: KeyRound, module: 'vault', group: 'Keep', needs: 'vault' },
  { href: '/day', label: 'My Day', icon: Activity, module: 'devices', group: 'Devices', needs: 'activity' },
  { href: '/pc', label: 'My PC', icon: SquareTerminal, module: 'devices', group: 'Devices', needs: 'pc' },
  { href: '/settings', label: 'Settings', icon: Settings, module: 'devices', group: 'You' },
  { href: '/admin', label: 'People', icon: Shield, module: 'devices', group: 'You', owner: true },
];
const GROUPS: Group[] = ['Daily', 'Money', 'Keep', 'Devices'];

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

function Shell({ children }: { children: ReactNode }) {
  const { me } = useSession();
  // a message from someone else counts as delivered while ORVYN is open anywhere (spec 0015)
  useChatDelivery(me?.id, !!(me?.role === 'owner' || me?.entitlements.includes('chat')));
  const pathname = usePathname();
  const n = useNotifications();
  const [command, setCommand] = useState(false);
  const [seed, setSeed] = useState<CaptureSeed | undefined>();
  const [dragging, setDragging] = useState(false);
  const [bell, setBell] = useState(false);
  const [spaces, setSpaces] = useState(false);
  // Home (spec 0038) has a slim rail of its own, and its header carries the search and the account
  const home = pathname === '/';
  const [dots, putDots] = useState<string[]>([]);
  const setDots = useCallback((d: string[]) => putDots(d), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommand((v) => !v);
        return;
      }
      // C = Capture, unless typing or a page took the key first (Today uses C for a new task)
      if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented) {
        if (isTyping(e.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        e.preventDefault();
        setCommand(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setSpaces(false), [pathname]);

  // spec 0028 §B: a file or photo dropped or pasted anywhere opens Capture with it, read in place. A page that takes
  // the file itself (Drop's composer, a chat) handles it first and marks the event as handled.
  useEffect(() => {
    let depth = 0;
    const withFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!withFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!withFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (withFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (e.defaultPrevented || !files.length) return;
      e.preventDefault();
      setSeed({ n: Date.now(), files });
      setCommand(true);
    };
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (e.defaultPrevented || !files.length || isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      setSeed({ n: Date.now(), files });
      setCommand(true);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);

  const places = PLACES.filter((p) =>
    p.owner ? me?.role === 'owner' : !p.needs || me?.role === 'owner' || me?.entitlements.includes(p.needs),
  );
  const has = (href: string) => places.some((p) => p.href === href);
  const mailCount = useMailCount(has('/mail'));
  const today = useTodayMaybe();
  const todayCount = useMemo(() => {
    if (!today?.ready) return 0;
    const g = groupTasks(today.tasks, new Date());
    return g.overdue.length + g.today.length;
  }, [today?.ready, today?.tasks]);
  const applyCount = useApplyCount(has('/apply'));
  const counts: Record<string, number> = {
    '/today': todayCount,
    '/mail': mailCount,
    '/apply': applyCount,
  };
  const active = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const shell = {
    openCommand: () => setCommand(true),
    openBell: () => setBell(true),
    unread: n.unread,
    more: places.filter((p) => p.href !== '/' && !RAIL.some((r) => r.href === p.href)),
    has,
    setDots,
  };

  return (
    <ShellContext.Provider value={shell}>
      <div className="flex min-h-dvh">
        {home ? <HomeRail has={has} dots={dots} /> : null}
        {/* ≥ 1024: the 280 px sidebar */}
        <aside
          aria-label="Sidebar"
          className={cn(
            'sticky top-0 hidden h-dvh w-orv-sidebar shrink-0 flex-col gap-4 border-r border-orv-line bg-orv-bg px-4 py-5',
            !home && 'lg:flex',
          )}
        >
          <div className="flex shrink-0 items-center gap-2.5 px-2">
            <InkMark size={30} />
            <span className="flex-1 text-[16px] font-semibold tracking-[0.06em]">ORVYN</span>
            <BellButton count={n.unread} onClick={() => setBell(true)} />
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            <button
              type="button"
              onClick={() => setCommand(true)}
              className="flex h-10 items-center gap-2.5 rounded-orv-md border border-orv-line bg-orv-surface px-3 text-[14px] text-orv-text2 shadow-orv-sm transition-colors hover:border-orv-line-strong hover:text-orv-text"
            >
              <Search size={16} aria-hidden />
              <span className="flex-1 text-left">Search or ask</span>
              <kbd className="orv-kbd">⌘K</kbd>
            </button>
            <button
              type="button"
              onClick={() => setCommand(true)}
              className="flex h-10 items-center gap-2.5 rounded-orv-md bg-orv-accent-fill px-3 text-[14px] font-semibold text-orv-on-accent shadow-orv-sm transition-[filter] hover:brightness-110"
            >
              <Plus size={17} strokeWidth={2.2} aria-hidden />
              <span className="flex-1 text-left">Capture</span>
              <kbd className="orv-kbd !border-[color-mix(in_srgb,var(--orv-on-accent)_45%,transparent)] !bg-transparent !text-orv-on-accent">
                C
              </kbd>
            </button>
          </div>
          <nav aria-label="Main" className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-2">
            {GROUPS.map((g) => {
              const items = places.filter((p) => p.group === g);
              if (!items.length) return null;
              return (
                <div key={g} className="flex flex-col gap-0.5">
                  {g !== 'Daily' ? (
                    <span className="px-3 pb-1.5 pt-4 text-label uppercase text-orv-text2">{g}</span>
                  ) : null}
                  {items.map((p) => (
                    <SideLink key={p.href} place={p} active={active(p.href)} count={counts[p.href]} />
                  ))}
                </div>
              );
            })}
            <div className="mt-auto flex flex-col gap-0.5 pt-4">
              {places
                .filter((p) => p.group === 'You')
                .map((p) => (
                  <SideLink key={p.href} place={p} active={active(p.href)} quiet />
                ))}
            </div>
          </nav>
          <Account />
        </aside>

        {/* 768–1023: a 72 px icon rail */}
        <aside
          aria-label="Rail"
          className={cn(
            'sticky top-0 hidden h-dvh w-[72px] shrink-0 flex-col items-center gap-2 border-r border-orv-line bg-orv-bg py-4 lg:hidden',
            !home && 'md:flex',
          )}
        >
          <InkMark size={30} className="mb-1" />
          <button
            type="button"
            aria-label="Search or ask"
            onClick={() => setCommand(true)}
            className="grid size-10 place-items-center rounded-orv-md border border-orv-line bg-orv-surface text-orv-text2 hover:text-orv-text"
          >
            <Search size={18} />
          </button>
          <CaptureButton size={40} onClick={() => setCommand(true)} className="!shadow-orv-sm" />
          <nav
            aria-label="Main"
            className="mt-2 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto"
          >
            {places
              .filter((p) => p.group !== 'You')
              .map((p) => (
                <RailLink key={p.href} place={p} active={active(p.href)} count={counts[p.href]} />
              ))}
          </nav>
          <div className="flex flex-col items-center gap-1">
            {places
              .filter((p) => p.group === 'You')
              .map((p) => (
                <RailLink key={p.href} place={p} active={active(p.href)} />
              ))}
            <BellButton count={n.unread} onClick={() => setBell(true)} />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* < 768: a slim top row (mark and bell); places live in the dock */}
          <div
            className={cn(
              'flex items-center gap-2.5 px-4 pb-1 pt-[max(0.75rem,env(safe-area-inset-top))] md:hidden',
              home && 'hidden',
            )}
          >
            <InkMark size={28} />
            <span className="flex-1 text-[15px] font-semibold tracking-[0.06em]">ORVYN</span>
            <BellButton count={n.unread} onClick={() => setBell(true)} />
          </div>
          <main
            className={cn(
              'mx-auto w-full min-w-0 flex-1 px-4 pb-32',
              home
                ? 'max-w-[1336px] pt-[max(1.125rem,env(safe-area-inset-top))] md:px-7 md:pb-8 md:pt-5'
                : 'pt-3 md:px-8 md:pb-10 md:pt-8 xl:px-10',
              // Today uses the whole screen (spec 0033)
              pathname !== '/today' && !home && 'max-w-[1320px]',
            )}
          >
            {children}
          </main>
        </div>
        <MeetingHost />

        {/* < 768: the floating dock, Capture in the thumb's reach */}
        <nav
          aria-label="Dock"
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex h-16 items-center justify-around rounded-orv-xl bg-orv-inverse px-1.5 text-orv-on-inverse shadow-orv-float md:hidden dark:border dark:border-orv-line-strong dark:bg-orv-raised dark:text-orv-text"
        >
          <DockLink href="/" label="Home" active={pathname === '/'} icon={Home} />
          {has('/today') ? (
            <DockLink href="/today" label="Today" active={active('/today')} icon={CalendarCheck2} />
          ) : (
            <span className="w-14" aria-hidden />
          )}
          <CaptureButton label="Capture" onClick={() => setCommand(true)} className="!shadow-none" />
          {has('/money') ? (
            <DockLink href="/money" label="Money" active={active('/money')} icon={Wallet} />
          ) : (
            <span className="w-14" aria-hidden />
          )}
          <button
            type="button"
            onClick={() => setSpaces(true)}
            aria-haspopup="dialog"
            className={cn(
              'flex w-14 flex-col items-center gap-[3px] text-[11px] font-medium transition-opacity',
              spaces ? 'opacity-100' : 'opacity-60 hover:opacity-100',
            )}
          >
            <LayoutGrid size={22} strokeWidth={1.75} aria-hidden />
            Spaces
          </button>
        </nav>
        <SpacesSheet open={spaces} onClose={() => setSpaces(false)} places={places} counts={counts} />

        <CommandBar open={command} onClose={() => setCommand(false)} seed={seed} />
        {dragging && !command ? (
          <div
            aria-hidden
            className="pointer-events-none fixed inset-3 z-[60] grid place-items-center rounded-orv-xl border-2 border-dashed border-orv-accent-fill bg-orv-scrim"
          >
            <span className="glass-float flex items-center gap-2.5 px-5 py-3 text-[15px] font-semibold">
              <Plus size={18} className="text-orv-accent-ink" /> Drop to capture — ORVYN reads it
            </span>
          </div>
        ) : null}
        <NotificationCenter open={bell} onClose={() => setBell(false)} />
      </div>
    </ShellContext.Provider>
  );
}

/** Home's rail, as drawn (spec 0038): eleven places, a dot where something is new. */
const RAIL: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/today', label: 'Today', icon: 'today' },
  { href: '/mail', label: 'Mail', icon: 'mail' },
  { href: '/chat', label: 'Chat', icon: 'chat' },
  { href: '/assistant', label: 'Assistant', icon: 'spark' },
  { href: '/money', label: 'Money', icon: 'money' },
  { href: '/split', label: 'Split', icon: 'split' },
  { href: '/ipo', label: 'IPO desk', icon: 'ipo' },
  { href: '/library', label: 'Library', icon: 'library' },
  { href: '/vault', label: 'Vault', icon: 'vault' },
  { href: '/pc', label: 'My PC', icon: 'pc' },
];

function HomeRail({ has, dots }: { has(href: string): boolean; dots: string[] }) {
  return (
    <div className="hidden w-16 shrink-0 border-r border-orv-line md:block">
      <nav
        aria-label="Main"
        className="sticky top-0 flex h-dvh flex-col items-center gap-1.5 overflow-y-auto py-4 [scrollbar-width:none]"
      >
        <span
          aria-hidden
          className="mb-3.5 grid size-[34px] flex-none place-items-center rounded-[11px] bg-orv-inverse font-semibold text-orv-on-inverse"
        >
          O
        </span>
        {RAIL.filter((p) => has(p.href)).map((p) => (
          <Link
            key={p.href}
            href={p.href}
            aria-label={p.label}
            title={p.label}
            aria-current={p.href === '/' ? 'page' : undefined}
            className={cn(
              'relative grid size-10 flex-none place-items-center rounded-[12px] transition-colors',
              p.href === '/'
                ? 'bg-orv-accent-soft text-orv-accent-ink'
                : 'text-orv-text3 hover:bg-orv-fill hover:text-orv-text',
            )}
          >
            <Ic name={p.icon} size={19} width={1.75} />
            {dots.includes(p.href) ? (
              <span className="absolute right-1.5 top-1.5 size-[11px] rounded-full border-2 border-orv-bg bg-orv-danger">
                <span className="sr-only">new</span>
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function SideLink({
  place: p,
  active,
  count,
  quiet,
}: {
  place: Place;
  active: boolean;
  count?: number;
  quiet?: boolean;
}) {
  const Icon = p.icon;
  return (
    <Link
      href={p.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-[38px] shrink-0 items-center gap-3 rounded-orv-sm px-2.5 text-[14px] transition-colors',
        active
          ? 'bg-orv-surface font-semibold text-orv-text shadow-orv-sm ring-1 ring-orv-line'
          : 'font-medium text-orv-text hover:bg-orv-fill',
      )}
    >
      {quiet ? (
        <span className="grid size-[26px] shrink-0 place-items-center text-orv-text2">
          <Icon size={16} strokeWidth={1.75} aria-hidden />
        </span>
      ) : (
        <span
          data-module={p.module}
          className={cn(
            'tile size-[26px] !rounded-[8px]',
            active && '!bg-orv-accent-soft !text-orv-accent-ink',
          )}
        >
          <Icon size={15} strokeWidth={2} aria-hidden />
        </span>
      )}
      <span className="flex-1 truncate">{p.label}</span>
      {count ? (
        <span
          className="tabular min-w-[22px] rounded-full bg-orv-fill px-1.5 text-center text-caption font-semibold text-orv-text2"
          aria-label={`${count} ${p.href === '/mail' ? 'important' : 'open'}`}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}

function RailLink({ place: p, active, count }: { place: Place; active: boolean; count?: number }) {
  const Icon = p.icon;
  return (
    <Link
      href={p.href}
      aria-current={active ? 'page' : undefined}
      aria-label={count ? `${p.label}, ${count}` : p.label}
      title={p.label}
      className={cn(
        'relative grid size-11 shrink-0 place-items-center rounded-orv-md transition-colors',
        active ? 'bg-orv-surface shadow-orv-sm ring-1 ring-orv-line' : 'hover:bg-orv-fill',
      )}
    >
      <span
        data-module={p.module}
        className={cn('tile size-[30px]', active && '!bg-orv-accent-soft !text-orv-accent-ink')}
      >
        <Icon size={16} strokeWidth={2} aria-hidden />
      </span>
      {count ? (
        <span className="tabular absolute right-0 top-0 min-w-[18px] rounded-full bg-orv-accent-fill px-1 text-center text-[11px] font-semibold leading-[18px] text-orv-on-accent">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </Link>
  );
}

/** You, and whether everything has reached the server. */
function Account() {
  const { me } = useSession();
  const { pending } = useSync();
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
  const state = !online ? 'Offline' : pending ? `${pending} waiting to sync` : 'Synced';
  return (
    <Link
      href="/settings"
      className="flex shrink-0 items-center gap-2.5 rounded-orv-md border border-orv-line bg-orv-surface p-2.5 transition-colors hover:border-orv-line-strong"
    >
      <Avatar name={me?.name || me?.email || '?'} src={me?.avatarUrl} size={34} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-semibold">{me?.name || 'You'}</span>
        <span className="flex items-center gap-1.5 text-caption text-orv-text2" aria-live="polite">
          <span
            aria-hidden
            className={cn(
              'size-1.5 rounded-full',
              !online ? 'bg-orv-warning' : pending ? 'bg-orv-accent-fill' : 'bg-orv-success',
            )}
          />
          {state}
        </span>
      </span>
    </Link>
  );
}

function BellButton({ count, onClick }: { count: number; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
      className="relative grid size-[34px] shrink-0 place-items-center rounded-orv-sm border border-orv-line bg-orv-surface text-orv-text transition-colors hover:border-orv-line-strong"
    >
      <Bell size={16} strokeWidth={1.9} aria-hidden />
      {count ? (
        <span className="tabular absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-orv-accent-fill px-1 text-center text-[11px] font-semibold leading-[18px] text-orv-on-accent">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </button>
  );
}

function DockLink({
  href,
  label,
  icon: Icon,
  active,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-14 flex-col items-center gap-[3px] text-[11px] transition-opacity',
        active ? 'font-semibold opacity-100' : 'font-medium opacity-60 hover:opacity-100',
      )}
    >
      <Icon size={22} strokeWidth={1.75} aria-hidden />
      {label}
    </Link>
  );
}

/** Spaces (phone): every other place, searchable, as a grid of tiles. */
function SpacesSheet({
  open,
  onClose,
  places,
  counts,
}: {
  open: boolean;
  onClose(): void;
  places: Place[];
  counts: Record<string, number>;
}) {
  const [q, setQ] = useState('');
  useEffect(() => {
    if (open) setQ('');
  }, [open]);
  const shown = places.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Sheet open={open} onClose={onClose} title="Spaces">
      <div className="flex flex-col gap-4">
        <label className="field-ring flex h-11 items-center gap-2 rounded-orv-md px-3">
          <Search size={16} className="text-orv-text2" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a place"
            aria-label="Find a place"
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-orv-text3"
          />
        </label>
        <ul className="grid grid-cols-3 gap-2" aria-label="Places">
          {shown.map((p) => {
            const Icon = p.icon;
            return (
              <li key={p.href}>
                <Link
                  href={p.href}
                  onClick={onClose}
                  className="relative flex h-24 flex-col items-center justify-center gap-2 rounded-orv-md border border-orv-line bg-orv-raised text-[13px] font-medium transition-colors hover:border-orv-line-strong"
                >
                  <span data-module={p.module} className="tile size-10 !rounded-[12px]">
                    <Icon size={20} strokeWidth={1.9} aria-hidden />
                  </span>
                  {p.label}
                  {counts[p.href] ? (
                    <span className="tabular absolute right-2 top-2 rounded-full bg-orv-fill px-1.5 text-caption font-semibold text-orv-text2">
                      {counts[p.href]}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}

/** The important mail count for the sidebar (D-0018-6): on open, on focus, and every five minutes. */
/** Applications that wait for me. */
function useApplyCount(on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void api<ApplyHome>('/apply').then(
        (h) => setN(h.items.filter((a) => a.state === 'needs_me' || a.state === 'ready').length),
        () => undefined,
      );
    load();
    const off = realtime?.on((m) => {
      if (m.type !== 'apply.changed') return;
      clearTimeout(soon);
      soon = setTimeout(load, 1500);
    });
    return () => {
      clearTimeout(soon);
      off?.();
    };
  }, [on]);
  return n;
}

function useMailCount(on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const load = () =>
      void api<{ important: number }>('/inbox/counts').then(
        (c) => setN(c.important),
        () => undefined,
      );
    load();
    const t = setInterval(load, 5 * 60_000);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', load);
    };
  }, [on]);
  return n;
}
