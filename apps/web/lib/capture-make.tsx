'use client';

import type { Candidate, CaptureItem, RouteContext } from '@orvyn/capture';
import { formatMoney } from '@orvyn/contracts';
import { occurredAtFor } from '@orvyn/money';
import type { Parsed } from '@orvyn/today-parse';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from './api';
import { featuresOf, type Made, pushRecent, readRecent, RECENT_KEY, toastTitle } from './capture';
import { useDropMaybe } from './drop';
import { useLibraryMaybe } from './library';
import { useMoneyMaybe } from './money';
import { useSession } from './session';
import { taskFields } from './smart-task';
import { localDay, useTodayMaybe } from './today';
import { dayWords } from './work';

/** What the person changed in the preview before adding. */
export interface Edits {
  /** an undated task planned for today instead of the Inbox */
  today?: boolean;
  categoryId?: string | null;
  accountId?: string | null;
}
export interface ToMake {
  item: CaptureItem;
  pick: Candidate;
  edits?: Edits;
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const PREFIX = /^(task|todo|to-do)\s*:\s*/i;
const hostOf = (u: string) =>
  u
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0] ?? u;
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** The router's context from what this person has: their zone, features, categories, accounts and projects. */
export function useRouteContext(): RouteContext {
  const { me } = useSession();
  const today = useTodayMaybe();
  const money = useMoneyMaybe();
  const timeZone = today?.settings?.timeZone ?? zone();
  return useMemo(
    () => ({
      now: new Date(),
      timeZone,
      features: featuresOf(me),
      categories: money?.categories.filter((c) => !c.archived),
      accounts: money?.accounts.filter((a) => !a.archived),
      projects: today?.projects,
    }),
    [timeZone, me, money?.categories, money?.accounts, today?.projects],
  );
}

/** "Just captured" (spec 0028 §B5): the last three things made, on this device, shared by every capture place. */
export function useRecent(): [Made[], (made: Made[] | ((l: Made[]) => Made[])) => void] {
  const [list, setList] = useState<Made[]>([]);
  useEffect(() => {
    const read = () => setList(readRecent(localStorage.getItem(RECENT_KEY)));
    read();
    window.addEventListener('orvyn:capture-recent', read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener('orvyn:capture-recent', read);
      window.removeEventListener('storage', read);
    };
  }, []);
  const set = useCallback((next: Made[] | ((l: Made[]) => Made[])) => {
    const now = readRecent(localStorage.getItem(RECENT_KEY));
    const v = typeof next === 'function' ? next(now) : next;
    localStorage.setItem(RECENT_KEY, JSON.stringify(v));
    window.dispatchEvent(new Event('orvyn:capture-recent'));
  }, []);
  return [list, set];
}

/**
 * Makes what the preview shows (spec 0028 §B4): tasks, events, payments and notes are created at once (no Drop item —
 * the rules read them); undated tasks go to the Inbox. A task the rules weren't sure about is read by the server first
 * (`POST /today/parse`, with AI), falling back to the rules offline. One toast with Undo covers everything made.
 */
