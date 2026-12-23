'use client';

/** Is this the same bank? (the Money redesign, "SameBank"). */
import { Suspense } from 'react';
import { SameBankPage } from '@/components/money-check-page';

export default function SameBankRoute() {
  return (
    <div data-module="money">
      <Suspense>
        <SameBankPage />
      </Suspense>
    </div>
  );
}
