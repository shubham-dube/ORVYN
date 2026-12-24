'use client';

/**
 * Import statements (spec 0034 §7, ADR-0024; the Money redesign, "ImportStart" and "ImportReview").
 *
 * Start: drop as many statements as you like. Each is read on ORVYN's server in memory and dropped; its card says
 * which account it is, its dates and whether they follow the last one, whether it adds up to the last rupee, and how
 * many rows are new, need you or are already here. A locked one asks for its password (kept in the Vault if you
 * say so, and tried on the next ones). The same file twice says so. Below: what was brought in before, with Undo.
 *
 * Review: the rows grouped (Needs you, New spending, Money moved, Already here, Left out), each with its suggestion
 * and why; the sum from the first balance to the last; what bringing it in changes; and what ORVYN has that the bank
 * doesn't. One tap brings it in; one tap undoes the whole import.
 */
import {
  type BringInResult,
  formatMoney,
  type StatementRead,
  type StatementRowView,
  type UndoResult,
} from '@orvyn/contracts';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  Check,
  Copy,
  FileDown,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Landmark,
  Lock,
  Undo2,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api, type ApiError } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { useSync } from '@/lib/sync';
import { useVaultMaybe } from '@/lib/vault';
import { accountLabel } from './money-accounts';
import { sourceMarks } from '@/lib/money-view';
import { SpreadsheetSheet } from './money-history';
import { bankColour, Btn, BtnLink, money, Panel, Pill, Row, SubHeader, Tile } from './money-kit';
import { initial } from './money-now-page';
import { type Answer, KINDS, sendStatement } from './money-statement';

const day = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
const dayLong = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
/** 1 Nov to 15 Dec 2026: the year once, at the end */
const span = (from: string, to: string) =>
  from.slice(0, 4) === to.slice(0, 4)
    ? `${day(from)} to ${day(to)} ${to.slice(0, 4)}`
    : `${day(from)} ${from.slice(0, 4)} to ${day(to)} ${to.slice(0, 4)}`;
/** Of the accounts a file could be, the one used most: a duplicate made from one SMS loses to the real one. */
const bestOf = (choices: string[], txs: { accountId: string | null }[]) => {
  if (!choices.length) return undefined;
  const n = new Map<string, number>();
  for (const t of txs)
    if (t.accountId && choices.includes(t.accountId)) n.set(t.accountId, (n.get(t.accountId) ?? 0) + 1);
  return [...choices].sort((a, b) => (n.get(b) ?? 0) - (n.get(a) ?? 0))[0];
};
const signed = (r: { amountMinor: number; direction: string }) =>
  `${r.direction === 'credit' ? '+' : '−'}${formatMoney(r.amountMinor)}`;
const VAULT_TITLE = 'Statement password';
const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.map((k) => [k.value, k.label]));
const KIND_ICON: Record<string, typeof Banknote> = {
  'came-in': Banknote,
  transfer: ArrowLeftRight,
  atm: Landmark,
  spend: Banknote,
  refund: Undo2,
};

type Item = {
  key: string;
  file: File;
  status: 'reading' | 'locked' | 'read' | 'failed';
  read?: StatementRead;
  error?: string;
  wrong?: boolean;
  ms?: number;
};

/** The files being read, kept while moving between the start and a review (same page, other search params). */
const store: { items: Item[] } = { items: [] };

export function ImportPage() {
  const params = useSearchParams();
  const reviewing = params.get('review');
  const [items, setItemsState] = useState<Item[]>(store.items);
  const setItems = (f: (x: Item[]) => Item[]) =>
    setItemsState((x) => {
      const next = f(x);
      store.items = next;
      return next;
    });
  const item = items.find((i) => i.read?.importId === reviewing);
  if (reviewing && item?.read)
    return <Review item={item} onDone={(id) => setItems((x) => x.filter((i) => i.read?.importId !== id))} />;
  return <Start items={items} setItems={setItems} />;
}

// ------------------------------------------------------------------ start

