'use client';

/** The cards figures from the server (spec 0034 §4, §5): dues, cash from cards and what debt costs by month. */
import { type CardsView as CardsData } from '@orvyn/contracts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSync } from '@/lib/sync';

const LOAN_KEY = 'orvyn.money.loanRate';

/** The Cards figures from the server, again whenever anything syncs; the loan rate to compare is kept on this device. */
export function useCards() {
  const { version } = useSync();
  const [loanRate, setLoanRate] = useState(() =>
    typeof window === 'undefined' ? '' : (localStorage.getItem(LOAN_KEY) ?? ''),
  );
  const [data, setData] = useState<CardsData | null>(null);
  const [failed, setFailed] = useState(false);
  const rateBp = /^\d+(\.\d+)?$/.test(loanRate) ? Math.round(Number(loanRate) * 100) : null;
  const load = useCallback(async () => {
    try {
      setData(await api<CardsData>(`/money/cards${rateBp ? `?loanRateBp=${rateBp}` : ''}`));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [rateBp]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const setRate = (v: string) => {
    setLoanRate(v);
    localStorage.setItem(LOAN_KEY, v);
  };
  return { data, failed, load, loanRate, setRate };
}
