'use client';

import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api, ApiError } from '@/lib/api';

/** One screen's data: loaded once, again on request and when the window comes back. */
export function useIpo<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [path]);
  useEffect(() => {
    setData(null);
    setFailed(false);
    void load();
  }, [load]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [load]);
  return { data, setData, failed: failed && data === null, load };
}

/** Runs something that changes data: a toast when it fails, and which one is busy. */
export function useDo() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (key: string, work: () => Promise<unknown>, done?: string): Promise<boolean> => {
      setBusy(key);
      try {
        await work();
        if (done) toast({ title: done, tone: 'success' });
        return true;
      } catch (e) {
        toast({ title: e instanceof ApiError ? e.message : 'That didn’t work. Try again.', tone: 'danger' });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}

/** Opens WhatsApp from a click even after an await: the tab opens first, then goes to the chat. */
export function openChat(load: () => Promise<string>) {
  const w = window.open('', '_blank');
  void load().then(
    (url) => {
      if (w) w.location.href = url;
      else window.open(url, '_blank', 'noopener');
    },
    () => w?.close(),
  );
}

/** A chat with the text filled in; the person presses send. */
export const waUrl = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, '').replace(/^(?=\d{10}$)/, '91')}?text=${encodeURIComponent(text)}`;
