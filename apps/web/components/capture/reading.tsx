'use client';

import { type DropItem, type DropProposal, formatMoney } from '@orvyn/contracts';
import { ArrowUpRight, FileText, Mic, X } from 'lucide-react';
import Link from 'next/link';
import { Proposal } from '@/components/drop-proposal';
import { Spinner } from '@/components/ui/button';
import type { Made } from '@/lib/capture';
import { useDropMaybe } from '@/lib/drop';

export interface Reading {
  /** the Drop item */
  id: string;
  name: string;
  /** an object URL for a picture's thumbnail */
  preview?: string;
  voice?: boolean;
}

const madeFrom = (item: DropItem, p: DropProposal): Made => ({
  id: item.id,
  entity: 'drop',
  kind: 'drop',
  label:
    p.kind === 'expense'
      ? `${formatMoney(Math.round(p.amount * 100))}${p.merchant ? ` · ${p.merchant}` : ''}`
      : 'title' in p
        ? p.title
        : (item.fileName ?? 'Item'),
  detail: p.kind === 'expense' ? 'Money' : p.kind === 'note' || p.kind === 'file' ? 'Library' : 'Today',
  path: p.kind === 'expense' ? '/money' : p.kind === 'note' || p.kind === 'file' ? '/library' : '/today',
  at: Date.now(),
});

/**
 * A photo, file or voice note read in place (spec 0028 §C): `Reading…`, then the same proposal editor as Drop with
 * Confirm. Closing the bar is fine — the proposal waits in Drop.
 */
export function ReadingCard({
  r,
  onDone,
  onRemove,
}: {
  r: Reading;
  onDone(m: Made, title: string): void;
  onRemove(): void;
}) {
  const drop = useDropMaybe();
  const item = drop?.items.find((i) => i.id === r.id);
  const status = item?.status ?? 'new';
  return (
    <section
      aria-label={`Reading ${r.name}`}
      className="card flex flex-col gap-3 p-3.5"
      data-testid="capture-reading"
    >
      <header className="flex items-center gap-3">
        {r.preview ? (
          <img
            src={r.preview}
            alt=""
            className="size-11 shrink-0 rounded-orv-sm border border-orv-line object-cover"
          />
        ) : (
          <span data-module="drop" className="tile size-11 shrink-0 !rounded-[12px]">
            {r.voice ? <Mic size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-semibold">{r.name}</span>
          <span className="flex items-center gap-1.5 text-caption text-orv-text2" aria-live="polite">
            {status === 'new' || status === 'thinking' ? (
              <>
                <Spinner /> Reading…
              </>
            ) : status === 'proposed' ? (
              'Read — check it and confirm'
            ) : status === 'waiting' ? (
              'Waiting — it will be read later'
            ) : status === 'failed' ? (
              'Couldn’t read it'
            ) : (
              'Done'
            )}
          </span>
        </div>
        <Link
          href={`/drop?item=${r.id}`}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-orv-sm px-2 text-caption font-semibold text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
        >
          Drop <ArrowUpRight size={13} aria-hidden />
        </Link>
        <button
          type="button"
          aria-label="Hide (it stays in Drop)"
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-orv-sm text-orv-text3 hover:bg-orv-fill hover:text-orv-text"
        >
          <X size={15} />
        </button>
      </header>
      {status === 'new' || status === 'thinking' ? (
        <div className="flex flex-col gap-2" aria-hidden>
          <span className="skeleton block h-9" />
          <span className="skeleton block h-3 w-2/5" />
        </div>
      ) : status === 'proposed' && item?.proposal ? (
        <Proposal
          item={item}
          onConfirm={async (p) => {
            await drop!.confirm(item, p);
            onDone(
              madeFrom(item, p),
              p.kind === 'expense'
                ? `Added to Money · ${formatMoney(Math.round(p.amount * 100))}`
                : p.kind === 'note' || p.kind === 'file'
                  ? 'Kept in Library'
                  : 'Added to Today',
            );
          }}
        />
      ) : item?.problem ? (
        <p className="text-small text-orv-warning">{item.problem}</p>
      ) : null}
    </section>
  );
}