function Start({ items, setItems }: { items: Item[]; setItems(f: (x: Item[]) => Item[]): void }) {
  const { imports, accounts } = useMoney();
  const vault = useVaultMaybe();
  const toast = useToast();
  const { client } = useSync();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [sheet, setSheet] = useState(false);
  const saved = useMemo(
    () =>
      vault?.status === 'unlocked' ? vault.items.filter((i) => i.payload.title.startsWith(VAULT_TITLE)) : [],
    [vault],
  );
  const patch = (key: string, p: Partial<Item>) =>
    setItems((x) => x.map((i) => (i.key === key ? { ...i, ...p } : i)));
  const read = async (it: Item, password?: string) => {
    const t0 = performance.now();
    patch(it.key, { status: 'reading', wrong: false });
    try {
      const r = await sendStatement(it.file, password);
      patch(it.key, { status: 'read', read: r, ms: performance.now() - t0 });
      return true;
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'password_needed' || err.code === 'password_wrong') {
        // a password kept in the Vault is tried first, once each
        if (!password && saved.length) {
          for (const s of saved) {
            const pw = s.payload.fields.password;
            if (!pw) continue;
            try {
              const r = await sendStatement(it.file, pw);
              patch(it.key, { status: 'read', read: r, ms: performance.now() - t0 });
              return true;
            } catch {
              /* the next one */
            }
          }
        }
        patch(it.key, { status: 'locked', wrong: err.code === 'password_wrong' && !!password });
      } else patch(it.key, { status: 'failed', error: err.message });
      return false;
    }
  };
  const add = (files: FileList | File[]) => {
    const fresh = [...files].map((file) => ({ key: crypto.randomUUID(), file, status: 'reading' as const }));
    setItems((x) => [...fresh, ...x]);
    for (const it of fresh) void read(it);
  };
  const undo = async (id: string) => {
    const u = await api<UndoResult>(`/money/statements/${id}/undo`, { method: 'POST' });
    void client.sync().catch(() => undefined);
    toast(
      u.undone
        ? { title: 'Statement taken back', tone: 'success' }
        : { title: 'Can’t take it back', body: u.blockedBy ?? undefined, tone: 'danger' },
    );
  };
  const before = imports.filter((i) => i.state === 'in').slice(0, 12);
  const accName = (id: string | null) => {
    const a = accounts.find((x) => x.id === id);
    return a ? accountLabel(a) : 'An account';
  };

  return (
    <>
      <SubHeader
        title="Import statements"
        actions={
          <Btn onClick={() => setSheet(true)}>
            <FileSpreadsheet size={16} aria-hidden />
            Bring in my Excel snapshots
          </Btn>
        }
      />
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.csv,.xlsx,.xls,application/pdf,text/csv"
        className="hidden"
        aria-label="Statement files"
        onChange={(e) => {
          if (e.target.files?.length) add(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) add(e.dataTransfer.files);
        }}
        className={
          'mb-4 flex w-full flex-col items-center gap-1.5 rounded-[20px] border-2 border-dashed px-6 py-8 text-center transition-[background,border-color] ' +
          (over ? 'border-orv-accent-fill bg-orv-accent-soft' : 'border-orv-line-strong hover:bg-orv-surface')
        }
      >
        <FileDown size={26} className="mb-1 text-orv-accent-ink" aria-hidden />
        <span className="text-[16px] font-semibold">Drop statements here, as many as you like</span>
        <span className="text-[14px] text-orv-text2">
          Bank or credit card. PDF, Excel or CSV. ORVYN works out which account each one is.
        </span>
      </button>

      {items.length ? (
        <div className="mb-4 grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((it) => (
            <FileCard
              key={it.key}
              it={it}
              onOpen={(pw, keep) =>
                void read(it, pw).then((ok) => {
                  if (ok && keep && vault?.status === 'unlocked') {
                    const inst = store.items.find((x) => x.key === it.key)?.read?.institution;
                    void vault.saveItem(null, {
                      kind: 'note',
                      title: `${VAULT_TITLE}${inst ? `, ${inst}` : ''}`,
                      fields: { password: pw },
                      notes: 'Opens bank statements when you import them.',
                      attachments: [],
                      updatedAt: new Date().toISOString(),
                    });
                    toast({ title: 'Kept in your Vault', body: 'The next locked statements open with it.' });
                  }
                })
              }
              onRemove={() => setItems((x) => x.filter((i) => i.key !== it.key))}
            />
          ))}
        </div>
      ) : null}

      <Panel title="Brought in before">
        {before.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-separate border-spacing-0 text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-orv-text2">
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Account
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Dates
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    New
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    Already here
                  </th>
                  <th scope="col" className="w-[110px] px-2.5 py-2" />
                </tr>
              </thead>
              <tbody className="[&_td]:border-t [&_td]:border-orv-line [&_td]:px-2.5 [&_td]:py-3 [&_th]:border-t [&_th]:border-orv-line">
                {before.map((im) => (
                  <tr key={im.id}>
                    <th scope="row" className="px-2.5 py-3 text-left font-medium">
                      {accName(im.accountId)}
                    </th>
                    <td className="text-orv-text2">
                      {im.from && im.to ? `${day(im.from)} to ${day(im.to)}` : '—'}
                    </td>
                    <td className="tabular text-right">{im.added}</td>
                    <td className="tabular text-right text-orv-text2">{im.joined}</td>
                    <td className="text-right">
                      {im.undoUntil && Date.parse(im.undoUntil) > Date.now() ? (
                        <Btn size="sm" tone="ghost" onClick={() => void undo(im.id)}>
                          <Undo2 size={15} aria-hidden />
                          Undo
                        </Btn>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[13px] text-orv-text2">None yet.</p>
        )}
      </Panel>
      <SpreadsheetSheet open={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

function FileCard({
  it,
  onOpen,
  onRemove,
}: {
  it: Item;
  onOpen(pw: string, keep: boolean): void;
  onRemove(): void;
}) {
  const { accounts, imports, transactions } = useMoney();
  const vault = useVaultMaybe();
  const router = useRouter();
  const [pw, setPw] = useState('');
  const [keep, setKeep] = useState(true);
  const r = it.read;
  const acc = accounts.find((a) => a.id === (r?.accountId ?? bestOf(r?.choices ?? [], transactions)));
  const name = <span className="block truncate text-[15px] font-semibold">{it.file.name}</span>;
  const shell = (tile: React.ReactNode, sub: React.ReactNode, body: React.ReactNode) => (
    <section
      aria-label={it.file.name}
      className="min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-5 [animation:orv-in_.24s_ease-out]"
    >
      <div className="mb-3.5 flex items-start gap-3">
        {tile}
        <span className="min-w-0 flex-1">
          {name}
          <span className="block text-[13px] text-orv-text2">{sub}</span>
        </span>
      </div>
      {body}
    </section>
  );
  if (it.status === 'reading')
    return shell(
      <Tile soft="neutral">
        <FileText size={17} />
      </Tile>,
      'Reading…',
      <div className="flex flex-col gap-2" aria-busy>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-4 animate-pulse rounded bg-orv-sunken"
            style={{ width: `${80 - i * 15}%` }}
          />
        ))}
      </div>,
    );
  if (it.status === 'failed')
    return shell(
      <Tile soft="danger">
        <AlertTriangle size={17} />
      </Tile>,
      'Not read',
      <>
        <p className="mb-3 text-[13px] text-orv-text2">{it.error}</p>
        <Btn size="sm" onClick={onRemove}>
          Remove
        </Btn>
      </>,
    );
  if (it.status === 'locked')
    return shell(
      <Tile soft="warning">
        <Lock size={17} />
      </Tile>,
      'Locked by the bank',
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pw) onOpen(pw, keep);
        }}
      >
        <label htmlFor={`pw-${it.key}`} className="mb-1.5 block text-[13px] text-orv-text2">
          Password for this statement
        </label>
        <div className="flex gap-2">
          <input
            id={`pw-${it.key}`}
            type="password"
            autoComplete="off"
            value={pw}
            placeholder="Your bank’s mail says how"
            onChange={(e) => setPw(e.target.value)}
            aria-invalid={it.wrong}
            className="h-10 min-w-0 flex-1 rounded-[12px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill aria-invalid:border-orv-danger"
          />
          <Btn tone="primary" type="submit" disabled={!pw} className="h-10">
            Open
          </Btn>
        </div>
        {it.wrong ? (
          <p role="alert" className="mt-1.5 text-[12px] text-orv-danger">
            That password didn’t open it.
          </p>
        ) : null}
        {vault?.status === 'unlocked' ? (
          <label className="mt-3 flex items-center gap-2 text-[13px] text-orv-text2">
            <input
              type="checkbox"
              checked={keep}
              onChange={(e) => setKeep(e.target.checked)}
              className="size-4 accent-[var(--orv-accent)]"
            />
            Keep it in my Vault and open the next ones for me
          </label>
        ) : (
          <p className="mt-3 text-[12px] text-orv-text3">Opened once, here. ORVYN doesn’t keep it.</p>
        )}
      </form>,
    );
  if (!r) return null;
  if (r.same) {
    const was = imports.find(
      (i) => i.accountId === r.accountId && i.from === r.from && i.to === r.to && i.state === 'in',
    );
    return shell(
      <Tile soft="success">
        <Check size={17} />
      </Tile>,
      was?.broughtInAt
        ? `Brought in before, ${dayLong(was.broughtInAt).replace(/ \d{4}$/, '')}`
        : 'Brought in before',
      <>
        <p className="mb-3 text-[14px] text-orv-text2">
          The same file, so there’s nothing new in it.
          {r.rows.length ? ` All ${r.rows.length} payments are here.` : ''}
        </p>
        {acc ? (
          <BtnLink
            size="sm"
            href={acc.kind === 'card' ? `/money/cards/${acc.id}` : `/money?view=accounts&account=${acc.id}`}
          >
            Open {acc.name}
          </BtnLink>
        ) : null}
      </>,
    );
  }
  const counts = { needs: 0, spend: 0, moved: 0, here: 0, left: 0 } as Record<
    StatementRowView['group'],
    number
  >;
  for (const x of r.rows) counts[x.group]++;
  const last = [...r.rows].reverse().find((x) => x.balanceMinor !== null);
  // do its dates follow the last statement of this account?
  const prev = imports
    .filter(
      (i) =>
        i.accountId && i.accountId === r.accountId && i.state === 'in' && i.to && r.from && i.to < r.from,
    )
    .sort((a, b) => (b.to ?? '').localeCompare(a.to ?? ''))[0];
  const gap =
    prev?.to && r.from ? Math.round((Date.parse(r.from) - Date.parse(prev.to)) / 86_400_000) - 1 : null;
  const check = (ok: boolean | null, text: string, aside: string) => (
    <li className="flex items-center gap-2.5 py-[5px] text-[14px]">
      {ok === false ? (
        <AlertTriangle size={15} className="flex-none text-orv-warning" aria-hidden />
      ) : (
        <Check size={15} className="flex-none text-orv-success" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span className="tabular text-[13px] whitespace-nowrap text-orv-text2">{aside}</span>
    </li>
  );
  return shell(
    <Tile
      colour={bankColour(r.institution ?? acc?.institution, r.kind === 'card' ? 'card' : 'bank')}
      bank={r.institution ?? acc?.institution}
    >
      {initial(acc?.name ?? r.institution ?? '?', r.institution ?? acc?.institution)}
    </Tile>,
    `${r.rows.length} lines, read in ${Math.max(1, Math.round((it.ms ?? 1000) / 1000))} second${Math.round((it.ms ?? 1000) / 1000) > 1 ? 's' : ''}`,
    <>
      <ul className="mb-4">
        {check(
          acc ? true : false,
          acc ? accountLabel(acc) : `${r.institution ?? 'Account'}${r.last4 ? ` ··${r.last4}` : ''}`,
          acc ? (r.choices.length > 1 ? 'best match' : 'from the header') : 'pick one',
        )}
        {r.from && r.to
          ? check(
              gap === null || gap <= 0,
              span(r.from, r.to),
              gap === null ? 'first one' : gap <= 0 ? 'no gap' : `${gap} days missing`,
            )
          : null}
        {check(
          r.proof.ok,
          r.proof.ok === false ? 'Doesn’t add up' : 'Adds up to the last rupee',
          last?.balanceMinor !== null && last ? `ends ${formatMoney(last.balanceMinor!)}` : '',
        )}
        {check(
          counts.needs ? null : true,
          `${counts.spend + counts.moved} new${counts.needs ? `, ${counts.needs} need you` : ''}`,
          `${counts.here} already here`,
        )}
      </ul>
      <Btn
        tone="primary"
        className="h-10 w-full"
        onClick={() => router.push(`/money/import?review=${r.importId}`)}
      >
        Look and bring in
      </Btn>
    </>,
  );
}

// ------------------------------------------------------------------ review

const TABS: { key: StatementRowView['group']; title: string }[] = [
  { key: 'needs', title: 'Needs you' },
  { key: 'spend', title: 'New spending' },
  { key: 'moved', title: 'Money moved' },
  { key: 'here', title: 'Already here' },
  { key: 'left', title: 'Left out' },
];
/** The other answer offered beside a suggestion that needs you. */
const OTHER: Record<string, { kind: Answer['kind']; label: string }> = {
  'came-in': { kind: 'transfer', label: 'Paid me back' },
  spend: { kind: 'leave', label: 'Not mine' },
  atm: { kind: 'spend', label: 'Spending' },
  transfer: { kind: 'spend', label: 'Spending' },
  refund: { kind: 'came-in', label: 'Income' },
  'card-bill': { kind: 'transfer', label: 'My transfer' },
  cost: { kind: 'spend', label: 'Spending' },
  leave: { kind: 'spend', label: 'Bring it in' },
};

function Review({ item, onDone }: { item: Item; onDone(importId: string): void }) {
  const { accounts, categories, transactions, saveAccount } = useMoney();
  const { client } = useSync();
  const toast = useToast();
  const router = useRouter();
  const [read, setRead] = useState<StatementRead>(item.read!);
  const [accountId, setAccountId] = useState(read.accountId ?? '');
  const [tab, setTab] = useState<StatementRowView['group'] | null>(null);
  const [newName, setNewName] = useState(
    read.institution ? `${read.institution}${read.last4 ? ` ··${read.last4}` : ''}` : '',
  );
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [missing, setMissing] = useState<Record<string, 'cash' | 'wrong' | 'other'>>({});
  const [busy, setBusy] = useState(false);
  const pdf = useMemo(() => URL.createObjectURL(item.file), [item.file]);
  useEffect(() => () => URL.revokeObjectURL(pdf), [pdf]);
  const acc = accounts.find((a) => a.id === accountId);
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const spendCats = categories.filter((c) => c.kind === 'expense' && !c.archived);
  const set = (n: number, a: Answer | null) =>
    setAnswers((x) => {
      const next = { ...x };
      if (a) next[String(n)] = a;
      else delete next[String(n)];
      return next;
    });
  const groups = useMemo(() => {
    const g = new Map<StatementRowView['group'], StatementRowView[]>();
    for (const r of read.rows) g.set(r.group, [...(g.get(r.group) ?? []), r]);
    return g;
  }, [read]);
  const kindOf = (r: StatementRowView) => answers[String(r.n)]?.kind ?? r.suggestion.kind;
  const choose = async (id: string) => {
    setAccountId(id);
    if (!id) return;
    setRead(
      await api<StatementRead>(`/money/statements/${read.importId}/account`, {
        method: 'POST',
        body: { accountId: id },
      }),
    );
  };
  // a file that could be more than one account starts on the likeliest, and can be switched
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || read.accountId) return;
    picked.current = true; // only once, for the file as it came
    const best = bestOf(read.choices, transactions);
    if (best) void choose(best);
  });
  const needs = groups.get('needs') ?? [];
  const open = needs.filter((r) => !answers[String(r.n)]).length;
  const coming = read.rows.filter(
    (r) => r.group !== 'here' && kindOf(r) !== 'leave' && answers[String(r.n)]?.kind !== 'join',
  );
  const spendUp = coming
    .filter((r) => kindOf(r) === 'spend' && r.direction === 'debit')
    .reduce((a, r) => a + r.amountMinor, 0);
  // the sum, first balance to last
  const firstBal = read.rows.find((r) => r.balanceMinor !== null);
  const lastBal = [...read.rows].reverse().find((r) => r.balanceMinor !== null);
  const opening = firstBal
    ? firstBal.balanceMinor! -
      (firstBal.direction === 'credit' ? firstBal.amountMinor : -firstBal.amountMinor)
    : null;
  const inn = read.rows.filter((r) => r.direction === 'credit').reduce((a, r) => a + r.amountMinor, 0);
  const out = read.rows.filter((r) => r.direction === 'debit').reduce((a, r) => a + r.amountMinor, 0);
  const sectionRef = useRef<Record<string, HTMLElement | null>>({});

  const bringIn = async () => {
    setBusy(true);
    try {
      const acct =
        accountId ||
        (await saveAccount(null, {
          name: newName.trim(),
          kind: read.kind,
          institution: read.institution,
          last4: read.last4,
        }));
      if (!accountId) await client.sync();
      const r = await api<BringInResult>(`/money/statements/${read.importId}/bring-in`, {
        method: 'POST',
        body: { accountId: acct, answers, missing },
      });
      void client.sync().catch(() => undefined);
      const id = read.importId;
      toast({
        title: `${r.added} brought in`,
        body:
          [r.joined ? `${r.joined} already here` : '', r.toCheck ? `${r.toCheck} to check` : '']
            .filter(Boolean)
            .join(' · ') || undefined,
        tone: 'success',
        action: {
          label: 'Undo',
          run: () =>
            void api<UndoResult>(`/money/statements/${id}/undo`, { method: 'POST' }).then((u) => {
              void client.sync().catch(() => undefined);
              toast(
                u.undone
                  ? { title: 'Statement taken back' }
                  : { title: 'Can’t take it back', body: u.blockedBy ?? undefined, tone: 'danger' },
              );
            }),
        },
      });
      onDone(id);
      router.push(
        accountId
          ? acc?.kind === 'card'
            ? `/money/cards/${acct}`
            : `/money?view=accounts&account=${acct}`
          : '/money/import',
      );
    } catch (e) {
      toast({ title: 'Not brought in', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const catSelect = (r: StatementRowView) => {
    const a = answers[String(r.n)];
    const value = a?.categoryId ?? spendCats.find((c) => c.slug === r.suggestion.category)?.id ?? '';
    return (
      <span className="relative inline-flex">
        <select
          aria-label={`Category for ${r.payee} ${day(r.date)}`}
          value={value}
          onChange={(e) => set(r.n, { kind: 'spend', categoryId: e.target.value || null })}
          className="h-9 rounded-[10px] border border-orv-line-strong bg-orv-surface px-3 text-[13px] font-medium whitespace-nowrap hover:bg-orv-sunken"
        >
          <option value="">No category</option>
          {spendCats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </span>
    );
  };
  const kindSelect = (r: StatementRowView) => (
    <span className="relative inline-flex">
      <select
        aria-label={`${r.payee} ${day(r.date)} is`}
        value={kindOf(r)}
        onChange={(e) => set(r.n, { kind: e.target.value as Answer['kind'] })}
        className="h-9 rounded-[10px] border border-orv-line-strong bg-orv-surface px-3 text-[13px] font-medium whitespace-nowrap hover:bg-orv-sunken"
      >
        {KINDS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </select>
    </span>
  );
  const table = (
    rows: StatementRowView[],
    third: string,
    cell: (r: StatementRowView) => React.ReactNode,
    why: (r: StatementRowView) => string,
  ) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] border-separate border-spacing-0 text-[14px]">
        <thead>
          <tr className="text-left text-[12px] text-orv-text2">
            <th scope="col" className="w-[12%] px-2.5 py-2 font-medium">
              Day
            </th>
            <th scope="col" className="w-[28%] px-2.5 py-2 font-medium">
              Payment
            </th>
            <th scope="col" className="w-[22%] px-2.5 py-2 font-medium">
              {third}
            </th>
            <th scope="col" className="px-2.5 py-2 font-medium">
              Why
            </th>
            <th scope="col" className="w-[13%] px-2.5 py-2 text-right font-medium">
              Amount
            </th>
          </tr>
        </thead>
        <tbody className="[&_td]:border-t [&_td]:border-orv-line [&_td]:px-2.5 [&_td]:py-2.5">
          {rows.map((r) => (
            <tr
              key={r.n}
              data-row={r.n}
              className={kindOf(r) === 'leave' && r.group !== 'left' ? 'opacity-55' : ''}
            >
              <td className="text-orv-text2">{day(r.date)}</td>
              <td className="font-medium" title={r.description}>
                {r.payee}
              </td>
              <td>{cell(r)}</td>
              <td className="text-[13px] text-orv-text2">{why(r)}</td>
              <td
                className={
                  'tabular text-right font-semibold whitespace-nowrap ' +
                  (r.direction === 'credit' ? 'text-orv-success' : '')
                }
              >
                {signed(r)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const label = (txId: string) => {
    const t = byId.get(txId);
    return t ? `${t.merchant || t.title || 'a payment'}, ${day(t.occurredAt)}` : 'a payment';
  };

  return (
    <>
      <SubHeader
        title={
          acc
            ? accountLabel(acc)
            : read.institution
              ? `${read.institution}${read.last4 ? ` ··${read.last4}` : ''}`
              : read.name
        }
        back="/money/import"
        sub={`${read.from ? dayLong(read.from).replace(/ \d{4}$/, '') : ''}${read.to ? ` to ${dayLong(read.to)}` : ''}, ${read.rows.length} lines`}
        actions={
          <a
            href={pdf}
            target="_blank"
            rel="noopener"
            className="inline-flex h-9 items-center gap-[7px] rounded-[10px] border border-orv-line-strong bg-orv-surface px-[13px] text-[14px] font-medium"
          >
            <FileText size={16} aria-hidden />
            See the file beside it
          </a>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel>
          <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Rows">
            {TABS.map((t) => {
              const n = groups.get(t.key)?.length ?? 0;
              if (!n) return null;
              const on = (tab ?? TABS.find((x) => groups.get(x.key)?.length)?.key) === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => {
                    setTab(t.key);
                    sectionRef.current[t.key]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className={
                    'inline-flex h-9 items-center gap-2 rounded-[10px] px-3 text-[14px] font-medium transition-transform active:scale-[.97] ' +
                    (on
                      ? 'bg-orv-text text-orv-on-inverse'
                      : 'bg-orv-sunken text-orv-text2 hover:text-orv-text')
                  }
                >
                  {t.title} <span className="tabular">{t.key === 'needs' ? open : n}</span>
                </button>
              );
            })}
          </div>

          {needs.length ? (
            <section
              ref={(e) => {
                sectionRef.current.needs = e;
              }}
              aria-label="Needs you"
              className="mb-2 scroll-mt-6"
            >
              {needs.map((r) => {
                const a = answers[String(r.n)];
                const unsure = r.match.kind === 'unsure' ? r.match : null;
                const sugg = r.suggestion.kind;
                const other = OTHER[sugg] ?? { kind: 'leave' as const, label: 'Leave out' };
                const Icon = unsure
                  ? Copy
                  : r.payee.toLowerCase().includes('upi')
                    ? HelpCircle
                    : (KIND_ICON[sugg] ?? Users);
                const choices: { label: string; a: Answer | null; on: boolean }[] = unsure
                  ? [
                      {
                        label: `Same as ${label(unsure.txIds[0]!)}`,
                        a: { kind: 'join', txId: unsure.txIds[0]! },
                        on: a?.kind === 'join',
                      },
                      { label: 'A new one', a: { kind: sugg }, on: !!a && a.kind !== 'join' },
                    ]
                  : [
                      { label: KIND_LABEL[sugg] ?? sugg, a: { kind: sugg }, on: a?.kind === sugg },
                      { label: other.label, a: { kind: other.kind }, on: !!a && a.kind === other.kind },
                    ];
                return (
                  <div
                    key={r.n}
                    data-row={r.n}
                    className="flex min-w-0 flex-wrap items-center gap-3 border-t border-orv-line py-3 first:border-t-0"
                  >
                    <Tile soft="accent">
                      <Icon size={16} />
                    </Tile>
                    <span className="min-w-0 flex-[1_1_260px]">
                      <span className="block font-medium">
                        {r.payee}, {formatMoney(r.amountMinor)} {r.direction === 'credit' ? 'in' : 'out'}
                      </span>
                      <span className="block text-[13px] text-orv-text2">
                        {day(r.date)}. {unsure ? unsure.why : r.suggestion.why}
                      </span>
                    </span>
                    <span className="flex flex-none gap-2">
                      {choices.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          aria-pressed={c.on}
                          onClick={() => set(r.n, c.on ? null : c.a)}
                          className={
                            'h-9 rounded-[10px] px-3 text-[13px] font-medium transition-[background,transform] active:scale-[.97] ' +
                            (c.on
                              ? 'bg-orv-accent-fill text-orv-on-accent'
                              : 'border border-orv-line-strong bg-orv-surface hover:bg-orv-sunken')
                          }
                        >
                          {c.on ? <Check size={13} className="mr-1 inline" aria-hidden /> : null}
                          {c.label}
                        </button>
                      ))}
                    </span>
                  </div>
                );
              })}
            </section>
          ) : null}

          {(groups.get('spend') ?? []).length ? (
            <section
              ref={(e) => {
                sectionRef.current.spend = e;
              }}
              aria-label="New spending"
              className="scroll-mt-6"
            >
              {table(
                groups.get('spend')!,
                'Goes under',
                (r) => (kindOf(r) === 'spend' ? catSelect(r) : kindSelect(r)),
                (r) => r.suggestion.why,
              )}
              <p className="mt-2 mb-4 text-[13px] text-orv-text2">
                Filed like before. Change any that’s wrong.
              </p>
            </section>
          ) : null}
          {(groups.get('moved') ?? []).length ? (
            <section
              ref={(e) => {
                sectionRef.current.moved = e;
              }}
              aria-label="Money moved"
              className="scroll-mt-6"
            >
              {table(groups.get('moved')!, 'What it is', kindSelect, (r) =>
                r.match.kind === 'new' ? r.suggestion.why : r.match.why,
              )}
              <p className="mt-2 mb-4 text-[13px] text-orv-text2">
                None of these count as spending or income.
              </p>
            </section>
          ) : null}
          {(groups.get('here') ?? []).length ? (
            <section
              ref={(e) => {
                sectionRef.current.here = e;
              }}
              aria-label="Already here"
              className="scroll-mt-6"
            >
              {table(
                groups.get('here')!,
                'Seen in',
                (r) => {
                  const t =
                    r.match.kind === 'same' || r.match.kind === 'likely' ? byId.get(r.match.txId) : undefined;
                  return <span className="text-[13px]">{t ? sourceMarks(t).join(', ') : '—'}</span>;
                },
                (r) => (r.match.kind === 'new' ? '' : r.match.why),
              )}
              <p className="mt-2 mb-4 text-[13px] text-orv-text2">
                The statement only confirms them. Nothing is added twice.
              </p>
            </section>
          ) : null}
          {(groups.get('left') ?? []).length ? (
            <section
              ref={(e) => {
                sectionRef.current.left = e;
              }}
              aria-label="Left out"
              className="scroll-mt-6"
            >
              {table(
                groups.get('left')!,
                'What it is',
                (r) =>
                  answers[String(r.n)] ? (
                    kindSelect(r)
                  ) : (
                    <button
                      type="button"
                      onClick={() => set(r.n, { kind: 'spend' })}
                      className="text-[13px] font-medium text-orv-accent-ink hover:underline"
                    >
                      Bring it in
                    </button>
                  ),
                (r) => r.suggestion.why,
              )}
              <p className="mt-2 text-[13px] text-orv-text2">Never counted. You can still bring one in.</p>
            </section>
          ) : null}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6">
          {!read.accountId || !accountId || read.choices.length > 1 ? (
            <Panel
              title="Which account is it?"
              sub={read.choices.length ? 'It could be one of these.' : 'ORVYN couldn’t tell from the file.'}
            >
              <select
                value={accountId}
                aria-label="Into account"
                onChange={(e) => void choose(e.target.value)}
                className="mb-2 h-10 w-full rounded-[10px] border border-orv-line-strong bg-orv-field px-2 text-[14px]"
              >
                <option value="">A new account…</option>
                {accounts
                  .filter((a) => !a.archived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                      {read.choices.includes(a.id) ? ' (could be)' : ''}
                    </option>
                  ))}
              </select>
              {!accountId ? (
                <input
                  aria-label="New account name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={read.kind === 'card' ? 'ICICI Coral' : 'HDFC Savings'}
                  className="h-10 w-full rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill"
                />
              ) : null}
            </Panel>
          ) : null}
          <Panel
            title="It adds up"
            aside={
              read.proof.ok ? (
                <Pill tone="success">
                  <Check size={12} aria-hidden /> to the rupee
                </Pill>
              ) : read.proof.ok === false ? (
                <Pill tone="warning">doesn’t add up</Pill>
              ) : null
            }
          >
            {opening !== null && lastBal ? (
              <>
                <Row
                  tight
                  title={`On ${read.from ? day(read.from) : 'the first day'}`}
                  value={money(opening)}
                />
                <Row tight title="Came in" value={`+${formatMoney(inn)}`} />
                <Row tight title="Went out" value={`−${formatMoney(out)}`} />
                <Row
                  tight
                  className="border-orv-line-strong"
                  title={`On ${read.to ? day(read.to) : 'the last day'}`}
                  value={money(lastBal.balanceMinor!)}
                />
              </>
            ) : null}
            <p className="mt-2 text-[13px] text-orv-text2">{read.proof.text}</p>
          </Panel>
          <Panel title="After this">
            <Row tight title="Spending goes up" value={money(spendUp)} />
            <Row tight title="Payments brought in" value={String(coming.length)} />
            <Row tight title="Already here, confirmed" value={String(groups.get('here')?.length ?? 0)} />
            {open ? (
              <p className="mt-3 text-[13px] text-orv-text2">
                {open} still to answer. If you leave them, they come in marked “to check”.
              </p>
            ) : null}
            <Btn
              tone="primary"
              size="lg"
              className="mt-4 w-full"
              busy={busy}
              disabled={read.same || (!accountId && !newName.trim())}
              onClick={() => void bringIn()}
            >
              Bring in {coming.length} payment{coming.length === 1 ? '' : 's'}
            </Btn>
            <p className="mt-2.5 text-[12px] text-orv-text2">One tap undoes the whole import.</p>
          </Panel>
          {read.missing.length && accountId ? (
            <Panel title={`ORVYN has ${read.missing.length} the bank doesn’t`}>
              {read.missing.map((id) => {
                const t = byId.get(id);
                const v = missing[id] ?? 'other';
                return (
                  <div
                    key={id}
                    className="flex min-w-0 items-center gap-3 border-t border-orv-line py-2.5 first:border-t-0"
                  >
                    <Tile soft="warning">
                      <AlertTriangle size={16} />
                    </Tile>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {t ? `${t.merchant || t.title}, ${formatMoney(t.amountMinor)}` : 'A payment'}
                      </span>
                      <span className="block text-[13px] text-orv-text2">
                        {t ? day(t.occurredAt) : ''}
                        {v === 'wrong' ? '. Will be removed.' : v === 'cash' ? '. Was cash.' : ''}
                      </span>
                    </span>
                    <Btn
                      size="sm"
                      tone={v === 'wrong' ? 'soft' : 'secondary'}
                      aria-pressed={v === 'wrong'}
                      onClick={() => setMissing((m) => ({ ...m, [id]: v === 'wrong' ? 'other' : 'wrong' }))}
                    >
                      {v === 'wrong' ? 'Keep it' : 'Remove'}
                    </Btn>
                  </div>
                );
              })}
            </Panel>
          ) : null}
          <Link href="/money/import" className="text-center text-[13px] text-orv-text2 hover:text-orv-text">
            Not now
          </Link>
        </div>
      </div>
    </>
  );
}
