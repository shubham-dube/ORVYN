'use client';

import type { DropItem, DropProposal } from '@orvyn/contracts';
import { CalendarDays, CheckCircle2, FileText, Receipt, StickyNote } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Segmented } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { useMoneyMaybe } from '@/lib/money';
import { useSession } from '@/lib/session';

/** The Drop proposal editor (spec 0003, 0028 §C): what the reader suggests, switchable and editable, then Confirm. Used
 * by the Drop page and by the Capture bar when a photo or file is read in place. */

export const KIND_ICON = {
  task: CheckCircle2,
  event: CalendarDays,
  expense: Receipt,
  note: StickyNote,
  file: FileText,
} as const;

const local = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

export function Proposal({ item, onConfirm }: { item: DropItem; onConfirm(p: DropProposal): Promise<void> }) {
  const { me } = useSession();
  const money = useMoneyMaybe();
  const [p, setP] = useState<DropProposal>(item.proposal!);
  const [busy, setBusy] = useState(false);
  useEffect(() => setP(item.proposal!), [item.proposal]);
  const can = (k: string) => me?.role === 'owner' || !!me?.entitlements.includes(k as never);
  const kinds = [
    ...(can('today') ? (['task', 'event'] as const) : []),
    ...(can('money') ? (['expense'] as const) : []),
    'note' as const,
  ];
  const Icon = KIND_ICON[p.kind];
  const switchTo = (k: DropProposal['kind']) => {
    const title = 'title' in p ? p.title : 'merchant' in p ? p.merchant : '';
    const now = new Date();
    if (k === 'task')
      setP({
        kind: 'task',
        title: title || 'Task',
        dueDate: null,
        dueAt: null,
        durationMin: null,
        priority: 0,
        notes: '',
        why: p.why,
      });
    if (k === 'event')
      setP({
        kind: 'event',
        title: title || 'Event',
        start: now.toISOString(),
        end: new Date(now.getTime() + 3_600_000).toISOString(),
        location: '',
        notes: '',
        why: p.why,
      });
    if (k === 'expense')
      setP({
        kind: 'expense',
        amount: 1,
        currency: 'INR',
        direction: 'debit',
        merchant: title,
        category: 'Other',
        occurredAt: null,
        note: '',
        why: p.why,
      });
    if (k === 'note') setP({ kind: 'note', title: title || 'Note', text: item.text, why: p.why });
  };
  return (
    <div className="flex flex-col gap-3 rounded-orv-md border border-orv-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Icon size={16} className="text-orv-accent" aria-hidden />
        <Segmented
          label="What it is"
          value={p.kind}
          onChange={(v) => switchTo(v as DropProposal['kind'])}
          options={kinds.map((k) => ({ value: k, label: k[0]!.toUpperCase() + k.slice(1) }))}
        />
      </div>
      {p.why ? <p className="text-[12px] text-orv-text2">Why: {p.why}</p> : null}
      {p.kind === 'task' ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_200px]">
          <Field label="Title">
            {(id) => (
              <Input id={id} value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} />
            )}
          </Field>
          <Field label="When">
            {(id) => (
              <Input
                id={id}
                type={p.dueAt || !p.dueDate ? 'datetime-local' : 'date'}
                value={p.dueAt ? local(p.dueAt) : (p.dueDate ?? '')}
                onChange={(e) =>
                  setP(
                    e.target.type === 'date'
                      ? { ...p, dueDate: e.target.value || null }
                      : { ...p, dueAt: fromLocal(e.target.value), dueDate: null },
                  )
                }
              />
            )}
          </Field>
        </div>
      ) : p.kind === 'event' ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Title">
            {(id) => (
              <Input id={id} value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} />
            )}
          </Field>
          <Field label="Starts">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={local(p.start)}
                onChange={(e) => e.target.value && setP({ ...p, start: fromLocal(e.target.value)! })}
              />
            )}
          </Field>
          <Field label="Ends">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={local(p.end)}
                onChange={(e) => e.target.value && setP({ ...p, end: fromLocal(e.target.value)! })}
              />
            )}
          </Field>
        </div>
      ) : p.kind === 'expense' ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="Amount (₹)">
            {(id) => (
              <Input
                id={id}
                inputMode="decimal"
                value={String(p.amount)}
                onChange={(e) => {
                  const v = Number(e.target.value.replace(/,/g, ''));
                  if (v > 0) setP({ ...p, amount: v });
                }}
              />
            )}
          </Field>
          <Field label="Merchant">
            {(id) => (
              <Input id={id} value={p.merchant} onChange={(e) => setP({ ...p, merchant: e.target.value })} />
            )}
          </Field>
          <Field label="Category">
            {(id) => (
              <select
                id={id}
                value={p.category}
                onChange={(e) => setP({ ...p, category: e.target.value })}
                className="h-11 w-full rounded-orv-md border border-orv-line bg-orv-surface px-3 text-[14px]"
              >
                {[
                  ...new Set([
                    p.category,
                    ...(money?.categories.filter((c) => !c.archived).map((c) => c.name) ?? []),
                  ]),
                ].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      ) : (
        <Field label="Title">
          {(id) => <Input id={id} value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} />}
        </Field>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await onConfirm(p);
            setBusy(false);
          }}
        >
          {p.kind === 'note'
            ? 'Keep note'
            : p.kind === 'file'
              ? 'Keep in Library'
              : p.kind === 'expense'
                ? 'Add to Money'
                : 'Add to Today'}
        </Button>
      </div>
    </div>
  );
}
