'use client';

import { type Mutation, type PullResponse, type PushResult } from '@orvyn/contracts';
import { SyncClient } from '@orvyn/sync-client';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from './api';
import { realtime } from './realtime';
import { useSession } from './session';

interface SyncCtx {
  client: SyncClient;
  /** bumps whenever local data changes (any module re-reads) */
  version: number;
  pending: number;
  /** this browser has had a first answer from the server (or it couldn't be reached): empty now means empty */
  loaded: boolean;
  /** write, then push in the background (offline: the outbox waits) */
  write<T>(fn: (c: SyncClient) => Promise<T>): Promise<T>;
}

const Ctx = createContext<SyncCtx | null>(null);

/** One offline mirror per signed-in person (database `orvyn-<userId>`) shared by every module, nudged live. */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { me, deviceId } = useSession();
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(0);
  const [loaded, setLoaded] = useState(false);
  /** a close waits a tick, so React's dev double-run (unmount, mount again) doesn't close a client still in use */
  const closing = useRef<{ client: SyncClient; timer: ReturnType<typeof setTimeout> } | null>(null);
  const client = useMemo(() => {
    if (!me) return null;
    return new SyncClient(
      `orvyn-${me.id}`,
      {
        push: (mutations: Mutation[]) =>
          api<PushResult>('/sync/push', { method: 'POST', body: { mutations } }),
        pull: (cursor) => api<PullResponse>(`/sync/pull${cursor ? `?cursor=${cursor}` : ''}`),
      },
      `w${(deviceId ?? 'web').replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`,
    );
  }, [me, deviceId]);

  useEffect(() => {
    if (!client) return;
    if (closing.current?.client === client) clearTimeout(closing.current.timer);
    const bump = () => {
      setVersion((v) => v + 1);
      void client.pendingCount().then(setPending);
    };
    const off = client.onChange(bump);
    // the server refused a change: say so (a duplicate payment is just dropped), and show the server's truth
    const offRejected = client.onRejected((r) => {
      if (r.reason === 'duplicate') {
        void dropDuplicate(client, r).then(bump);
        return;
      }
      toast({
        title: 'A change couldn’t be saved',
        body:
          r.reason === 'forbidden' || r.reason === 'feature_not_enabled'
            ? 'That module isn’t enabled for you.'
            : undefined,
        tone: 'danger',
      });
    });
    const sync = () => client.sync().catch(() => undefined);
    bump();
    let live = true;
    const seen = () => live && setLoaded(true);
    setLoaded(false);
    void client.db.meta.get('cursor').then((c) => c && seen());
    void sync().then(seen);
    const offLive = realtime?.on((m) => m.type === 'sync.changed' && void sync());
    window.addEventListener('online', sync);
    const t = setInterval(sync, 60_000);
    return () => {
      live = false;
      off();
      offRejected();
      offLive?.();
      window.removeEventListener('online', sync);
      clearInterval(t);
      closing.current = { client, timer: setTimeout(() => client.close(), 0) };
    };
  }, [client, toast]);

  const value = useMemo<SyncCtx | null>(
    () =>
      client
        ? {
            client,
            version,
            pending,
            loaded,
            write: async (fn) => {
              const r = await fn(client);
              void client.sync().catch(() => undefined);
              return r;
            },
          }
        : null,
    [client, version, pending, loaded],
  );
  return value ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : <>{children}</>;
}

/**
 * The server already had this payment (spec 0027 §B: another sighting of it, merged into its row): forget the local
 * copy and anything still queued for it, then pull — the server's row arrives with the merged `seenIn`.
 */
export async function dropDuplicate(
  client: SyncClient,
  r: { entity: string; entityId: string },
): Promise<void> {
  await client.db.transaction('rw', client.db.records, client.db.outbox, async () => {
    await client.db.records.delete([r.entity, r.entityId]);
    await client.db.outbox.where('[entity+entityId]').equals([r.entity, r.entityId]).delete();
  });
  // a sync is running (this came from its push): this asks it for one more pass, which pulls the merged row
  void client.sync().catch(() => undefined);
}

export function useSync(): SyncCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSync outside SyncProvider');
  return c;
}
