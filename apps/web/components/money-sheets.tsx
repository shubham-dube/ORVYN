'use client';

/** Money's sheets (spec 0027 §E): a payment, a bill, and importing a statement. */
import { type Bill, formatMoney, type Transaction } from '@orvyn/contracts';
import { parseStatement } from '@orvyn/money';
import { BellRing, Check, CircleSlash, Pencil, Store, Trash2, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Segmented, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { dueWords, seenLine, shiftDay } from '@/lib/money-view';
import { useTodayMaybe } from '@/lib/today';
import { dayIn, SourceMarks, zone } from './money-bits';
import { linkRefund, MerchantSheet, useRefundOf } from './money-brain';
import { toMinor } from './money-extras';

const select = 'field-ring h-11 w-full rounded-orv-md px-3 text-body text-orv-text';

// ------------------------------------------------------------------ a payment

export function TxSheet({ tx, onClose }: { tx: Transaction | null; onClose(): void }) {
  const { categories, accounts, transactions, updateTransaction, removeTransaction } = useMoney();
  const toast = useToast();
  const [d, setD] = useState<Transaction | null>(tx);
  const [shown, setShown] = useState<string | null>(null);
  const [merchant, setMerchant] = useState<string | null>(null);
  if (tx && shown !== tx.id) {
    setShown(tx.id);
    setD(tx);
  }
  if (!tx && shown) setShown(null);
  const refundFor = useRefundOf(tx);
  const refunded = d?.refundOf ? transactions.find((t) => t.id === d.refundOf) : undefined;
  const save = async () => {
    if (!d) return;
    await updateTransaction(d.id, {
      amountMinor: d.amountMinor,
      direction: d.direction,
      title: d.title,
      merchant: d.merchant,
      categoryId: d.categoryId,
      accountId: d.accountId,
      note: d.note,
      transfer: d.transfer,
      counted: d.counted,
      occurredAt: d.occurredAt,
      reviewed: true,
    });
    onClose();
  };
  const local = (iso: string) => {
    const x = new Date(iso);
    return new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const seen = d ? seenLine(d) : null;
  const short = (t: Transaction) =>
    `${t.merchant || 'a payment'} for ${formatMoney(t.amountMinor)} (${new Date(t.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })})`;
  return (
    <Sheet
      open={!!tx}
      onClose={onClose}
      title="Transaction"
      subtitle={
        d ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            {new Date(d.occurredAt).toLocaleString(undefined, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              hour: 'numeric',
              minute: '2-digit',
            })}
            <SourceMarks tx={d} />
          </span>
        ) : undefined
      }
      footer={
        d ? (
          <>
            <Button
              type="button"
              variant="ghost"
              className="mr-auto"
              onClick={async () => {
                await removeTransaction(d.id);
                toast({ title: 'Deleted', body: d.merchant || formatMoney(d.amountMinor) });
                onClose();
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
            <Button type="submit" form="tx-form" variant="primary">
              Save
            </Button>
          </>
        ) : undefined
      }
    >
      {d ? (
        <form
          id="tx-form"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {seen ? (
            <p className="flex items-center gap-2 rounded-orv-md bg-orv-fill px-3 py-2 text-callout text-orv-text2">
              <Check size={14} className="shrink-0 text-orv-success" aria-hidden /> {seen}
            </p>
          ) : null}
          {refunded ? (
            <p className="flex items-center gap-2 rounded-orv-md bg-orv-success-soft px-3 py-2 text-callout">
              <Undo2 size={14} className="shrink-0 text-orv-success" aria-hidden />
              <span className="flex-1">Refund of {short(refunded)}</span>
              <button
                type="button"
                className="text-caption font-semibold text-orv-text2 hover:text-orv-text"
                onClick={() => {
                  void updateTransaction(d.id, { refundOf: null });
                  setD({ ...d, refundOf: null });
                }}
              >
                Unlink
              </button>
            </p>
          ) : refundFor ? (
            <div className="flex items-center gap-2 rounded-orv-md bg-orv-accent-soft px-3 py-2 text-callout text-orv-accent-ink">
              <Undo2 size={14} className="shrink-0" aria-hidden />
              <span className="flex-1">Refund from {short(refundFor)}?</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await linkRefund(transactions, categories, d.id, refundFor.id, updateTransaction);
                  setD({ ...d, refundOf: refundFor.id, reviewed: true, counted: true });
                  toast({ title: 'Linked as a refund', tone: 'success' });
                }}
              >
                Link it
              </Button>
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <Field label="Amount (₹)">
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={(d.amountMinor / 100).toString()}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value.replace(/,/g, '')) * 100);
                    if (Number.isFinite(v) && v > 0) setD({ ...d, amountMinor: v });
                  }}
                />
              )}
            </Field>
            <Segmented
              label="Direction"
              value={d.direction}
              onChange={(v) => setD({ ...d, direction: v as 'debit' | 'credit' })}
              options={[
                { value: 'debit', label: 'Spent' },
                { value: 'credit', label: 'Came in' },
              ]}
            />
          </div>
          <Field label="Title" hint="What it was for — shown first in the list">
            {(id) => (
              <Input
                id={id}
                value={d.title}
                maxLength={120}
                placeholder="Dinner with Riya"
                onChange={(e) => setD({ ...d, title: e.target.value })}
              />
            )}
          </Field>
          <Field label={d.direction === 'credit' ? 'From' : 'Paid to'}>
            {(id) => (
              <Input
                id={id}
                value={d.merchant}
                maxLength={120}
                onChange={(e) => setD({ ...d, merchant: e.target.value })}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Category">
              {(id) => (
                <select
                  id={id}
                  value={d.categoryId ?? ''}
                  onChange={(e) => setD({ ...d, categoryId: e.target.value || null })}
                  className={select}
                >
                  <option value="">Uncategorised</option>
                  {categories
                    .filter((c) => !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              )}
            </Field>
            <Field label="Account">
              {(id) => (
                <select
                  id={id}
                  value={d.accountId ?? ''}
                  onChange={(e) => setD({ ...d, accountId: e.target.value || null })}
                  className={select}
                >
                  <option value="">—</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.last4 ? ` ··${a.last4}` : ''}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <Field label="When">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={local(d.occurredAt)}
                onChange={(e) =>
                  e.target.value && setD({ ...d, occurredAt: new Date(e.target.value).toISOString() })
                }
              />
            )}
          </Field>
          <Field label="Note">
            {(id) => (
              <Input
                id={id}
                value={d.note}
                maxLength={2000}
                onChange={(e) => setD({ ...d, note: e.target.value })}
              />
            )}
          </Field>
          {!d.transfer ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-body">
                {d.direction === 'credit' ? 'Counts as income' : 'Counts as spending'}
                <span className="block text-caption text-orv-text2">
                  Off for money paid back or held for someone
                </span>
              </span>
              <Switch
                checked={d.counted}
                onChange={(v) => setD({ ...d, counted: v })}
                label={d.direction === 'credit' ? 'Counts as income' : 'Counts as spending'}
              />
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-body">Between my own accounts (not spending)</span>
            <Switch
              checked={d.transfer}
              onChange={(v) => setD({ ...d, transfer: v })}
              label="Transfer between my accounts"
            />
          </div>
          {d.merchant ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => setMerchant(d.merchant)}
            >
              <Store size={14} /> See all at {d.merchant}
            </Button>
          ) : null}
          {d.rawMerchant && d.rawMerchant !== d.merchant ? (
            <p className="text-caption text-orv-text3">The message said: {d.rawMerchant}</p>
          ) : null}
        </form>
      ) : null}
      <MerchantSheet merchant={merchant} onClose={() => setMerchant(null)} />
    </Sheet>
  );
}

