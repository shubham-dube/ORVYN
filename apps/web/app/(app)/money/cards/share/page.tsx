'use client';

/** Share cards (the Money redesign, "CardsShare"). */
import { Suspense } from 'react';
import { ShareCardsPage } from '@/components/money-card-share';

export default function ShareRoute() {
  return (
    <div data-module="money">
      <Suspense>
        <ShareCardsPage />
      </Suspense>
    </div>
  );
}
