'use client';

/**
 * Money → Activity (spec 0027 §E): search in plain words, chips, and every payment grouped by day. On the web it is
 * a table (Date · Merchant · Category · Account · Source · Amount); narrow screens get rows.
 */
import { type Account, type Category, type Transaction } from '@orvyn/contracts';

import { useMoney } from '@/lib/money';

import { Amount, CatTile, SourceMarks, txName } from './money-bits';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const acctName = (a?: Account) => (a ? `${a.name}${a.last4 ? ` ··${a.last4}` : ''}` : '');

/** What a row says about the money's kind: its category, or that it only moved. */
export function kindWord(t: Transaction, c?: Category) {
  if (t.transfer) return 'Moved';
  if (t.iouId) return t.direction === 'credit' ? 'Paid back' : 'Lent';
  if (t.refundOf) return 'Refund';
  return c?.name ?? 'Uncategorised';
}

/** One payment as a row (Overview's Recent, Activity on narrow screens). */
export function PaymentRow({
  t,
  onOpen,
  showDay,
}: {
  t: Transaction;
  onOpen(t: Transaction): void;
  showDay?: boolean;
}) {
  const { categories, accounts } = useMoney();
  const c = categories.find((x) => x.id === t.categoryId);
  const a = accounts.find((x) => x.id === t.accountId);
  const name = txName(t, c);
  return (
    <button
      type="button"
      onClick={() => onOpen(t)}
      className="flex min-h-12 w-full items-center gap-3 rounded-orv-sm px-2 py-1.5 text-left transition-colors hover:bg-orv-fill"
    >
      <CatTile c={c} tx={t} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{name}</span>
        <span className="tabular block truncate text-caption text-orv-text2">
          {[
            t.title && t.merchant ? t.merchant : null,
            kindWord(t, c),
            a ? acctName(a) : null,
            showDay
              ? new Date(t.occurredAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
              : null,
            time(t.occurredAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <Amount tx={t} className="text-body" />
        <SourceMarks tx={t} />
      </span>
    </button>
  );
}
