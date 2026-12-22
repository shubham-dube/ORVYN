'use client';

import { GO_COMMANDS } from '@orvyn/capture';
import { formatMoney } from '@orvyn/contracts';
import {
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock3,
  KeyRound,
  LockKeyhole,
  LogOut,
  Monitor,
  Moon,
  Plug,
  Receipt,
  Shield,
  Sun,
  Video,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState } from 'react';
import { openMeeting } from '@/components/connections';
import { useTheme } from '@/components/theme-provider';
import { useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useLibraryMaybe } from '@/lib/library';
import { useMoneyMaybe } from '@/lib/money';
import { useSession } from '@/lib/session';
import { localDay, taskDay, useTodayMaybe } from '@/lib/today';
import { useVaultMaybe } from '@/lib/vault';
import { subtitle } from '@/lib/vault-items';
import { primary } from '@/lib/vault-smart';
import { dayWords } from '@/lib/work';

export interface Result {
  id: string;
  group: 'Vault' | 'Tasks' | 'Library' | 'Payments' | 'Go to' | 'Commands';
  label: string;
  hint?: string;
  icon: ReactNode;
  run(): void | Promise<void>;
  /** keeps the bar open (the Vault passphrase is asked here) */
  stay?: boolean;
}

const has = (hay: string, words: string[]) => {
  const h = hay.toLowerCase();
  return words.every((w) => h.includes(w));
};

/**
 * Find (spec 0028 §B6): as the words look like a search, the bar shows what matches — Vault titles (unlocked on this
 * device only; locked, it offers the passphrase right here), tasks, Library and payments — plus places and commands.
 * The Vault is searched in this tab's memory: nothing about it leaves the device (ADR-0004).
 */
