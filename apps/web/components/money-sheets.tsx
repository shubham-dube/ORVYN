'use client';

/** Money's sheets (spec 0027 §E): a payment. */
import { formatMoney, type Transaction } from '@orvyn/contracts';
import { merchantKey } from '@orvyn/money';
import { Check, Store, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Segmented, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { seenLine } from '@/lib/money-view';
import { SourceMarks } from './money-bits';
import { linkRefund, MerchantSheet, useRefundOf } from './money-brain';

const select = 'field-ring h-11 w-full rounded-orv-md px-3 text-body text-orv-text';

// ------------------------------------------------------------------ a payment

export function TxSheet({ tx, onClose }: { tx: Transaction | null; onClose(): void }) {
  const { categories, accounts, transactions, updateTransaction, removeTransaction } = useMoney();
  const toast = useToast();
  const [d, setD] = useState<Transaction | null>(tx);
  const [shown, setShown] = useState<string | null>(null);
  const [merchant, setMerchant] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (tx && shown !== tx.id) {
    setShown(tx.id);
    setD(tx);
    setAll(false);
  }
  if (!tx && shown) setShown(null);
  const refundFor = useRefundOf(tx);
  const refunded = d?.refundOf ? transactions.find((t) => t.id === d.refundOf) : undefined;
  // how it is filed changed, and there are more with this name: offered to them all, and to the next ones
  const refiled =
    !!d && !!tx && (d.categoryId !== tx.categoryId || d.counted !== tx.counted || d.transfer !== tx.transfer);
  const alike =
    d && merchantKey(d.merchant)
      ? transactions.filter(
          (t) =>
            t.id !== d.id &&
            t.direction === d.direction &&
            !t.refundOf &&
            merchantKey(t.merchant) === merchantKey(d.merchant),
        )
      : [];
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
    if (all && refiled) {
      const as = { categoryId: d.categoryId, counted: d.counted, transfer: d.transfer, reviewed: true };
      const before = alike.map((t) => ({
        id: t.id,
        was: { categoryId: t.categoryId, counted: t.counted, transfer: t.transfer, reviewed: t.reviewed },
      }));
      for (const t of alike) await updateTransaction(t.id, as);
      // the server files the next ones the same way; offline or refused, these are filed all the same
      void api('/money/rules', {
        method: 'POST',
        body: {
          merchant: d.merchant,
          action: d.transfer ? 'transfer' : !d.counted ? 'person' : 'category',
          categoryId: d.categoryId,
          always: true,
        },
      }).catch(() => {});
      toast({
        title: `${alike.length + 1} from ${d.merchant} filed`,
        body: 'The next ones too.',
        tone: 'success',
        action: {
          label: 'Undo',
          run: () => {
            for (const b of before) void updateTransaction(b.id, b.was);
          },
        },
      });
    }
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
                <span className="block text-caption text-orv-text2">Off for money to or from a person</span>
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
          {refiled && merchantKey(d.merchant) && (d.categoryId || d.transfer || !d.counted) ? (
            <label className="flex items-center gap-2 rounded-orv-md bg-orv-fill px-3 py-2 text-callout">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => setAll(e.target.checked)}
                className="size-4 accent-[var(--orv-accent)]"
              />
              {alike.length
                ? `The other ${alike.length} from ${d.merchant} too, and from now on`
                : `${d.merchant} from now on too`}
            </label>
          ) : null}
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