export function useCaptureMaker(source = 'orb') {
  const today = useTodayMaybe();
  const money = useMoneyMaybe();
  const library = useLibraryMaybe();
  const drop = useDropMaybe();
  const toast = useToast();
  const [, setRecent] = useRecent();
  const timeZone = today?.settings?.timeZone ?? zone();

  const makeOne = useCallback(
    async ({ item, pick, edits = {} }: ToMake): Promise<Made | null> => {
      const now = new Date();
      const at = Date.now();
      const task = async (p: Parsed, notes?: string, kind: Made['kind'] = 'task'): Promise<Made | null> => {
        if (!today) return null;
        const f = taskFields(p, edits.today ? localDay(now) : null);
        if (p.projectName) f.projectId = await today.addProject(p.projectName);
        if (notes) f.notes = f.notes ? `${f.notes}\n${notes}` : notes;
        const id = await today.addTask({ ...f, title: f.title || item.text, timeZone, source });
        const day = f.dueAt ? localDay(new Date(f.dueAt)) : f.dueDate;
        return {
          id,
          entity: 'task',
          kind,
          label: f.title || item.text,
          detail: day ? `${dayWords(day)}${f.dueAt ? ` · ${time(f.dueAt)}` : ''}` : 'Inbox',
          path: day ? '/today' : '/today?view=inbox',
          at,
        };
      };
      const note = async (title: string, text: string, kind: Made['kind'] = 'note'): Promise<Made | null> => {
        if (!library) return null;
        const id = await library.addNote({ title: title.slice(0, 200), text });
        return { id, entity: 'note', kind, label: title, detail: 'Library', path: '/library', at };
      };
      switch (pick.kind) {
        case 'task': {
          let p = pick.task;
          if (pick.unread && navigator.onLine)
            p = await api<Parsed>('/today/parse', {
              method: 'POST',
              body: { text: item.text.replace(PREFIX, ''), ai: true },
            }).catch(() => pick.task);
          return task(p);
        }
        case 'event': {
          if (!today) return null;
          const id = await today.addEvent({ title: pick.title, start: pick.start, end: pick.end, timeZone });
          const day = localDay(new Date(pick.start));
          return {
            id,
            entity: 'event',
            kind: 'event',
            label: pick.title,
            detail: `${dayWords(day)} · ${time(pick.start)}–${time(pick.end)}`,
            path: '/today',
            at,
          };
        }
        case 'expense':
        case 'income': {
          if (!money) return null;
          const s = pick.spend;
          const categoryId = edits.categoryId !== undefined ? edits.categoryId : pick.categoryId;
          const id = await money.addTransaction({
            amountMinor: s.amountMinor,
            direction: pick.kind === 'income' ? 'credit' : 'debit',
            merchant: s.merchant,
            note: s.note,
            categoryId,
            accountId: edits.accountId !== undefined ? edits.accountId : pick.accountId,
            occurredAt: occurredAtFor(s, now, timeZone).toISOString(),
            source: 'manual',
          });
          const cat = money.categories.find((c) => c.id === categoryId)?.name;
          return {
            id,
            entity: 'payment',
            kind: pick.kind,
            label: `${formatMoney(s.amountMinor)}${s.merchant ? ` · ${s.merchant}` : ''}`,
            detail: cat ?? (pick.kind === 'income' ? 'Received' : 'Payment'),
            path: '/money',
            at,
          };
        }
        case 'note':
          return note(pick.title, pick.text);
        case 'link': {
          if (pick.suggested === 'task' || !library) {
            const t = item.candidates.find((c) => c.kind === 'task');
            if (t?.kind === 'task') return task(t.task, pick.url, 'link');
          }
          const title = pick.title
            ? pick.title.charAt(0).toUpperCase() + pick.title.slice(1)
            : hostOf(pick.url);
          return note(title, pick.title ? `${pick.title}\n\n${pick.url}` : pick.url, 'link');
        }
        default:
          return null;
      }
    },
    [today, money, library, timeZone, source],
  );

  const undo = useCallback(
    async (made: readonly Made[]) => {
      for (const m of made) {
        if (m.entity === 'task') await today?.removeTask(m.id);
        if (m.entity === 'event') await today?.removeEvent(m.id);
        if (m.entity === 'payment') await money?.removeTransaction(m.id);
        if (m.entity === 'note') await library?.remove(m.id);
        if (m.entity === 'drop') {
          const it = drop?.items.find((i) => i.id === m.id);
          if (it) await drop?.dismiss(it);
        }
      }
      setRecent((l) => l.filter((x) => !made.some((m) => m.id === x.id)));
    },
    [today, money, library, drop, setRecent],
  );

  /** Make them all; one toast with Undo for everything. Returns what was made. */
  const make = useCallback(
    async (list: readonly ToMake[]): Promise<Made[]> => {
      const made: Made[] = [];
      for (const x of list) {
        const m = await makeOne(x);
        if (m) made.push(m);
      }
      if (!made.length) return made;
      setRecent((l) => pushRecent(l, made));
      toast({
        title: toastTitle(made),
        body: made.map((m) => m.label).join(' · '),
        tone: 'success',
        action: { label: 'Undo', run: () => void undo(made) },
      });
      return made;
    },
    [makeOne, setRecent, toast, undo],
  );

  /** Something made elsewhere in the bar (a confirmed Drop proposal, a dropped text) joins "Just captured". */
  const remember = useCallback((m: Made) => setRecent((l) => pushRecent(l, [m])), [setRecent]);

  return { make, undo, remember };
}
