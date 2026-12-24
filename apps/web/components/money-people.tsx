'use client';

import { formatMoney, type Person, type PersonEntry } from '@orvyn/contracts';
import { ArrowDownLeft, ArrowUpRight, Plus, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useMoney } from '@/lib/money';
import { toMinor } from './money-extras';
import { Btn, money, Panel, Row, Tile } from './money-kit';

/** Each person's balance: the sum of their entries (+ they hold mine, − I hold theirs). */
export function usePeopleBalances() {
  const { people, personEntries } = useMoney();
  return useMemo(() => {
    const sum = new Map<string, number>();
    for (const e of personEntries) sum.set(e.personId, (sum.get(e.personId) ?? 0) + e.amountMinor);
    return people
      .map((p) => ({ person: p, balanceMinor: sum.get(p.id) ?? 0 }))
      .sort(
        (a, b) =>
          Math.abs(b.balanceMinor) - Math.abs(a.balanceMinor) || a.person.name.localeCompare(b.person.name),
      );
  }, [people, personEntries]);
}

const said = (b: number) => (b > 0 ? 'holds mine' : b < 0 ? 'I hold theirs' : 'square');

/**
 * With people (spec 0035 §3): what each person holds of mine or I hold of theirs. Sent and Received are one tap each;
 * a person's page shows every movement, and settles a chain ("Neha's ₹15,000 is with Ravi") directly.
 */
export function WithPeople() {
  const balances = usePeopleBalances();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const live = balances.filter((b) => !b.person.archived || b.balanceMinor !== 0);
  const holds = live.reduce((s, b) => s + Math.max(0, b.balanceMinor), 0);
  return (
    <Panel
      title="With people"
      total={holds ? money(holds) : undefined}
      aside={
        <Btn size="sm" onClick={() => setAdding(true)} aria-label="Add a person">
          <Plus size={14} aria-hidden />
          Add
        </Btn>
      }
    >
      {live.length ? (
        <div>
          {live.slice(0, 8).map(({ person: p, balanceMinor: b }) => (
            <Row
              key={p.id}
              onClick={() => setOpen(p.id)}
              label={`${p.name}, ${said(b)}${b ? ` ${money(Math.abs(b))}` : ''}`}
              tile={
                <Tile soft={b < 0 ? 'warning' : b > 0 ? 'accent' : 'neutral'}>
                  {p.name[0]?.toUpperCase()}
                </Tile>
              }
              title={p.name}
              sub={`${said(b)}${p.sure ? '' : ' · not sure'}`}
              value={b ? money(Math.abs(b)) : '—'}
            />
          ))}
        </div>
      ) : (
        <p className="text-[13px] text-orv-text2">
          Money you give friends or family and get back: add them, and payments to or from them are asked
          about.
        </p>
      )}
      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={balances.find((b) => b.person.id === open)?.person.name ?? ''}
      >
        {open ? <PersonSheet id={open} /> : null}
      </Sheet>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add a person">
        <AddPerson onDone={(id) => (setAdding(false), setOpen(id))} />
      </Sheet>
    </Panel>
  );
}

function AddPerson({ onDone }: { onDone(id: string): void }) {
  const { savePerson } = useMoney();
  const [f, setF] = useState({ name: '', phone: '', upi: '' });
  const field = (k: keyof typeof f, label: string, hint = '') => (
    <label className="flex flex-col gap-1 text-[13px] text-orv-text2">
      {label}
      <input
        value={f[k]}
        placeholder={hint}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
        className="h-10 rounded-[10px] border border-orv-line bg-transparent px-3 text-[14px] text-orv-text"
      />
    </label>
  );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!f.name.trim()) return;
        onDone(await savePerson(null, { name: f.name.trim(), phone: f.phone.trim(), upi: f.upi.trim() }));
      }}
    >
      {field('name', 'Name')}
      {field('phone', 'Phone', 'so payments from them are recognised')}
      {field('upi', 'UPI ID', 'name@bank')}
      <Btn tone="primary" type="submit" disabled={!f.name.trim()}>
        Add
      </Btn>
    </form>
  );
}

