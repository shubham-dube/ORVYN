'use client';

import { useRouter } from 'next/navigation';
import { use, useEffect } from 'react';
import { IpoLoading } from '@/components/ipo/kit';
import { api } from '@/lib/api';

/** A round lives on its IPO's page now; links in old notifications land there. */
export default function RoundPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  useEffect(() => {
    void api<{ issue: { id: string } }>(`/ipo/pool/rounds/${id}`).then(
      (r) => router.replace(`/ipo/${r.issue.id}`),
      () => router.replace('/ipo'),
    );
  }, [id, router]);
  return <IpoLoading />;
}
