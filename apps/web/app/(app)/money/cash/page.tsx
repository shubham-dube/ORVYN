'use client';

/** Cash from a card (the Money redesign, "CashOut"). */
import { Suspense } from 'react';
import { CashPage } from '@/components/money-cash-page';

export default function CashRoute() {
  return (
    <div data-module="money">
      <Suspense>
        <CashPage />
      </Suspense>
    </div>
  );
}
