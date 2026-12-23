'use client';

/**
 * Cost of debt and Stable debt (spec 0034 §3, §6; the Money redesign, "CostOf" and "Stable").
 * Cost of debt: what keeping the debt costs month by month, this month by kind, what one loan would cost instead, and
 * whether it's going down. Stable debt: the parts left on cards on purpose, edited in place with In hand shown live,
 * saved from today (earlier days keep what they were), and the changes it went through.
 */
import { formatMoney, MONEY_STABLE } from '@orvyn/contracts';
import { costKindOf, standing, stableOn } from '@orvyn/money';
import { Banknote, Percent, Plus, Receipt, Scale, TrendingDown, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { useMoney } from '@/lib/money';
import { dayIn, zone } from './money-bits';
import { useCards } from './money-cards';
import { toMinor } from './money-extras';
import { Btn, money, Panel, Pill, Row, SubHeader, Tile } from './money-kit';
import { useStanding, useStandingInput } from './money-now';

const monthShort = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }).slice(0, 3);
const monthLong = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
const pct1 = (bp: number) => `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
// 130000 → 1,30,000 while typing, keeping a decimal part as typed
const grouped = (v: string) => {
  const [whole, frac] = v.split('.');
  const w = whole ? Number(whole).toLocaleString('en-IN') : '';
  return frac !== undefined ? `${w}.${frac}` : w;
};
const dayLong = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

// ------------------------------------------------------------------ cost of debt

export function CostPage() {
  const cards = useCards();
  const s = useStanding();
  const { transactions, accounts, groups, stable, ready } = useMoney();
  const tz = zone();
  const month = dayIn(new Date(), tz).slice(0, 7);
  // always the last six months, so a quiet month shows as an empty bar instead of disappearing
  const costs = useMemo(() => {
    const got = cards.data?.costs ?? [];
    const [y, m] = month.split('-').map(Number);
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(Date.UTC(y!, m! - 6 + i, 1));
      const key = d.toISOString().slice(0, 7);
      const none: (typeof got)[number] = {
        month: key,
        costMinor: 0,
        yearRateBp: null,
        avgOnCardsMinor: null,
        loanMinor: null,
        byKind: {},
      };
      return got.find((c) => c.month === key) ?? none;
    });
  }, [cards.data, month]);
  const [rateText, setRateText] = useState(cards.loanRate || '15');
  const now = costs.find((c) => c.month === month) ?? costs.at(-1);
  const first = costs.find((c) => c.costMinor > 0);
  const change =
    first && now && first !== now && first.costMinor > 0
      ? Math.round(((now.costMinor - first.costMinor) / first.costMinor) * 100)
      : null;
  const top = Math.max(1, ...costs.map((c) => c.costMinor));
  const rated = [...costs].reverse().find((c) => c.yearRateBp !== null);
  const rateBp = rated?.yearRateBp ?? null;
  const debt = s.stableDebtMinor > 0 ? s.stableDebtMinor : s.onCardsMinor;
  const onCardsYear = rateBp !== null ? Math.round((debt * rateBp) / 10_000) : null;
  const loanBp = /^\d+(\.\d+)?$/.test(rateText) ? Math.round(Number(rateText) * 100) : null;
  const loanYear = loanBp !== null ? Math.round((debt * loanBp) / 10_000) : null;
  const barMax = Math.max(1, onCardsYear ?? 0, loanYear ?? 0);
  // this month, by kind: which cards charged interest or late fees, and cash taken how often at what charge
  const cardIds = new Set(accounts.filter((a) => a.kind === 'card').map((a) => a.id));
  const interestCards = [
    ...new Set(
      transactions
        .filter(
          (t) =>
            t.accountId &&
            cardIds.has(t.accountId) &&
            dayIn(new Date(t.occurredAt), tz).slice(0, 7) === now?.month &&
            ['interest', 'late'].includes(costKindOf(`${t.merchant ?? ''} ${t.rawMerchant ?? ''}`) ?? ''),
        )
        .map((t) => {
          const a = accounts.find((x) => x.id === t.accountId);
          return a?.institution ?? a?.name ?? '';
        })
        .filter(Boolean),
    ),
  ];
  const cashThisMonth = groups.filter(
    (g) => g.state !== 'cancelled' && dayIn(new Date(g.chargedAt), tz).slice(0, 7) === now?.month,
  );
  const cashCharged = cashThisMonth.reduce(
    (a, g) =>
      a + transactions.filter((t) => g.chargeIds.includes(t.id)).reduce((x, t) => x + t.amountMinor, 0),
    0,
  );
  const by = now?.byKind ?? {};
  const cashBp = cashCharged > 0 ? Math.round(((by.cash ?? 0) / cashCharged) * 10_000) : null;
  // stable debt across the year
  const today = dayIn(new Date(), tz);
  const janStable = stableOn(stable, `${today.slice(0, 4)}-01-31`).reduce((a, p) => a + p.amountMinor, 0);

  if (!ready || (!cards.data && !cards.failed))
    return (
      <>
        <SubHeader title="Cost of debt" back="/money?view=cards" />
        <div className="h-64 animate-pulse rounded-[20px] border border-orv-line bg-orv-surface" />
      </>
    );
  return (
    <>
      <SubHeader title="Cost of debt" back="/money?view=cards" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="What keeping the debt costs"
            sub="Charges for cash, interest, late fees and GST"
            aside={
              change !== null && change !== 0 ? (
                <Pill tone={change < 0 ? 'success' : 'warning'}>
                  {change < 0 ? 'Down' : 'Up'} {Math.abs(change)}% since {monthLong(first!.month)}
                </Pill>
              ) : null
            }
          >
            <div
              role="img"
              aria-label={costs.map((c) => `${monthLong(c.month)} ${formatMoney(c.costMinor)}`).join(', ')}
              className="flex h-[176px] items-end gap-3 pt-2 sm:gap-6"
            >
              {costs.map((c) => {
                const on = c.month === now?.month;
                return (
                  <div key={c.month} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                    <span
                      className={
                        'tabular text-[13px] ' + (on ? 'font-semibold text-orv-text' : 'text-orv-text2')
                      }
                    >
                      {money(c.costMinor)}
                    </span>
                    <span
                      className="w-full max-w-[46px] rounded-t-[4px] transition-[height] duration-500"
                      style={{
                        height: `${Math.max(2, (c.costMinor / top) * 128)}px`,
                        background: on ? 'var(--orv-chart-cards)' : 'var(--orv-chart-cards2)',
                      }}
                    />
                    <span className="text-[12px] text-orv-text2">{monthShort(c.month)}</span>
                  </div>
                );
              })}
            </div>
          </Panel>

          {now ? (
            <Panel title={monthLong(now.month)} total={money(now.costMinor)}>
              <Row
                tile={
                  <Tile soft="neutral">
                    <Banknote size={17} />
                  </Tile>
                }
                title="Cash from cards"
                sub={
                  cashThisMonth.length
                    ? `${cashThisMonth.length} time${cashThisMonth.length === 1 ? '' : 's'}${cashBp !== null ? `, ${pct1(cashBp)} on average` : ''}`
                    : 'None'
                }
                value={money(by.cash ?? 0)}
              />
              <Row
                tile={
                  <Tile soft="neutral">
                    <Percent size={17} />
                  </Tile>
                }
                title="Interest and late fees"
                sub={interestCards.join(', ') || 'None'}
                value={money((by.interest ?? 0) + (by.late ?? 0))}
              />
              <Row
                tile={
                  <Tile soft="neutral">
                    <Receipt size={17} />
                  </Tile>
                }
                title="GST on interest and fees"
                sub="18%"
                value={money(by.gst ?? 0)}
              />
              {by.fee ? (
                <Row
                  tile={
                    <Tile soft="neutral">
                      <Receipt size={17} />
                    </Tile>
                  }
                  title="Card fees"
                  sub="Yearly and other fees"
                  value={money(by.fee)}
                />
              ) : null}
            </Panel>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="What if it was one loan?" sub={`The same ${formatMoney(debt)}, simple yearly cost`}>
            {onCardsYear !== null ? (
              <>
                <div className="mb-1.5 flex items-baseline gap-2 text-[14px]">
                  <span className="flex-1">On cards, as now ({pct1(rateBp!)} a year)</span>
                  <span className="tabular font-semibold">{money(onCardsYear)}</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-[10px] bg-orv-sunken">
                  <span
                    className="block h-full rounded-[10px] transition-[width] duration-500"
                    style={{
                      width: `${(onCardsYear / barMax) * 100}%`,
                      background: 'var(--orv-chart-cards)',
                    }}
                  />
                </div>
              </>
            ) : (
              <p className="text-[13px] text-orv-text2">
                A month with interest on cards gives the rate they cost.
              </p>
            )}
            <div className="mt-4 mb-1.5 flex items-center gap-2 text-[14px]">
              <label className="flex flex-1 items-center gap-2">
                A loan at
                <input
                  inputMode="decimal"
                  aria-label="Loan rate, % a year"
                  value={rateText}
                  placeholder="15"
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^\d.]/g, '');
                    setRateText(v);
                    cards.setRate(v);
                  }}
                  className="tabular h-9 w-[58px] rounded-[10px] border border-orv-line-strong bg-orv-field text-center text-[15px] font-semibold outline-none focus:border-orv-accent-fill"
                />
                % a year
              </label>
              <span className="tabular font-semibold">{loanYear !== null ? money(loanYear) : '—'}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-[10px] bg-orv-sunken">
              <span
                className="block h-full rounded-[10px] transition-[width] duration-500"
                style={{ width: `${((loanYear ?? 0) / barMax) * 100}%`, background: 'var(--orv-chart-mine)' }}
              />
            </div>
            {onCardsYear !== null && loanYear !== null ? (
              <p className="mt-4 text-[13px] text-orv-text2">
                <strong className="font-semibold text-orv-text">
                  The loan would cost {formatMoney(Math.abs(onCardsYear - loanYear))}{' '}
                  {onCardsYear >= loanYear ? 'less' : 'more'} a year.
                </strong>{' '}
                Before loan fees. Type the rate a bank offers you.
              </p>
            ) : (
              <p className="mt-4 text-[13px] text-orv-text2">Type the rate a bank offers you.</p>
            )}
          </Panel>

          <Panel title="Is it going down?">
            <Row
              tile={
                <Tile soft={s.stableDebtMinor <= janStable ? 'success' : 'warning'}>
                  <TrendingDown size={17} />
                </Tile>
              }
              title="Stable debt"
              sub={janStable ? `${formatMoney(janStable)} in January` : 'Not set in January'}
              value={money(s.stableDebtMinor)}
              note="now"
              noteTone="muted"
            />
            {rateBp !== null ? (
              <Row
                tile={
                  <Tile soft="neutral">
                    <Scale size={17} />
                  </Tile>
                }
                title="Every ₹10,000 less debt"
                sub="saves about"
                value={money(Math.round((10_000_00 * rateBp) / 10_000))}
                note="a year"
                noteTone="muted"
              />
            ) : null}
          </Panel>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ stable debt

type Draft = { key: string; name: string; amount: string; isNew?: boolean };
const partSub = (name: string) => {
  const m = /^with\s+(.+)$/i.exec(name.trim());
  return m ? `Sits with ${m[1]}, not asked back now` : 'Debt kept on cards';
};
const letter = (name: string) => (name.replace(/^with\s+/i, '').trim()[0] ?? '?').toUpperCase();

export function StablePage() {
  const { stable, put, drop, ready } = useMoney();
  const input = useStandingInput();
  const toast = useToast();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const live = useMemo(() => stableOn(stable, today).filter((p) => p.amountMinor > 0), [stable, today]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const rows: Draft[] =
    drafts ?? live.map((p) => ({ key: p.key, name: p.name, amount: String(p.amountMinor / 100) }));
  const edited = rows.map((r) => ({ ...r, minor: toMinor(r.amount) ?? 0 }));
  const total = edited.reduce((a, r) => a + r.minor, 0);
  const preview = useMemo(
    () =>
      standing({
        ...input,
        stable: [
          ...(input.stable ?? []).filter((p) => p.from < today),
          ...edited
            .filter((r) => r.name.trim())
            .map((r) => ({ key: r.key, name: r.name.trim(), amountMinor: r.minor, from: today })),
          ...live
            .filter((p) => !edited.some((r) => r.key === p.key))
            .map((p) => ({ ...p, amountMinor: 0, from: today })),
        ],
      }),
    [input, JSON.stringify(edited), live, today],
  );
  const changedRows = edited.filter((r) => {
    const was = live.find((p) => p.key === r.key);
    return r.name.trim() && (!was || was.amountMinor !== r.minor || was.name !== r.name.trim());
  });
  const gone = live.filter((p) => !edited.some((r) => r.key === p.key));
  const dirty = changedRows.length > 0 || gone.length > 0;
  const set = (key: string, f: Partial<Draft>) =>
    setDrafts(rows.map((r) => (r.key === key ? { ...r, ...f } : r)));

  const save = async () => {
    const made: string[] = [];
    for (const r of changedRows)
      made.push(
        await put(MONEY_STABLE, null, { key: r.key, name: r.name.trim(), amountMinor: r.minor, from: today }),
      );
    for (const p of gone)
      made.push(await put(MONEY_STABLE, null, { key: p.key, name: p.name, amountMinor: 0, from: today }));
    setDrafts(null);
    toast({
      title: `Stable debt is ${formatMoney(total)} from today`,
      body: 'Earlier days keep what they were.',
      tone: 'success',
      action: { label: 'Undo', run: () => void Promise.all(made.map((id) => drop(MONEY_STABLE, id))) },
    });
  };

  // the changes, day by day: the total after, and what moved
  const changes = useMemo(() => {
    const days = [...new Set(stable.map((p) => p.from))].sort();
    const out: { day: string; total: number; words: string }[] = [];
    let before = new Map<string, { name: string; amountMinor: number }>();
    for (const d of days) {
      const after = new Map(stableOn(stable, d).map((p) => [p.key, p]));
      const words: string[] = [];
      for (const [k, p] of after) {
        const was = before.get(k)?.amountMinor ?? 0;
        const diff = p.amountMinor - was;
        if (!diff) continue;
        const who = /^with\s+(.+)$/i.exec(p.name)?.[1];
        if (!was) words.push(`${p.name} added`);
        else if (diff < 0)
          words.push(
            who
              ? `${who} gave back ${formatMoney(-diff)}`
              : `Paid off ${formatMoney(-diff)} of ${p.name.toLowerCase() === 'my own' ? 'my own' : p.name}`,
          );
        else words.push(`${formatMoney(diff)} more ${who ? `with ${who}` : `on ${p.name}`}`);
      }
      for (const [k, p] of before) {
        if (after.has(k)) continue;
        const who = /^with\s+(.+)$/i.exec(p.name)?.[1];
        words.push(who ? `${who} gave back ${formatMoney(p.amountMinor)}` : `Paid off ${p.name}`);
      }
      out.push({
        day: d,
        total: [...after.values()].reduce((a, p) => a + p.amountMinor, 0),
        words: words.join(', ') || 'Set',
      });
      before = new Map([...after].map(([k, p]) => [k, { name: p.name, amountMinor: p.amountMinor }]));
    }
    return out.reverse().slice(0, 8);
  }, [stable]);

  return (
    <>
      <SubHeader title="Stable debt" back="/money" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title="What it’s made of"
          total={<span className="text-[22px] tracking-[-0.015em]">{money(total)}</span>}
          sub="Debt you leave on cards on purpose. In hand is counted with this set aside."
        >
          <div className="border-t border-orv-line">
            {rows.map((r) => (
              <div
                key={r.key}
                className="group flex min-w-0 items-center gap-3 border-t border-orv-line py-2.5 first:border-t-0"
              >
                <Tile colour="#5F5E5A">{letter(r.name || '?')}</Tile>
                <span className="min-w-0 flex-1">
                  {r.isNew ? (
                    <input
                      autoFocus
                      aria-label="Part name"
                      value={r.name}
                      placeholder="With Rohan"
                      onChange={(e) => set(r.key, { name: e.target.value })}
                      className="h-8 w-full max-w-[260px] rounded-[8px] border border-orv-line-strong bg-orv-field px-2 text-[14px] font-medium outline-none focus:border-orv-accent-fill"
                    />
                  ) : (
                    <span className="block truncate font-medium">{r.name}</span>
                  )}
                  <span className="block truncate text-[13px] text-orv-text2">{partSub(r.name)}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${r.name || 'part'}`}
                  onClick={() => setDrafts(rows.filter((x) => x.key !== r.key))}
                  className="grid size-7 place-items-center rounded-[8px] text-orv-text3 opacity-0 group-hover:opacity-100 hover:bg-orv-sunken hover:text-orv-text focus-visible:opacity-100"
                >
                  <X size={14} />
                </button>
                <input
                  inputMode="decimal"
                  aria-label={`${r.name || 'New part'}, amount`}
                  value={grouped(r.amount)}
                  onChange={(e) => set(r.key, { amount: e.target.value.replace(/[^\d.]/g, '') })}
                  className="tabular h-10 w-[130px] rounded-[12px] border border-orv-line-strong bg-orv-field px-3 text-right text-[15px] font-semibold outline-none focus:border-orv-accent-fill"
                />
              </div>
            ))}
            {!rows.length && ready ? (
              <p className="py-3 text-[13px] text-orv-text2">
                None. Add a part for debt you leave on cards on purpose.
              </p>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Btn
              onClick={() =>
                setDrafts([...rows, { key: crypto.randomUUID(), name: '', amount: '', isNew: true }])
              }
            >
              <Plus size={16} aria-hidden />
              Add a part
            </Btn>
            <span className="flex-1" />
            {dirty ? (
              <Btn tone="ghost" onClick={() => setDrafts(null)}>
                Cancel
              </Btn>
            ) : null}
            <Btn tone="primary" disabled={!dirty} onClick={() => void save()}>
              Save from today
            </Btn>
          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="In hand becomes">
            <span
              aria-live="polite"
              className={
                'tabular block text-[30px] leading-[1.2] font-semibold tracking-[-0.025em] ' +
                (preview.short ? 'text-orv-danger' : '')
              }
            >
              {money(preview.inHandMinor)}
            </span>
            <p className="mt-2 text-[13px] text-orv-text2">
              Lower your stable debt when you decide to pay some off. In hand then shows how far you have to
              go.
            </p>
          </Panel>
          <Panel title="Changes">
            {changes.length ? (
              changes.map((c) => (
                <Row key={c.day} title={dayLong(c.day)} sub={c.words} value={money(c.total)} />
              ))
            ) : (
              <p className="text-[13px] text-orv-text2">None yet.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
