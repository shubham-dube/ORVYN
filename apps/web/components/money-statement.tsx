'use client';

/**
 * Statements (spec 0034 §7, ADR-0024): a PDF, Excel or CSV file is read on the server in memory and dropped. The person
 * sees every row matched and suggested, grouped — Needs you, New spending, Money moved, Already here, Left out — and
 * brings it in. Undo takes back the whole import.
 */
import {
  type BringInRequest,
  type BringInResult,
  formatMoney,
  type StatementRead,
  type StatementRowView,
  type UndoResult,
} from '@orvyn/contracts';
import { parseStatement } from '@orvyn/money';
import { AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, API_URL, ApiError, getAccessToken, refreshSession } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';

const select = 'field-ring h-9 rounded-orv-md px-2 text-callout text-orv-text';
const signed = (r: { amountMinor: number; direction: string }) =>
  `${r.direction === 'credit' ? '+' : '−'}${formatMoney(r.amountMinor)}`;
const day = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const KINDS: { value: string; label: string }[] = [
  { value: 'spend', label: 'Spending' },
  { value: 'came-in', label: 'Came in' },
  { value: 'transfer', label: 'My transfer' },
  { value: 'card-bill', label: 'Card bill' },
  { value: 'atm', label: 'ATM: to Cash' },
  { value: 'refund', label: 'Refund' },
  { value: 'cost', label: 'Bank charge' },
  { value: 'leave', label: 'Leave out' },
];
const GROUPS: { key: StatementRowView['group']; title: string }[] = [
  { key: 'needs', title: 'Needs you' },
  { key: 'spend', title: 'New spending' },
  { key: 'moved', title: 'Money moved' },
  { key: 'here', title: 'Already here' },
  { key: 'left', title: 'Left out' },
];

/** The statement's bytes, sent as they are. Refreshes the session once on 401. */
async function sendStatement(file: File, password?: string): Promise<StatementRead> {
  const send = () =>
    fetch(`${API_URL}/money/statements`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type':
          file.type && file.type !== 'application/json' ? file.type : 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        ...(password ? { 'x-statement-password': password } : {}),
        ...(getAccessToken() ? { authorization: `Bearer ${getAccessToken()}` } : {}),
      },
      body: file,
    });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  const data = (await res.json().catch(() => null)) as
    (StatementRead & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error?.code ?? 'error',
      data?.error?.message ?? 'The statement couldn’t be read.',
    );
  return data!;
}

type Answer = BringInRequest['answers'][string];

