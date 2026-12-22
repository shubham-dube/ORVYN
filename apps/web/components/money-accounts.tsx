'use client';

/**
 * Money v3 step 1 (spec 0034 §2, ADR-0023): ORVYN never makes an account by itself. Payments it couldn't place wait
 * here as "Which account is Kotak ··7734?", answered once for all of them; accounts capture split before are offered
 * as one, with a preview and 30 days to undo.
 */
import {
  type Account,
  type AccountHint,
  type ClaimResult,
  formatMoney,
  type JoinPreview,
  type JoinRecord,
  type JoinResult,
} from '@orvyn/contracts';
import { choicesFor, hintKey, hintOf, nameFromHint, suggestJoins } from '@orvyn/money';
import { Check, CircleHelp, Combine, Plus, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';

export const accountLabel = (a: Account) =>
  a.last4 && !a.name.includes(a.last4) ? `${a.name} ··${a.last4}` : a.name;

/** Payments waiting for an account, one group per bank and digits, biggest first. */
export function useWaiting() {
  const { transactions, accounts } = useMoney();
  return useMemo(() => {
    const groups = new Map<
      string,
      { hint: AccountHint; ids: string[]; minor: number; latest: string; payee: string }
    >();
    for (const t of transactions) {
      if (t.accountId || !t.accountHint) continue;
      const key = hintKey(t.accountHint);
      if (!key) continue;
      const g = groups.get(key) ?? { hint: t.accountHint, ids: [], minor: 0, latest: '', payee: '' };
      g.ids.push(t.id);
      g.minor += t.amountMinor;
      if (t.occurredAt > g.latest) {
        g.latest = t.occurredAt;
        g.payee = `${formatMoney(t.amountMinor)}${t.merchant ? ` at ${t.merchant}` : ''}`;
      }
      groups.set(key, g);
    }
    return [...groups.entries()]
      .map(([key, g]) => ({ key, ...g, choices: choicesFor(g.hint, accounts) }))
      .sort((a, b) => b.ids.length - a.ids.length || b.latest.localeCompare(a.latest));
  }, [transactions, accounts]);
}

const ask = (h: AccountHint) => {
  const n = hintOf(h);
  if (n.app) return `Which account do you use ${n.app} with?`;
  return `Which account is ${[n.bank, n.kind === 'card' ? 'card' : null, n.last4 ? `··${n.last4}` : null].filter(Boolean).join(' ')}?`;
};

/** "Which account?": one question per bank and digits; the answer places every payment waiting on it. */
export function WhichAccount() {
  const waiting = useWaiting();
  const { accounts } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!waiting.length) return null;
  const answer = async (key: string, hint: AccountHint, accountId: string | null) => {
    setBusy(key);
    try {
      const n = hintOf(hint);
      const r = await api<ClaimResult>('/money/accounts/claim', {
        method: 'POST',
        body: accountId
          ? { hint, accountId }
          : { hint, create: { name: nameFromHint(hint), kind: n.kind === 'card' ? 'card' : 'bank' } },
      });
      await client.sync().catch(() => undefined);
      const name = accountId ? accounts.find((a) => a.id === accountId)?.name : nameFromHint(hint);
      toast({
        title: `${r.moved === 1 ? '1 payment' : `${r.moved} payments`} moved to ${name}`,
        body: 'ORVYN won’t ask about these digits again.',
        tone: 'success',
      });
    } catch {
      toast({ title: 'Couldn’t save that. Try again in a moment.', tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-label="Which account" className="card flex flex-col gap-1 p-4">
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-label uppercase text-orv-text2">Which account?</h2>
        <span className="tabular rounded-full bg-orv-fill px-2 text-caption text-orv-text2">
          {waiting.length}
        </span>
      </div>
      {waiting.slice(0, 4).map((g) => (
        <div key={g.key} className="flex gap-3 border-t border-orv-line py-3 first-of-type:border-t-0">
          <CircleHelp size={18} className="mt-0.5 shrink-0 text-orv-accent" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div>
              <p className="text-body font-medium">{ask(g.hint)}</p>
              <p className="text-callout text-orv-text2">
                {g.ids.length === 1
                  ? g.payee
                  : `${g.ids.length} payments, ${formatMoney(g.minor)}. Latest ${g.payee}`}
                . Counted as spent; no balance moves until you say.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {g.choices.slice(0, 4).map((id, i) => {
                const a = accounts.find((x) => x.id === id);
                return a ? (
                  <Button
                    key={id}
                    size="sm"
                    variant={i === 0 && g.choices.length <= 2 ? 'primary' : 'outline'}
                    disabled={busy === g.key}
                    onClick={() => void answer(g.key, g.hint, id)}
                  >
                    {accountLabel(a)}
                  </Button>
                ) : null;
              })}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy === g.key}
                onClick={() => void answer(g.key, g.hint, null)}
              >
                <Plus size={14} aria-hidden /> Add {nameFromHint(g.hint)}
              </Button>
            </div>
          </div>
        </div>
      ))}
      {waiting.length > 4 ? (
        <p className="text-caption text-orv-text3">{waiting.length - 4} more after these.</p>
      ) : null}
    </section>
  );
}

/** "HDFC is here 4 times": accounts capture split, offered as one. */
export function JoinCard() {
  const { accounts, transactions } = useMoney();
  const [open, setOpen] = useState<{ keep: string; others: string[]; maybe: string[]; bank: string } | null>(
    null,
  );
  const suggestions = useMemo(() => {
    const count = new Map<string, number>();
    for (const t of transactions) if (t.accountId) count.set(t.accountId, (count.get(t.accountId) ?? 0) + 1);
    return suggestJoins(accounts, (id) => count.get(id) ?? 0);
  }, [accounts, transactions]);
  if (!suggestions.length) return null;
  return (
    <section aria-label="Accounts to join" className="card flex flex-col gap-1 p-4">
      {suggestions.map((s) => (
        <div key={s.bank} className="flex items-center gap-3 border-t border-orv-line py-2 first:border-t-0">
          <Combine size={18} className="shrink-0 text-orv-accent" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-body font-medium">
              {s.bank} is here {1 + s.others.length + s.maybe.length} times
            </span>
            <span className="block text-callout text-orv-text2">
              Messages made{' '}
              {s.others.length + s.maybe.length === 1 ? 'one' : s.others.length + s.maybe.length} of them.
              Join them so its payments and balance are in one place.
            </span>
          </span>
          <Button size="sm" variant="primary" onClick={() => setOpen(s)}>
            Join them
          </Button>
        </div>
      ))}
      {open ? <JoinSheet start={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

/** Choose the one to keep and the ones that are the same; see what happens; join; undo for 30 days. */
export function JoinSheet({
  start,
  onClose,
}: {
  start: { keep: string; others: string[]; maybe: string[]; bank: string };
  onClose(): void;
}) {
  const { accounts, transactions } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const group = [start.keep, ...start.others, ...start.maybe];
  const [keep, setKeep] = useState(start.keep);
  const [picked, setPicked] = useState<string[]>(start.others);
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const others = picked.filter((id) => id !== keep);
  const count = (id: string) => transactions.filter((t) => t.accountId === id).length;
  useEffect(() => {
    setPreview(null);
    if (!others.length) return;
    let live = true;
    const t = setTimeout(() => {
      void api<JoinPreview>('/money/accounts/join/preview', { method: 'POST', body: { keep, others } })
        .then((p) => live && setPreview(p))
        .catch(() => undefined);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [keep, others.join()]);
  const join = async () => {
    setBusy(true);
    try {
      const r = await api<JoinResult>('/money/accounts/join', { method: 'POST', body: { keep, others } });
      await client.sync().catch(() => undefined);
      onClose();
      toast({
        title: `Joined into ${accounts.find((a) => a.id === keep)?.name ?? 'one account'}`,
        body: `${r.moving} payments moved${r.doubles ? `, ${r.doubles} counted twice now once` : ''}.`,
        tone: 'success',
        action: {
          label: 'Undo',
          run: () =>
            void api(`/money/accounts/joins/${r.id}/undo`, { method: 'POST' }).then(() => client.sync()),
        },
      });
    } catch {
      toast({ title: 'Couldn’t join them. Nothing changed.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Is this the same ${start.bank}?`}
      subtitle="Tick the ones that are one account. The one you keep takes their payments and their numbers."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button
            variant="primary"
            disabled={!others.length || busy}
            loading={busy}
            onClick={() => void join()}
          >
            Join into one account
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {group.map((id) => {
          const a = accounts.find((x) => x.id === id);
          if (!a) return null;
          const isKeep = id === keep;
          const on = isKeep || picked.includes(id);
          return (
            <div
              key={id}
              className={cn(
                'flex items-center gap-3 rounded-orv-md border px-3 py-2.5',
                isKeep ? 'border-orv-accent bg-orv-tile' : 'border-orv-line',
              )}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={`${accountLabel(a)} is the same account`}
                disabled={isKeep}
                onClick={() => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-[8px] border-[1.5px]',
                  on ? 'border-orv-accent bg-orv-accent-fill text-orv-on-accent' : 'border-orv-line-strong',
                )}
              >
                {on ? <Check size={15} strokeWidth={3} aria-hidden /> : null}
              </button>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">{accountLabel(a)}</span>
                <span className="block text-caption text-orv-text2">
                  {count(id)} payments{a.kind === 'upi' ? ' · an app, not an account' : ''}
                  {a.kind === 'card' && start.maybe.includes(id)
                    ? ' · tick only if it was your debit card'
                    : ''}
                </span>
              </span>
              {isKeep ? (
                <span className="text-caption font-semibold text-orv-accent">Keep this one</span>
              ) : a.kind !== 'upi' ? (
                <Button size="sm" variant="ghost" onClick={() => setKeep(id)}>
                  Keep this
                </Button>
              ) : null}
            </div>
          );
        })}
        <div className="mt-2 rounded-orv-md bg-orv-raised p-3 text-callout">
          {!others.length ? (
            <span className="text-orv-text2">Tick at least one to join.</span>
          ) : preview ? (
            <ul className="flex flex-col gap-1">
              <li>
                <strong className="tabular font-semibold">{preview.moving}</strong> payments move to the one
                you keep.
              </li>
              {preview.doubles ? (
                <li>
                  <strong className="tabular font-semibold">{preview.doubles}</strong> were counted twice (
                  {formatMoney(preview.doublesMinor)}). They become one each.
                </li>
              ) : (
                <li className="text-orv-text2">Nothing was counted twice.</li>
              )}
              <li className="text-orv-text2">You can undo this for 30 days.</li>
            </ul>
          ) : (
            <span className="text-orv-text2">Working out what moves…</span>
          )}
        </div>
        <RecentJoins />
      </div>
    </Sheet>
  );
}

/** Joins of the last 30 days, with Undo. */
function RecentJoins() {
  const { client } = useSync();
  const [list, setList] = useState<JoinRecord[]>([]);
  const load = () =>
    void api<JoinRecord[]>('/money/accounts/joins')
      .then(setList)
      .catch(() => undefined);
  useEffect(load, []);
  const live = list.filter((j) => !j.undone);
  if (!live.length) return null;
  return (
    <div className="mt-3 flex flex-col gap-1">
      <h3 className="text-label uppercase text-orv-text2">Joined lately</h3>
      {live.map((j) => (
        <div key={j.id} className="flex items-center gap-2 text-callout">
          <span className="min-w-0 flex-1 truncate">
            {j.names.join(', ')} ·{' '}
            {new Date(j.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void api(`/money/accounts/joins/${j.id}/undo`, { method: 'POST' })
                .then(() => client.sync())
                .then(load)
            }
          >
            <Undo2 size={14} aria-hidden /> Undo
          </Button>
        </div>
      ))}
    </div>
  );
}
