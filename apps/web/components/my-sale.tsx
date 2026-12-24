'use client';

import { useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';

/** My own application's figures for the Book (spec 0035 §10): lots I got, and what I sold at. */
export function MySaleSheet({
  issueId,
  issueName,
  lotSize,
  start,
  onClose,
  onSaved,
}: {
  issueId: string;
  issueName: string;
  lotSize: number | null;
  start: { allottedLots: number | null; soldPrice: number | null };
  onClose(): void;
  onSaved(): void;
}) {
  const toast = useToast();
  const [lots, setLots] = useState(start.allottedLots === null ? '' : String(start.allottedLots));
  const [price, setPrice] = useState(start.soldPrice === null ? '' : String(start.soldPrice));
  const [costs, setCosts] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/ipo/issues/${issueId}/mine`, {
        method: 'PUT',
        body: {
          allottedLots: lots === '' ? null : Number(lots),
          soldPrice: price === '' ? null : Number(price),
          ...(costs === '' ? {} : { saleCosts: Number(costs) }),
        },
      });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'That didn’t work', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      title="My application"
      subtitle={issueName}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Field
          label="Lots I got"
          hint={lotSize ? `${lotSize} shares a lot · 0 if not allotted` : '0 if not allotted'}
        >
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              value={lots}
              onChange={(e) => setLots(e.target.value.replace(/\D/g, ''))}
            />
          )}
        </Field>
        <Field label="Sold at (₹ a share)" hint="Leave empty if you still hold them.">
          {(id) => (
            <Input id={id} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          )}
        </Field>
        <Field label="Brokerage and charges (₹)">
          {(id) => (
            <Input id={id} inputMode="decimal" value={costs} onChange={(e) => setCosts(e.target.value)} />
          )}
        </Field>
      </div>
    </Sheet>
  );
}
