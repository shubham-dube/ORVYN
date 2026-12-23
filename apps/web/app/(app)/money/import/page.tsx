'use client';

/** Import statements, and looking at one before bringing it in (the Money redesign, "ImportStart", "ImportReview"). */
import { Suspense } from 'react';
import { ImportPage } from '@/components/money-import-page';

export default function ImportRoute() {
  return (
    <div data-module="money">
      <Suspense>
        <ImportPage />
      </Suspense>
    </div>
  );
}
