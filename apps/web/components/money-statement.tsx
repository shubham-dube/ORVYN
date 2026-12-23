'use client';

/**
 * Statements (spec 0034 §7, ADR-0024): a PDF, Excel or CSV file is read on the server in memory and dropped. The person
 * sees every row matched and suggested, grouped — Needs you, New spending, Money moved, Already here, Left out — and
 * brings it in. Undo takes back the whole import.
 */
import { type BringInRequest, type StatementRead } from '@orvyn/contracts';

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
  { value: 'card-bill', label: 'Card bill' },
  { value: 'atm', label: 'ATM: to Cash' },
  { value: 'refund', label: 'Refund' },
  { value: 'cost', label: 'Bank charge' },
  { value: 'leave', label: 'Leave out' },
];