/** A statement file → its rows, looked at, brought in. `pick()` opens the file chooser. */
export function useImportStatement() {
  const { accounts, categories, transactions, saveAccount, importStatement } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [locked, setLocked] = useState<{ wrong: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [read, setRead] = useState<StatementRead | null>(null);
  const [accountId, setAccountId] = useState('');
  const [newName, setNewName] = useState('');
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [missing, setMissing] = useState<Record<string, 'cash' | 'wrong' | 'other'>>({});
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setPicked(null);
    setLocked(null);
    setPassword('');
    setRead(null);
    setAccountId('');
    setNewName('');
    setAnswers({});
    setMissing({});
  };
  const open = async (f: File, pw?: string) => {
    // ORVYN's own export brought back: its rows already say merchant, category and account
    if (/\.csv$/i.test(f.name)) {
      const own = parseStatement(await f.text());
      if (own.rows.length && own.rows[0]!.merchant !== undefined) {
        const r = await importStatement(own.rows, null);
        toast({
          title: `Imported ${r.added}`,
          body: r.skipped ? `${r.skipped} were already here` : undefined,
          tone: 'success',
        });
        return;
      }
    }
    setBusy(true);
    try {
      const r = await sendStatement(f, pw);
      setLocked(null);
      setPassword('');
      setRead(r);
      setAccountId(r.accountId ?? '');
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'password_needed' || err.code === 'password_wrong') {
        setPicked(f);
        setLocked({ wrong: err.code === 'password_wrong' });
      } else {
        toast({ title: 'Not read', body: err.message, tone: 'danger' });
        reset();
      }
    } finally {
      setBusy(false);
    }
  };
  const chooseAccount = async (id: string) => {
    setAccountId(id);
    if (!read || !id) return;
    const r = await api<StatementRead>(`/money/statements/${read.importId}/account`, {
      method: 'POST',
      body: { accountId: id },
    });
    setRead(r);
  };
  const undo = async (importId: string) => {
    const u = await api<UndoResult>(`/money/statements/${importId}/undo`, { method: 'POST' });
    void client.sync().catch(() => undefined);
    toast(
      u.undone
        ? { title: 'Statement taken back' }
        : { title: 'Can’t take it back', body: u.blockedBy ?? undefined, tone: 'danger' },
    );
  };
  const bringIn = async () => {
    if (!read) return;
    setBusy(true);
    try {
      const acct = accountId || (await saveAccount(null, { name: newName.trim(), kind: read.kind }));
      // a new account reaches the server before the statement goes into it
      if (!accountId) await client.sync();
      const r = await api<BringInResult>(`/money/statements/${read.importId}/bring-in`, {
        method: 'POST',
        body: { accountId: acct, answers, missing },
      });
      void client.sync().catch(() => undefined);
      const id = read.importId;
      toast({
        title: `${r.added} brought in`,
        body: [r.joined ? `${r.joined} already here` : '', r.toCheck ? `${r.toCheck} to check` : '']
          .filter(Boolean)
          .join(' · '),
        tone: 'success',
        action: { label: 'Undo', run: () => void undo(id) },
      });
      reset();
    } catch (e) {
      toast({ title: 'Not brought in', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const groups = useMemo(() => {
    const g = new Map<StatementRowView['group'], StatementRowView[]>();
    for (const r of read?.rows ?? []) {
      const a = answers[String(r.n)];
      const key = a?.kind === 'leave' ? 'left' : r.group === 'left' && a ? 'moved' : r.group;
      g.set(key, [...(g.get(key) ?? []), r]);
    }
    return g;
  }, [read, answers]);
  const spendCats = categories.filter((c) => c.kind === 'expense');
  const label = (txId: string) => {
    const t = byId.get(txId);
    return t ? `${t.merchant || t.title || 'A payment'}, ${day(t.occurredAt.slice(0, 10))}` : 'A payment';
  };
  const set = (n: number, a: Answer | null) =>
    setAnswers((x) => {
      const next = { ...x };
      if (a) next[String(n)] = a;
      else delete next[String(n)];
      return next;
    });

  const row = (r: StatementRowView) => {
    const a = answers[String(r.n)];
    const kind = a?.kind ?? r.suggestion.kind;
    return (
      <li key={r.n} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2" data-row={r.n}>
        <span className="w-14 text-caption text-orv-text2">{day(r.date)}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-callout font-medium" title={r.description}>
            {r.payee}
          </span>
          <span className="truncate text-caption text-orv-text3">
            {r.match.kind === 'new' ? r.suggestion.why : r.match.why}
          </span>
        </div>
        <span
          className={cn(
            'tabular w-24 text-right text-callout',
            r.direction === 'credit' && 'text-orv-success',
          )}
        >
          {signed(r)}
        </span>
        {r.match.kind === 'same' || r.match.kind === 'likely' ? (
          <select
            aria-label={`${r.payee} ${day(r.date)}`}
            className={cn(select, 'w-48')}
            value={a?.kind === 'apart' ? 'apart' : 'join'}
            onChange={(e) => set(r.n, e.target.value === 'apart' ? { kind: 'apart' } : null)}
          >
            <option value="join">Already here: {label(r.match.txId)}</option>
            <option value="apart">Bring in on its own</option>
          </select>
        ) : (
          <div className="flex gap-2">
            {r.match.kind === 'unsure' ? (
              <select
                aria-label={`${r.payee} ${day(r.date)} is`}
                className={cn(select, 'w-48')}
                value={a?.kind === 'join' ? a.txId : ''}
                onChange={(e) =>
                  set(
                    r.n,
                    e.target.value ? { kind: 'join', txId: e.target.value } : { kind: r.suggestion.kind },
                  )
                }
              >
                <option value="">New</option>
                {r.match.txIds.map((id) => (
                  <option key={id} value={id}>
                    Same as {label(id)}
                  </option>
                ))}
              </select>
            ) : null}
            {a?.kind !== 'join' ? (
              <select
                aria-label={`${r.payee} ${day(r.date)}`}
                className={cn(select, 'w-36')}
                value={kind}
                onChange={(e) => set(r.n, { kind: e.target.value as Answer['kind'] })}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            ) : null}
            {kind === 'spend' && a?.kind !== 'join' ? (
              <select
                aria-label={`Category for ${r.payee} ${day(r.date)}`}
                className={cn(select, 'w-36')}
                value={a?.categoryId ?? spendCats.find((c) => c.slug === r.suggestion.category)?.id ?? ''}
                onChange={(e) => set(r.n, { kind: 'spend', categoryId: e.target.value || null })}
              >
                <option value="">No category</option>
                {spendCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        )}
      </li>
    );
  };

  const element = (
    <>
      <input
        ref={file}
        type="file"
        accept=".pdf,.csv,.xlsx,.xls,application/pdf,text/csv"
        className="hidden"
        aria-label="Statement file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void open(f);
        }}
      />
      <Sheet
        open={!!locked}
        onClose={reset}
        title="This statement is locked"
        subtitle="Its password opens it once, here. ORVYN doesn’t keep it."
        footer={
          <>
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!password}
              onClick={() => picked && void open(picked, password)}
            >
              <Lock size={14} aria-hidden /> Open
            </Button>
          </>
        }
      >
        <Field label="Password" error={locked?.wrong ? 'That password didn’t open it.' : undefined}>
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      </Sheet>
      <Sheet
        open={!!read}
        onClose={reset}
        wide
        title="Import statement"
        subtitle={
          read
            ? `${read.name} · ${read.from ? day(read.from) : ''}${read.to ? ` to ${day(read.to)}` : ''} · read on ORVYN’s server and not kept`
            : undefined
        }
        footer={
          read ? (
            <>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={read.same || (!accountId && !newName.trim())}
                onClick={() => void bringIn()}
              >
                Bring in
              </Button>
            </>
          ) : undefined
        }
      >
        {read ? (
          <div className="flex flex-col gap-4">
            {read.same ? (
              <p className="rounded-orv-md bg-orv-fill p-3 text-callout">
                This very file was brought in before: nothing new in it.
              </p>
            ) : null}
            <p
              className={cn(
                'flex items-center gap-2 text-callout',
                read.proof.ok === false ? 'text-orv-warning' : 'text-orv-text2',
              )}
            >
              {read.proof.ok === false ? (
                <AlertTriangle size={14} aria-hidden />
              ) : read.proof.ok ? (
                <CheckCircle2 size={14} className="text-orv-success" aria-hidden />
              ) : null}
              {read.rows.length} row{read.rows.length === 1 ? '' : 's'}. {read.proof.text}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Into account">
                {(id) => (
                  <select
                    id={id}
                    value={accountId}
                    onChange={(e) => void chooseAccount(e.target.value)}
                    className={cn(select, 'h-11 w-64')}
                  >
                    <option value="">A new account…</option>
                    {accounts
                      .filter((a) => !a.archived)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                          {read.choices.includes(a.id) ? ' (could be)' : ''}
                        </option>
                      ))}
                  </select>
                )}
              </Field>
              {!accountId ? (
                <Field label="Account name">
                  {(id) => (
                    <Input
                      id={id}
                      value={newName}
                      placeholder={read.kind === 'card' ? 'Yarra card' : 'Federal Savings'}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                  )}
                </Field>
              ) : null}
            </div>
            {GROUPS.map(({ key, title }) => {
              const list = groups.get(key) ?? [];
              if (!list.length) return null;
              return (
                <section key={key} aria-label={title} className="flex flex-col">
                  <h3 className="text-label uppercase text-orv-text2">
                    {title} · {list.length}
                  </h3>
                  <ul className="divide-y divide-orv-line">{list.map(row)}</ul>
                </section>
              );
            })}
            {read.missing.length && accountId ? (
              <section aria-label="ORVYN has it, the bank doesn’t" className="flex flex-col">
                <h3 className="text-label uppercase text-orv-text2">ORVYN has it, the bank doesn’t</h3>
                <ul className="divide-y divide-orv-line">
                  {read.missing.map((id) => {
                    const t = byId.get(id);
                    return (
                      <li key={id} className="flex flex-wrap items-center gap-3 py-2">
                        <span className="flex-1 text-callout">{label(id)}</span>
                        {t ? <span className="tabular text-callout">{signed(t)}</span> : null}
                        <select
                          aria-label={`${label(id)} is`}
                          className={cn(select, 'w-48')}
                          value={missing[id] ?? 'other'}
                          onChange={(e) =>
                            setMissing((m) => ({ ...m, [id]: e.target.value as 'cash' | 'wrong' | 'other' }))
                          }
                        >
                          <option value="other">Leave it as it is</option>
                          <option value="cash">It was cash</option>
                          <option value="wrong">A mistake: remove it</option>
                        </select>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </>
  );
  return { pick: () => file.current?.click(), element };
}
