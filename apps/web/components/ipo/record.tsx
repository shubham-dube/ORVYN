'use client';

import type { IpoSettle } from '@orvyn/contracts';
import { useEffect, useMemo, useState } from 'react';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDo } from '@/lib/ipo-data';
import { firstName, inr } from '@/lib/ipo-look';
import { Act, Chip, Nothing, PersonTile, Pick } from './kit';

/** Money I sent or got back, written down in two taps (spec 0035 §2). ORVYN never moves money. */
export function RecordMoney({
  record,
  start,
  onDone,
}: {
  record: IpoSettle['record'];
  start?: { partnerId: string; way: 'sent' | 'back'; amountMinor?: number } | null;
  onDone(): void;
}) {
  const { busy, run } = useDo();
  const [way, setWay] = useState<'sent' | 'back'>(start?.way ?? 'sent');
  const [who, setWho] = useState<string | null>(start?.partnerId ?? null);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [amount, setAmount] = useState<number | null>(start?.amountMinor ?? null);
  const [typed, setTyped] = useState<string | null>(null);
  const [payer, setPayer] = useState(0);
  useEffect(() => {
    if (!start) return;
    setWho(start.partnerId);
    setWay(start.way);
    setAmount(start.amountMinor ?? null);
    setTyped(null);
    setPicking(false);
  }, [start]);
  const p = record.people.find((x) => x.partnerId === who) ?? record.people[0] ?? null;
  const pills = useMemo(() => {
    const extra = start?.amountMinor && start.partnerId === p?.partnerId ? [start.amountMinor] : [];
    return [...new Set([...extra, ...(p?.amounts ?? [])])].slice(0, 3);
  }, [p, start]);
  if (!p) return <Nothing>Add someone in People first.</Nothing>;
  const minor =
    typed !== null ? Math.round((Number(typed.replace(/,/g, '')) || 0) * 100) : (amount ?? pills[0] ?? 0);
  const from = record.payers[payer] ?? record.payers[0];
  const other = record.payers.length > 1 ? record.payers[(payer + 1) % record.payers.length]! : null;
  const who1 = firstName(p.name);
  if (picking) {
    const shown = record.people.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
    return (
      <div className="flex flex-col gap-3">
        <Input
          autoFocus
          aria-label="Search people"
          placeholder="Search people"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="flex max-h-[260px] flex-col overflow-y-auto">
          {shown.map((x) => (
            <button
              key={x.partnerId}
              type="button"
              onClick={() => {
                setWho(x.partnerId);
                setAmount(null);
                setTyped(null);
                setPicking(false);
              }}
              className="orv-row-press flex items-center gap-2.5 rounded-[10px] p-1.5 text-left font-medium hover:bg-orv-raised"
            >
              <PersonTile name={x.name} />
              {x.name}
            </button>
          ))}
          {!shown.length ? <Nothing>Nobody by that name.</Nothing> : null}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Pick
        grow
        height={34}
        label="Direction"
        value={way}
        onChange={setWay}
        options={[
          ['sent', 'I sent'],
          ['back', 'I got back'],
        ]}
      />
      <div className="flex items-center gap-2.5">
        <PersonTile name={p.name} />
        <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
        <Act look="ghost" size={30} onClick={() => setPicking(true)}>
          Change
        </Act>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {pills.map((x) => {
          const on = typed === null && x === minor;
          return (
            <button
              key={x}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setTyped(null);
                setAmount(x);
              }}
              className={cn(
                'tabular h-9 rounded-[10px] border px-3.5 text-[14px] font-semibold transition-colors',
                on
                  ? 'border-orv-accent-fill bg-orv-accent-soft text-orv-accent-ink'
                  : 'border-orv-line-strong bg-orv-surface hover:bg-orv-raised',
              )}
            >
              {inr(x)}
            </button>
          );
        })}
        {typed === null ? (
          <button
            type="button"
            onClick={() => setTyped('')}
            className="h-9 rounded-[10px] border border-orv-line-strong bg-orv-surface px-3.5 text-[14px] font-semibold hover:bg-orv-raised"
          >
            Other
          </button>
        ) : (
          <input
            autoFocus
            inputMode="decimal"
            aria-label="Amount in rupees"
            placeholder="₹"
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d.]/g, ''))}
            className="field-ring tabular h-9 w-28 rounded-[10px] px-3 text-[14px] font-semibold outline-none"
          />
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] text-orv-text2">
        {p.round && way === 'sent' ? (
          <>
            For <Chip tone="accent">{p.round.name}</Chip>
          </>
        ) : null}
        {from && way === 'sent' ? (
          <>
            {p.round ? '· ' : ''}Paid by <Chip>{from.name}</Chip>
            {other ? (
              <button
                type="button"
                className="underline hover:text-orv-text"
                onClick={() => setPayer((payer + 1) % record.payers.length)}
              >
                {other.name} paid
              </button>
            ) : null}
          </>
        ) : null}
        {way === 'back' ? 'Into your bank' : null}
      </p>
      <Act
        look="pri"
        size={44}
        className="w-full"
        disabled={!minor}
        busy={busy === 'save'}
        onClick={() =>
          void run(
            'save',
            async () => {
              await api('/ipo/pool/ledger', {
                method: 'POST',
                body: {
                  kind: way === 'sent' ? 'fund' : 'return',
                  partnerId: p.partnerId,
                  sourceId: way === 'sent' ? (from?.sourceId ?? null) : null,
                  roundId: way === 'sent' ? (p.round?.id ?? null) : null,
                  amount: minor / 100,
                },
              });
              setTyped(null);
              onDone();
            },
            way === 'sent' ? `Sent ${who1} ${inr(minor)}` : `Got ${inr(minor)} back from ${who1}`,
          )
        }
      >
        {way === 'sent'
          ? `Save: sent ${who1} ${inr(minor)}${p.round ? ` for ${firstName(p.round.name)}` : ''}`
          : `Save: ${who1} returned ${inr(minor)}`}
      </Act>
    </div>
  );
}
