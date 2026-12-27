'use client';

import type { DashNeed, HomeActResult, HomeAct, HomeView } from '@orvyn/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api, ApiError } from '@/lib/api';

/** The dashboard (spec 0038): everything in one call, again every minute while it is looked at. */
export function useHome() {
  const [home, setHome] = useState<HomeView | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(
    () =>
      api<HomeView>('/home').then(
        (v) => {
          setHome(v);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );
  useEffect(() => {
    void load();
    const again = () => document.visibilityState === 'visible' && void load();
    const t = setInterval(again, 60_000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', again);
    };
  }, [load]);
  return { home, failed, reload: load };
}

export const say = (e: unknown) => (e instanceof ApiError ? e.message : 'That didn’t work. Try again.');

const DONE: Partial<Record<HomeAct['kind'], string>> = {
  done: 'Done',
  task: 'Added to Today',
  file_payment: 'Filed',
  mark_paid: 'Marked paid',
  remind_tomorrow: 'I’ll remind you tomorrow',
  confirm_drop: 'Added',
  apply: 'Added to Today',
  applied: 'Marked applied',
  remind: 'Added to Today',
  approved: 'Approved',
  skip: 'Skipped',
};

/**
 * Doing and snoozing in place: the row goes at once and comes back if the server says no. A row stays hidden until an
 * answer from the server that is newer than the act.
 */
export function useNeeds(reload: () => Promise<unknown>) {
  const toast = useToast();
  const router = useRouter();
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  const hide = (id: string, on: boolean) =>
    setGone((g) => {
      const n = new Set(g);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const post = <T>(id: string, what: string, body?: unknown) =>
    api<T>(`/home/items/${encodeURIComponent(id)}/${what}`, { method: 'POST', body: body ?? {} });

  const open = (n: DashNeed, href?: string) => {
    if (!href && n.url) window.open(n.url, '_blank', 'noopener,noreferrer');
    else router.push(href ?? n.href);
  };
  const act = async (n: DashNeed, a: HomeAct | null = n.act, categoryId?: string) => {
    if (!a || a.kind === 'open') return open(n, a?.href);
    if (busy.current.has(n.id)) return;
    busy.current.add(n.id);
    // a message opens in a new tab, which a browser allows only straight from the click
    const tab = a.kind === 'nudge' ? window.open('', '_blank') : null;
    if (a.kind !== 'nudge') hide(n.id, true);
    try {
      const r = await post<HomeActResult>(n.id, 'act', {
        kind: a.kind,
        ...(categoryId ? { categoryId } : {}),
      });
      if (tab && r.href) tab.location.href = r.href;
      else tab?.close();
      const said = DONE[a.kind];
      if (said)
        toast({
          title: said,
          body: n.title,
          tone: 'success',
          // only what is hidden can be undone; the rest is kept by its own place
          ...(a.kind === 'mark_paid' ? { action: { label: 'Undo', run: () => void undo(n.id) } } : {}),
        });
      await reload();
      hide(n.id, false);
    } catch (e) {
      tab?.close();
      hide(n.id, false);
      toast({ title: say(e), tone: 'danger' });
    } finally {
      busy.current.delete(n.id);
    }
  };
  const undo = async (id: string) => {
    try {
      await post(id, 'restore');
      hide(id, false);
      await reload();
    } catch (e) {
      toast({ title: say(e), tone: 'danger' });
    }
  };
  const snooze = async (n: DashNeed) => {
    hide(n.id, true);
    try {
      await post(n.id, 'snooze');
      toast({
        title: 'Back tomorrow at 9',
        body: n.title,
        action: { label: 'Undo', run: () => void undo(n.id) },
      });
      await reload();
      hide(n.id, false);
    } catch (e) {
      hide(n.id, false);
      toast({ title: say(e), tone: 'danger' });
    }
  };
  return { gone, act, snooze, open };
}
export type NeedsApi = ReturnType<typeof useNeeds>;