// ------------------------------------------------------------------ a bill (§C)

interface BillDraft {
  title: string;
  amount: string;
  minDue: string;
  dueDate: string;
  accountId: string;
  note: string;
}

/**
 * A bill: what is due and when, with Mark paid, Remind (a task the day before), Edit and Dismiss. `bill: 'new'`
 * opens the form to add one by hand.
 */
export function BillSheet({ bill, onClose }: { bill: Bill | 'new' | null; onClose(): void }) {
  const { saveBill, accounts, transactions } = useMoney();
  const todayCtx = useTodayMaybe();
  const toast = useToast();
  const today = dayIn(new Date(), zone());
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState<BillDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const key = bill === 'new' ? 'new' : (bill?.id ?? null);
  if (key !== shown) {
    setShown(key);
    setProblem(null);
    setEditing(bill === 'new');
    setD(
      bill === 'new'
        ? { title: '', amount: '', minDue: '', dueDate: shiftDay(today, 7), accountId: '', note: '' }
        : bill
          ? {
              title: bill.title,
              amount: String(bill.amountMinor / 100),
              minDue: bill.minDueMinor ? String(bill.minDueMinor / 100) : '',
              dueDate: bill.dueDate,
              accountId: bill.accountId ?? '',
              note: bill.note,
            }
          : null,
    );
  }
  const b = bill === 'new' ? null : bill;
  const account = b?.accountId ? accounts.find((a) => a.id === b.accountId) : undefined;
  const paidBy = b?.paidTxId ? transactions.find((t) => t.id === b.paidTxId) : undefined;
  const submit = async () => {
    if (!d) return;
    const amountMinor = toMinor(d.amount);
    if (!d.title.trim()) return setProblem('Give it a name.');
    if (!amountMinor) return setProblem('Enter the amount due.');
    if (!d.dueDate) return setProblem('Pick the due date.');
    const id = await saveBill(b?.id ?? null, {
      title: d.title.trim(),
      amountMinor,
      minDueMinor: toMinor(d.minDue),
      dueDate: d.dueDate,
      accountId: d.accountId || null,
      note: d.note,
      ...(b ? {} : { source: 'manual' as const, status: 'due' as const }),
    });
    toast({
      title: b ? 'Bill saved' : 'Bill added',
      body: `${d.title.trim()} · due ${dueWords(d.dueDate, today).toLowerCase()}`,
      tone: 'success',
    });
    if (!b) onClose();
    else setEditing(false);
    return id;
  };
  const setStatus = async (status: Bill['status']) => {
    if (!b) return;
    const was = { status: b.status, paidTxId: b.paidTxId };
    await saveBill(b.id, { status });
    toast({
      title: status === 'paid' ? `Marked paid: ${b.title}` : `Dismissed: ${b.title}`,
      tone: status === 'paid' ? 'success' : 'neutral',
      action: { label: 'Undo', run: () => void saveBill(b.id, was) },
    });
    onClose();
  };
  return (
    <Sheet
      open={!!bill}
      onClose={onClose}
      title={editing ? (b ? 'Edit bill' : 'Add a bill') : (b?.title ?? '')}
      subtitle={
        !editing && b
          ? [
              account ? `${account.name}${account.last4 ? ` ··${account.last4}` : ''}` : null,
              b.source === 'email' ? 'Read from mail' : b.source === 'inbox' ? 'From your inbox' : null,
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          : undefined
      }
      footer={
        editing ? (
          <>
            <Button variant="ghost" onClick={() => (b ? setEditing(false) : onClose())}>
              Cancel
            </Button>
            <Button type="submit" form="bill-form" variant="primary">
              {b ? 'Save' : 'Add bill'}
            </Button>
          </>
        ) : b ? (
          <>
            {b.status === 'due' ? (
              <Button variant="ghost" className="mr-auto" onClick={() => void setStatus('dismissed')}>
                <CircleSlash size={14} /> Dismiss
              </Button>
            ) : (
              <Button variant="ghost" className="mr-auto" onClick={() => void setStatus('due')}>
                <Undo2 size={14} /> Still due
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil size={14} /> Edit
            </Button>
            {b.status === 'due' && todayCtx ? (
              <Button
                variant="secondary"
                onClick={async () => {
                  const on = b.dueDate > today ? shiftDay(b.dueDate, -1) : today;
                  await todayCtx.addTask({
                    title: `Pay ${b.title} · ${formatMoney(b.amountMinor)}`,
                    dueDate: on,
                  });
                  toast({
                    title: 'Reminder set',
                    body: `A task on ${dueWords(on, today).toLowerCase()}`,
                    tone: 'success',
                  });
                }}
              >
                <BellRing size={14} /> Remind
              </Button>
            ) : null}
            {b.status === 'due' ? (
              <Button variant="primary" onClick={() => void setStatus('paid')}>
                <Check size={14} /> Mark paid
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {editing && d ? (
        <form
          id="bill-form"
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Bill">
            {(id) => (
              <Input
                id={id}
                autoFocus
                value={d.title}
                maxLength={120}
                placeholder="HDFC card statement, BESCOM…"
                onChange={(e) => setD({ ...d, title: e.target.value })}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Amount due (₹)">
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={d.amount}
                  onChange={(e) => setD({ ...d, amount: e.target.value })}
                />
              )}
            </Field>
            <Field label="Minimum due (₹, optional)">
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={d.minDue}
                  onChange={(e) => setD({ ...d, minDue: e.target.value })}
                />
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Due on">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={d.dueDate}
                  onChange={(e) => e.target.value && setD({ ...d, dueDate: e.target.value })}
                />
              )}
            </Field>
            <Field label="Card or account">
              {(id) => (
                <select
                  id={id}
                  className={select}
                  value={d.accountId}
                  onChange={(e) => setD({ ...d, accountId: e.target.value })}
                >
                  <option value="">—</option>
                  {accounts
                    .filter((a) => !a.archived)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {a.last4 ? ` ··${a.last4}` : ''}
                      </option>
                    ))}
                </select>
              )}
            </Field>
          </div>
          <Field label="Note">
            {(id) => (
              <Input
                id={id}
                value={d.note}
                maxLength={2000}
                onChange={(e) => setD({ ...d, note: e.target.value })}
              />
            )}
          </Field>
          {problem ? (
            <p role="alert" className="text-callout text-orv-danger">
              {problem}
            </p>
          ) : null}
        </form>
      ) : b ? (
        <div className="flex flex-col gap-4">
          <div>
            <p className="tabular text-title2">{formatMoney(b.amountMinor, b.currency)}</p>
            <p
              className={cn(
                'tabular text-callout',
                b.status === 'due' && b.dueDate < today ? 'font-semibold text-orv-warning' : 'text-orv-text2',
              )}
            >
              {b.status === 'paid'
                ? 'Paid'
                : b.status === 'dismissed'
                  ? 'Dismissed'
                  : `${dueWords(b.dueDate, today) === 'Overdue' ? 'Was due' : 'Due'} ${new Date(`${b.dueDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`}
              {b.minDueMinor ? ` · minimum ${formatMoney(b.minDueMinor)}` : ''}
            </p>
          </div>
          {paidBy ? (
            <p className="flex items-center gap-2 rounded-orv-md bg-orv-success-soft px-3 py-2 text-callout">
              <Check size={14} className="text-orv-success" aria-hidden /> Paid by{' '}
              {paidBy.merchant || 'a payment'} · {formatMoney(paidBy.amountMinor)} on{' '}
              {new Date(paidBy.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            </p>
          ) : null}
          {b.note ? <p className="text-callout text-orv-text2">{b.note}</p> : null}
          {b.status === 'due' ? (
            <p className="text-caption text-orv-text3">
              ORVYN marks it paid when the payment arrives, and reminds you 3 days and 1 day before.
            </p>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

// ------------------------------------------------------------------ importing a statement

/** A statement file → new transactions. `pick()` opens the file chooser; the sheet asks which account. */
export function useImportStatement() {
  const { accounts, importStatement, saveAccount } = useMoney();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ReturnType<typeof parseStatement> | null>(null);
  const [accountId, setAccountId] = useState('');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const element = (
    <>
      <input
        ref={file}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        aria-label="Statement file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const parsed = parseStatement(await f.text());
          if (!parsed.rows.length) toast({ title: 'No transactions found in that file', tone: 'danger' });
          else setRows(parsed);
        }}
      />
      <Sheet
        open={!!rows}
        onClose={() => setRows(null)}
        title="Import statement"
        footer={
          rows ? (
            <>
              <Button variant="ghost" onClick={() => setRows(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!accountId && !newName.trim()}
                onClick={async () => {
                  setBusy(true);
                  const acct = accountId || (await saveAccount(null, { name: newName.trim(), kind: 'bank' }));
                  const r = await importStatement(rows.rows, acct);
                  setBusy(false);
                  setRows(null);
                  toast({
                    title: `Imported ${r.added}`,
                    body: r.skipped ? `${r.skipped} were already here` : undefined,
                    tone: 'success',
                  });
                }}
              >
                Import
              </Button>
            </>
          ) : undefined
        }
      >
        {rows ? (
          <div className="flex flex-col gap-3">
            <p className="text-body">
              {rows.rows.length} transactions found
              {rows.skipped ? ` (${rows.skipped} lines weren’t transactions)` : ''}. Ones you already have are
              skipped.
            </p>
            <Field label="Into account">
              {(id) => (
                <select
                  id={id}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className={select}
                >
                  <option value="">A new account…</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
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
                    placeholder="HDFC Savings"
                    onChange={(e) => setNewName(e.target.value)}
                  />
                )}
              </Field>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </>
  );
  return { pick: () => file.current?.click(), element };
}
