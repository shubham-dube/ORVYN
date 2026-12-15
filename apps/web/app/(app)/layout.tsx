'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { CommandBar } from '@/components/command-bar';
import { MeetingHost } from '@/components/connections';
import { Loader } from '@/components/logo';
import { NotificationCenter } from '@/components/notification-center';
import { api } from '@/lib/api';
import { FabProvider, useFabSpec } from '@/lib/fab';
import { spaceOf, spacesFor } from '@/lib/spaces';
import {
  BottomBar,
  Fab,
  FabMenu,
  PhoneHeader,
  Rail,
  type ShellActions,
  Sidebar,
  SpacesSheet,
  TopBar,
  useSpaceCounts,
} from '@/components/shell';
import { NotificationsProvider } from '@/lib/notifications';
import { useSession } from '@/lib/session';
import { DropProvider } from '@/lib/drop';
import { LibraryProvider } from '@/lib/library';
import { VaultProvider } from '@/lib/vault';
import { MoneyProvider } from '@/lib/money';
import { SyncProvider } from '@/lib/sync';
import { TodayProvider } from '@/lib/today';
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
    <div className="grid min-h-dvh place-items-center text-orv-text">
      <Loader size={32} label="Loading" />
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { me } = useSession();
  // a message from someone else counts as delivered while ORVYN is open anywhere (spec 0015)
  useChatDelivery(me?.id, !!(me?.role === 'owner' || me?.entitlements.includes('chat')));
  const pathname = usePathname();
  const [command, setCommand] = useState<{ open: boolean; hint?: string }>({ open: false });
  const [bell, setBell] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const spaces = spacesFor(me);
  const space = spaceOf(pathname, spaces);
  const mailCount = useMailCount(spaces.some((x) => x.key === 'mail'));
  const counts = useSpaceCounts(mailCount);
  const actions: ShellActions = {
    openCommand: (hint) => setCommand({ open: true, hint }),
    openBell: () => setBell(true),
  };

  useEffect(() => {
    setMenu(false);
    setSheet(false);
  }, [pathname]);

  return (
    <FabProvider>
      <Keys onCommand={() => setCommand((c) => ({ open: !c.open }))} onMenu={() => setMenu(true)} />
      <div data-module={space.module} className="min-h-dvh bg-orv-bg sm:pl-[72px] lg:pl-[248px]">
        <Sidebar spaces={spaces} counts={counts} actions={actions} onPlus={() => setMenu(true)} />
        <Rail spaces={spaces} counts={counts} actions={actions} />
        <PhoneHeader spaces={spaces} actions={actions} />
        <TopBar spaces={spaces} actions={actions} onPlus={() => setMenu(true)} />
        <main className="mx-auto min-w-0 max-w-[1320px] px-3 pb-[calc(96px+env(safe-area-inset-bottom))] pt-3 sm:px-5 sm:pb-8 sm:pt-4">
          {children}
        </main>
        <BottomBar spaces={spaces} counts={counts} onSpaces={() => setSheet(true)} />
        <Fab onMenu={() => setMenu(true)} />
      </div>
      <MeetingHost />
      <FabMenu open={menu} onClose={() => setMenu(false)} actions={actions} />
      <SpacesSheet open={sheet} onClose={() => setSheet(false)} spaces={spaces} counts={counts} />
      <CommandBar open={command.open} hint={command.hint} onClose={() => setCommand({ open: false })} />
      <NotificationCenter open={bell} onClose={() => setBell(false)} />
    </FabProvider>
  );
}

/** ⌘K / Ctrl-K: ask or do anything · C: the screen's primary action (or the New menu) · /: search. */
function Keys({ onCommand, onMenu }: { onCommand(): void; onMenu(): void }) {
  const spec = useFabSpec();
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onCommand();
        return;
      }
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        typing(e.target) ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        if (spec) spec.run();
        else onMenu();
      } else if (e.key === '/') {
        e.preventDefault();
        onCommand();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spec, onCommand, onMenu]);
  return null;
}

/** The important mail count for the sidebar (D-0018-6): on open, on focus, and every five minutes. */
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
