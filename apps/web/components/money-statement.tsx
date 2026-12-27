'use client';

/**
 * Statements (spec 0034 §7, spec 0037): a PDF, Excel or CSV file is read on the server in memory, tidied and dropped.
 * The person sees every row cleaned, matched and filed — Needs you, Spending, Came in, Doesn't count, Already here,
 * Left out — and brings it in. Undo takes back the whole import.
 */
import {
  type BringInRequest,
  type Category,
  type StatementRead,
  type StatementRowView,
} from '@orvyn/contracts';

import { API_URL, ApiError, getAccessToken, refreshSession } from '@/lib/api';

/** The statement's bytes, sent as they are. Refreshes the session once on 401. */
export async function sendStatement(file: File, password?: string): Promise<StatementRead> {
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

export type Answer = BringInRequest['answers'][string];

/** What a statement row can be, as the review's selects offer it. */
export const KINDS: { value: Answer['kind']; label: string }[] = [
  { value: 'spend', label: 'Spending' },
  { value: 'came-in', label: 'Came in' },
  { value: 'transfer', label: 'My transfer' },
  { value: 'person', label: 'With a person' },
  { value: 'card-bill', label: 'Card bill' },
  { value: 'atm', label: 'ATM: to Cash' },
  { value: 'refund', label: 'Refund' },
  { value: 'cost', label: 'Bank charge' },
  { value: 'leave', label: 'Leave out' },
];

/** The kinds that only move money: kept, never counted. */
export const MOVED: Answer['kind'][] = ['person', 'transfer', 'card-bill', 'atm'];

/** What a row is now: the person's answer, else the suggestion. */
export const answerOf = (r: StatementRowView, a: Answer | undefined): Answer =>
  a ?? { kind: r.suggestion.kind, categoryId: r.suggestion.categoryId };

const kindFor = (c: Pick<Category, 'kind' | 'slug'>): Answer['kind'] =>
  c.kind === 'income' ? (c.slug === 'refunds' ? 'refund' : 'came-in') : c.slug === 'fees' ? 'cost' : 'spend';

/**
 * The one question a row asks: what is it? A category (it counts), a way it only moved (it doesn't), or left out.
 */
export function WhatSelect({
  label,
  row,
  value,
  categories,
  warn,
  onChange,
}: {
  label: string;
  row: StatementRowView;
  value: Answer;
  categories: Category[];
  /** nothing could name it yet */
  warn?: boolean;
  onChange(a: Answer): void;
}) {
  const debit = row.direction === 'debit';
  const cats = categories.filter((c) => !c.archived && c.kind === (debit ? 'expense' : 'income'));
  const none = debit ? 'spend' : 'came-in';
  const known = cats.some((c) => c.id === value.categoryId);
  const now =
    MOVED.includes(value.kind) || value.kind === 'leave'
      ? value.kind
      : known
        ? `c:${value.categoryId}`
        : none;
  return (
    <select
      aria-label={label}
      value={now}
      onChange={(e) => {
        const v = e.target.value;
        const c = v.startsWith('c:') ? cats.find((x) => x.id === v.slice(2)) : undefined;
        onChange(
          c ? { kind: kindFor(c), categoryId: c.id } : { kind: v as Answer['kind'], categoryId: null },
        );
      }}
      className={
        'h-9 w-full max-w-[200px] truncate rounded-[10px] border bg-orv-surface px-2.5 text-[13px] font-medium hover:bg-orv-sunken ' +
        (warn ? 'border-orv-warning' : 'border-orv-line-strong')
      }
    >
      <option value={none}>{debit ? 'Pick what for' : 'Income'}</option>
      <optgroup label={debit ? 'Spending' : 'Income'}>
        {cats.map((c) => (
          <option key={c.id} value={`c:${c.id}`}>
            {c.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="Doesn’t count">
        {KINDS.filter((k) => MOVED.includes(k.value) && (debit || k.value !== 'atm')).map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </optgroup>
      <option value="leave">Leave out</option>
    </select>
  );
}