export function useFind(query: string, onUnlock: () => void): Result[] {
  const router = useRouter();
  const { me, signOut } = useSession();
  const { setPreference } = useTheme();
  const toast = useToast();
  const today = useTodayMaybe();
  const money = useMoneyMaybe();
  const library = useLibraryMaybe();
  const vault = useVaultMaybe();
  const can = (k: string | null) =>
    k === null || me?.role === 'owner' || !!me?.entitlements.includes(k as never);

  const commands = useMemo<Result[]>(() => {
    const c = (id: string, label: string, icon: ReactNode, run: () => void | Promise<void>): Result => ({
      id,
      group: 'Commands',
      label,
      icon,
      run,
    });
    return [
      ...(can('today')
        ? [
            c('meeting', 'Schedule a meeting (Google Meet)', <Video size={16} />, () => void openMeeting()),
            c('connections', 'Connections: Google, ClickUp…', <Plug size={16} />, () => {
              router.push('/settings#connections');
            }),
          ]
        : []),
      ...(me?.role === 'owner'
        ? [c('admin', 'People and invites', <Shield size={16} />, () => router.push('/admin'))]
        : []),
      c('devices', 'Devices and passkeys', <Shield size={16} />, () => router.push('/settings#security')),
      c('test', 'Send me a test notification', <Bell size={16} />, async () => {
        await api('/notifications/test', { method: 'POST' });
      }),
      c('light', 'Appearance: light', <Sun size={16} />, () => setPreference('light')),
      c('dark', 'Appearance: dark', <Moon size={16} />, () => setPreference('dark')),
      c('system', 'Appearance: follow the system', <Monitor size={16} />, () => setPreference('system')),
      c('clock', 'Appearance: follow the clock', <Clock3 size={16} />, () => setPreference('clock')),
      c('signout', 'Sign out', <LogOut size={16} />, signOut),
    ];
  }, [router, me, signOut, setPreference]);

  const [now] = useState(() => new Date());
  return useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .replace(/^(vault|password|pass|pwd)\s*/i, '');
    const wantsVault = /^(vault|password|pass|pwd)\b/i.test(query.trim());
    const words = q.split(/\s+/).filter(Boolean);
    if (!query.trim()) return [];
    const out: Result[] = [];

    // the Vault first when asked for, else after the rest
    const vaultOut: Result[] = [];
    if (vault?.status === 'unlocked' && (words.length || wantsVault)) {
      for (const i of vault.items) {
        if (vaultOut.length >= (wantsVault ? 6 : 3)) break;
        if (!has(`${i.payload.title} ${subtitle(i.payload)} ${i.payload.fields.url ?? ''}`, words)) continue;
        const p = primary(i.payload);
        if (!p) continue;
        vaultOut.push({
          id: `vault-${i.id}`,
          group: 'Vault',
          label: `Copy ${p.label.toLowerCase()} · ${i.payload.title}`,
          hint: subtitle(i.payload) || 'Vault',
          icon: <KeyRound size={16} />,
          run: async () => {
            await vault.copySecret(p.value);
            toast({ title: `${p.label} copied`, body: 'The clipboard clears in 30 seconds.' });
          },
        });
      }
    } else if (vault?.status === 'locked' && (wantsVault || q.length >= 3)) {
      vaultOut.push({
        id: 'vault-unlock',
        group: 'Vault',
        label: wantsVault && !q ? 'Unlock the Vault to search it' : `Search the Vault for “${q}”`,
        hint: 'On this device',
        icon: <LockKeyhole size={16} />,
        stay: true,
        run: onUnlock,
      });
    }
    if (wantsVault) out.push(...vaultOut);

    if (words.length && q.length >= 2) {
      // places: "money", "go to vault"
      for (const g of GO_COMMANDS) {
        if (!can(g.feature)) continue;
        if (g.label.toLowerCase().startsWith(q.replace(/^(go to|open)\s+/, '')) || g.words.includes(q))
          out.push({
            id: `go-${g.id}`,
            group: 'Go to',
            label: `Open ${g.label}`,
            icon: <ArrowRight size={16} />,
            run: () => router.push(g.path),
          });
      }
      if (today)
        for (const t of today.tasks) {
          if (out.filter((r) => r.group === 'Tasks').length >= 3) break;
          if (t.completedAt || !has(t.title, words)) continue;
          const day = taskDay(t);
          out.push({
            id: `task-${t.id}`,
            group: 'Tasks',
            label: t.title,
            hint: day ? (day === localDay(now) ? 'Today' : dayWords(day)) : 'Inbox',
            icon: <CheckCircle2 size={16} />,
            run: () => router.push(day ? '/today' : '/today?view=inbox'),
          });
        }
      if (library)
        for (const d of library.docs) {
          if (out.filter((r) => r.group === 'Library').length >= 3) break;
          if (!has(`${d.title} ${d.fileName} ${d.tags.join(' ')}`, words)) continue;
          out.push({
            id: `doc-${d.id}`,
            group: 'Library',
            label: d.title || d.fileName || 'Untitled',
            hint: d.category,
            icon: <BookOpen size={16} />,
            run: () => router.push(`/library?doc=${d.id}`),
          });
        }
      if (money)
        for (const t of money.transactions) {
          if (out.filter((r) => r.group === 'Payments').length >= 3) break;
          if (!has(`${t.title} ${t.merchant} ${t.note}`, words)) continue;
          out.push({
            id: `tx-${t.id}`,
            group: 'Payments',
            label: `${t.title || t.merchant || 'Payment'} · ${formatMoney(t.amountMinor)}`,
            hint: new Date(t.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
            icon: <Receipt size={16} />,
            run: () => router.push(`/money?q=${encodeURIComponent(t.merchant || t.title)}`),
          });
        }
      out.push(...commands.filter((c) => c.label.toLowerCase().includes(q)).slice(0, 3));
    }
    if (!wantsVault) out.push(...vaultOut);
    return out;
  }, [query, vault?.status, vault?.items, today?.tasks, library?.docs, money?.transactions, commands, now]);
}

/** The Vault passphrase, asked in the bar (spec 0015 A3): opened on this device only. */
export function VaultUnlock({ onDone, onCancel }: { onDone(): void; onCancel(): void }) {
  const vault = useVaultMaybe();
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  if (!vault) return null;
  return (
    <form
      className="flex flex-col gap-2 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setOpening(true);
        setError('');
        try {
          await vault.unlock(pass);
          setPass('');
          onDone();
        } catch {
          setError('That passphrase isn’t right.');
        } finally {
          setOpening(false);
        }
      }}
    >
      <label className="flex items-center gap-2 text-[13px] font-medium">
        <LockKeyhole size={15} className="text-orv-text2" /> Vault passphrase
      </label>
      <input
        autoFocus
        type="password"
        aria-label="Vault passphrase"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
        className="field-ring h-11 rounded-orv-md px-3 text-[15px] outline-none"
      />
      {error ? <p className="text-[12.5px] text-orv-danger">{error}</p> : null}
      <p className="text-[11.5px] text-orv-text3">
        Opened on this device only; the Vault locks itself again after a while.
      </p>
      <button
        type="submit"
        disabled={!pass || opening}
        className="h-10 rounded-orv-md bg-orv-accent-fill text-[14px] font-semibold text-orv-on-accent disabled:opacity-50"
      >
        {opening ? 'Opening…' : 'Unlock and search'}
      </button>
    </form>
  );
}
