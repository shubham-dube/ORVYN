'use client';

/**
 * Money v3 step 1 (spec 0034 §2, ADR-0023): ORVYN never makes an account by itself. Payments it couldn't place wait
 * here as "Which account is Kotak ··7734?", answered once for all of them; accounts capture split before are offered
 * as one, with a preview and 30 days to undo.
 */
import { type Account, type AccountHint, formatMoney } from '@orvyn/contracts';
import { choicesFor, hintKey } from '@orvyn/money';

import { useMemo } from 'react';

import { useMoney } from '@/lib/money';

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
