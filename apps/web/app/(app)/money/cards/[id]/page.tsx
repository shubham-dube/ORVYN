'use client';

/** One card's page (the Money redesign, "CardPage"). */
import { useParams } from 'next/navigation';
import { CardPage } from '@/components/money-card-page';

export default function CardRoute() {
  const { id } = useParams<{ id: string }>();
  return (
    <div data-module="money">
      <CardPage id={id} />
    </div>
  );
}