function PersonSheet({ id }: { id: string }) {
  const { people, personEntries, savePerson, addPersonEntry, removePersonEntry } = useMoney();
  const balances = usePeopleBalances();
  const toast = useToast();
  const p = people.find((x) => x.id === id);
  const b = balances.find((x) => x.person.id === id)?.balanceMinor ?? 0;
  const [amount, setAmount] = useState(() => String((p?.quickMinor ?? 1_500_000) / 100));
  const mine = personEntries.filter((e) => e.personId === id);
  // whose money this person holds, given for them ("for Neha"): the chain to settle directly
  const chains = useMemo(() => {
    const by = new Map<string, number>();
    for (const e of mine)
      if (e.forPersonId) by.set(e.forPersonId, (by.get(e.forPersonId) ?? 0) + e.amountMinor);
    return [...by]
      .filter(([, v]) => v > 0)
      .map(([pid, v]) => ({ person: people.find((x) => x.id === pid), amountMinor: v }))
      .filter((c): c is { person: Person; amountMinor: number } => !!c.person);
  }, [mine, people]);
  if (!p) return null;
  const minor = toMinor(amount);
  const move = async (sign: 1 | -1) => {
    if (!minor) return;
    const entryId = await addPersonEntry({
      personId: id,
      amountMinor: sign * minor,
      kind: sign > 0 ? 'sent' : 'received',
    });
    if (sign > 0 && minor !== p.quickMinor) await savePerson(id, { quickMinor: minor });
    toast({
      title: `${sign > 0 ? 'Sent' : 'Received'} ${formatMoney(minor)}`,
      body: sign > 0 ? `${p.name} holds it now.` : `Back from ${p.name}.`,
      tone: 'success',
      action: { label: 'Undo', run: () => void removePersonEntry(entryId) },
    });
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-[13px] text-orv-text2">
          {b > 0 ? 'Holds of mine' : b < 0 ? 'I hold of theirs' : 'Square'}
        </div>
        <div className="tabular text-[32px] font-semibold tracking-[-0.03em]">{money(Math.abs(b))}</div>
      </div>
      <div className="flex items-center gap-2">
        <label className="flex h-10 flex-1 items-center gap-1 rounded-[10px] border border-orv-line px-3">
          <span className="text-orv-text2">₹</span>
          <input
            aria-label="Amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="tabular min-w-0 flex-1 bg-transparent text-[15px] outline-none"
          />
        </label>
        <Btn onClick={() => void move(1)} disabled={!minor}>
          <ArrowUpRight size={15} aria-hidden />
          Sent
        </Btn>
        <Btn onClick={() => void move(-1)} disabled={!minor}>
          <ArrowDownLeft size={15} aria-hidden />
          Received
        </Btn>
      </div>
      {chains.map((c) => (
        <div
          key={c.person.id}
          className="flex items-center gap-3 rounded-[12px] bg-orv-sunken p-3 text-[13px]"
        >
          <Users size={16} className="flex-none text-orv-text2" aria-hidden />
          <span className="flex-1">
            {c.person.name}’s {formatMoney(c.amountMinor)} is with {p.name}.
          </span>
          <Btn
            size="sm"
            onClick={async () => {
              await api('/money/people/settle', {
                method: 'POST',
                body: { fromId: p.id, toId: c.person.id, amountMinor: c.amountMinor },
              });
              toast({
                title: `${p.name} paid ${c.person.name}`,
                body: 'Both are square for this.',
                tone: 'success',
              });
            }}
          >
            Settle directly
          </Btn>
        </div>
      ))}
      <label className="inline-flex items-center gap-2 text-[13px] text-orv-text2">
        <input
          type="checkbox"
          checked={!p.sure}
          onChange={(e) => void savePerson(id, { sure: !e.target.checked })}
        />
        Not sure it comes back: count it only after what’s coming
      </label>
      <section aria-label="Movements">
        <h3 className="mb-1 text-[13px] font-medium text-orv-text2">Movements</h3>
        {mine.length ? (
          <ul className="flex flex-col">
            {mine.slice(0, 40).map((e) => (
              <Movement key={e.id} e={e} people={people} />
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-orv-text2">Nothing yet.</p>
        )}
      </section>
    </div>
  );
}

const KIND: Record<PersonEntry['kind'], string> = {
  sent: 'Sent',
  received: 'Received',
  result: 'IPO result',
  adjust: 'Adjusted',
  settle: 'Settled',
};

function Movement({ e, people }: { e: PersonEntry; people: Person[] }) {
  const forWhom = e.forPersonId ? people.find((p) => p.id === e.forPersonId)?.name : null;
  const sub = [
    new Date(e.on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
    e.tag === 'ipo' ? 'IPO' : null,
    forWhom ? `for ${forWhom}` : null,
    e.paidBy ? `paid by ${e.paidBy}` : null,
    e.note || null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="flex items-baseline gap-3 border-t border-orv-line py-2 text-[13.5px] first:border-t-0">
      <span className="min-w-0 flex-1">
        {KIND[e.kind] ?? e.kind}
        <span className="block truncate text-[12px] text-orv-text2">{sub}</span>
      </span>
      <span className="tabular">
        {e.amountMinor > 0 ? '+' : '−'}
        {formatMoney(Math.abs(e.amountMinor))}
      </span>
    </li>
  );
}
