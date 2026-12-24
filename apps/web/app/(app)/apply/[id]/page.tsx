'use client';

import { useParams } from 'next/navigation';
import { ApplyReview } from '@/components/apply/review';

/** One application (spec 0036): what was written, where it came from, and Submit. */
export default function ApplicationPage() {
  const { id } = useParams<{ id: string }>();
  return <ApplyReview id={id} />;
}
