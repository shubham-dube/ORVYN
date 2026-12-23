'use client';

/** The cards figures from the server (spec 0034 §4, §5): dues, cash from cards and what debt costs by month. */
import { type CardsView as CardsData } from '@orvyn/contracts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSync } from '@/lib/sync';

const LOAN_KEY = 'orvyn.money.loanRate';
/** the last figures the server gave, shown at once next time while fresh ones come */
const CARDS_KEY = 'orvyn.money.cards';
const lastCards = (): CardsData | null => {
  try {
    return JSON.parse(localStorage.getItem(CARDS_KEY) ?? 'null') as CardsData | null;
  } catch {
    return null;
  }
};

/** The Cards figures from the server, again whenever anything syncs; the loan rate to compare is kept on this device. */
export function useCards() {
  const { version } = useSync();
  const [loanRate, setLoanRate] = useState(() =>
    typeof window === 'undefined' ? '' : (localStorage.getItem(LOAN_KEY) ?? ''),
  );
  const [data, setData] = useState<CardsData | null>(null);
  useEffect(() => setData((d) => d ?? lastCards()), []);
  const [failed, setFailed] = useState(false);
  const rateBp = /^\d+(\.\d+)?$/.test(loanRate) ? Math.round(Number(loanRate) * 100) : null;
  const load = useCallback(async () => {
    try {
      const d = await api<CardsData>(`/money/cards${rateBp ? `?loanRateBp=${rateBp}` : ''}`);
      setData(d);
      try {
        localStorage.setItem(CARDS_KEY, JSON.stringify(d));
      } catch {
        /* full or blocked: fine */
      }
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
