'use client';

import {
  formatMoney,
  IPO_EVENTS,
  type IpoDecision,
  type IpoIssueView,
  type IpoSettings,
  type ManualFigures,
} from '@orvyn/contracts';
import { CalendarCheck, CircleCheck, CircleX, Hand, Plus, Star } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Label, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

export interface FeedInfo {
  name: string;
  ready: boolean;
  credit: string | null;
  subscription: boolean;
}

export const rupees = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `₹${Math.round(n).toLocaleString('en-IN')}`;
export const pct = (p: number | null | undefined, digits = 0) =>
  p === null || p === undefined ? '—' : `${p.toFixed(digits)}%`;
const shortDate = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—';
export const chance = (p: number | null) =>
  p === null ? '—' : p >= 0.995 ? '100%' : p < 0.01 ? '<1%' : `${Math.round(p * 100)}%`;

const EVENT: Record<(typeof IPO_EVENTS)[number], [string, string]> = {
  announced: ['A new IPO is announced', 'With its size, price, a lot and the GMP.'],
  opens: ['It opens today', 'The morning bidding starts.'],
  closes: ['Last day to apply', 'In the morning, with retail demand so far.'],
  gmp: ['GMP moves a lot', 'Up or down by more than your threshold below.'],
  subscription: ['Retail demand milestones', 'When retail crosses 1×, 10× and 50×.'],
  allotment: ['Allotment day', 'The day results come out.'],
  listing: ['Listing day', 'With the gain at the open.'],
  decide: [
    'Ask me “Will you apply?” and follow up',
    'I’ll apply makes a task; then “applied?”, “allotted?”, and the listing.',
  ],
};

const today = () => new Date().toLocaleDateString('en-CA');
const daysTo = (d: string) =>
  Math.round((Date.parse(`${d}T00:00:00`) - Date.parse(`${today()}T00:00:00`)) / 86_400_000);
const weekday = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });

/** "Closes today 5 pm", "Opens Mon", "Lists Thu"… and how urgent it is. */
export function moment(i: IpoIssueView): { text: string; tone: 'hot' | 'live' | 'soon' | 'quiet' } {
  if (i.status === 'open' && i.closeDate) {
    const n = daysTo(i.closeDate);
    if (n <= 0) return { text: 'Closes today · 5 pm', tone: 'hot' };
    if (n === 1) return { text: 'Closes tomorrow', tone: 'live' };
    return { text: `Open · closes ${weekday(i.closeDate)}`, tone: 'live' };
  }
  if (i.status === 'upcoming') {
    if (!i.openDate) return { text: 'Dates soon', tone: 'quiet' };
    const n = daysTo(i.openDate);
    if (n <= 0) return { text: 'Opens today', tone: 'hot' };
    if (n === 1) return { text: 'Opens tomorrow', tone: 'soon' };
    return { text: n < 7 ? `Opens ${weekday(i.openDate)}` : `Opens ${shortDate(i.openDate)}`, tone: 'soon' };
  }
  if (i.status === 'closed') {
    if (i.allotmentDate && daysTo(i.allotmentDate) === 0) return { text: 'Allotment today', tone: 'hot' };
    if (i.listingDate)
      return {
        text: daysTo(i.listingDate) === 0 ? 'Lists today' : `Lists ${weekday(i.listingDate)}`,
        tone: 'soon',
      };
    return { text: 'Closed', tone: 'quiet' };
  }
  const g = i.listingGainPct;
  return { text: g === null ? 'Listed' : `Listed ${g >= 0 ? '+' : ''}${g.toFixed(1)}%`, tone: 'quiet' };
}

export function StarButton({ issue, onChange }: { issue: IpoIssueView; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      aria-label={issue.starred ? `Unstar ${issue.name}` : `Star ${issue.name}`}
      aria-pressed={issue.starred}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await api(`/ipo/issues/${issue.id}/star`, { method: 'PUT', body: { on: !issue.starred } });
        onChange(!issue.starred);
      }}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-orv-text2 hover:bg-orv-fill hover:text-orv-warning"
    >
      <Star size={16} className={issue.starred ? 'fill-current text-orv-warning' : ''} />
    </button>
  );
}

const DECISION_LABEL: Record<IpoDecision, string> = {
  applying: 'You’ll apply',
  skipped: 'Skipped',
  applied: 'Applied',
  allotted: 'Allotted 🎉',
  not_allotted: 'Not allotted',
};

async function decide(id: string, decision: IpoDecision | null) {
  return api<{ decision: IpoDecision | null; taskId: string | null }>(`/ipo/issues/${id}/decision`, {
    method: 'PUT',
    body: { decision },
  });
}

/** I'll apply · Skip; after that, what was decided (and the next step). */
export function DecisionBar({ i, onChange, big }: { i: IpoIssueView; onChange(): void; big?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (d: IpoDecision | null, e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    setBusy(true);
    try {
      await decide(i.id, d);
      if (d === 'applying')
        toast({
          title: 'Added to Today',
          body: `Apply for ${i.name} by ${i.closeDate ? shortDate(i.closeDate) : 'the last day'}. You’ll be reminded that morning.`,
          tone: 'success',
        });
      onChange();
    } catch (err) {
      toast({ title: err instanceof ApiError ? err.message : 'That didn’t work', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const live = i.status === 'open' || i.status === 'upcoming';
  if (!i.decision)
    return live ? (
      <div className={cn('flex items-center gap-2', big && 'flex-wrap')}>
        {big ? <span className="mr-1 text-[13.5px] font-medium">Will you apply?</span> : null}
        <Button size="sm" variant="primary" loading={busy} onClick={(e) => void go('applying', e)}>
          <Hand size={14} /> I’ll apply
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={(e) => void go('skipped', e)}>
          Skip
        </Button>
      </div>
    ) : null;
  const next: [IpoDecision, string][] =
    i.decision === 'applying'
      ? [['applied', 'Applied ✓']]
      : i.decision === 'applied' && (i.status === 'closed' || i.status === 'listed')
        ? [
            ['allotted', 'Got it 🎉'],
            ['not_allotted', 'Not this time'],
          ]
        : [];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold',
          i.decision === 'skipped' || i.decision === 'not_allotted'
            ? 'bg-orv-fill text-orv-text2'
            : 'bg-orv-tile text-orv-accent',
        )}
      >
        {i.decision === 'applying' ? (
          <CalendarCheck size={13} />
        ) : i.decision === 'skipped' ? (
          <CircleX size={13} />
        ) : (
          <CircleCheck size={13} />
        )}
        {DECISION_LABEL[i.decision]}
        {i.decision === 'applying' && i.closeDate ? ` · by ${shortDate(i.closeDate)}` : ''}
        {i.hold?.state === 'blocked' ? ` · ${formatMoney(i.hold.amountMinor)} blocked` : ''}
      </span>
      {next.map(([d, label]) => (
        <Button
          key={d}
          size="sm"
          variant={d === 'not_allotted' ? 'ghost' : 'primary'}
          loading={busy}
          onClick={(e) => void go(d, e)}
        >
          {label}
        </Button>
      ))}
      {big ? (
        <button
          type="button"
          className="text-[12px] text-orv-text2 underline"
          onClick={(e) => void go(null, e)}
        >
          Undo
        </button>
      ) : null}
    </div>
  );
}

export type IssueDetail = IpoIssueView & {
  history: { at: string; gmp: number | null; retail: number | null; total: number | null }[];
  roundId: string | null;
};

/** When there is no feed (or to correct it): type GMP, subscription and the listing price. */
export function FiguresSheet({
  open,
  issue,
  onClose,
  onSaved,
}: {
  open: boolean;
  issue: IpoIssueView;
  onClose(): void;
  onSaved(): void;
}) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => {
    setF({
      gmp: issue.gmp?.toString() ?? '',
      retail: issue.subscription?.retail?.toString() ?? '',
      snii: issue.subscription?.snii?.toString() ?? '',
      total: issue.subscription?.total?.toString() ?? '',
      apps: issue.subscription?.applications?.retail?.toString() ?? '',
      listing: issue.listingPrice?.toString() ?? '',
    });
  }, [issue, open]);
  const n = (k: string) => (f[k]?.trim() ? Number(f[k]) : null);
  const save = async () => {
    const body: ManualFigures = {
      ...(f.gmp?.trim() ? { gmp: n('gmp') } : {}),
      subscription: {
        ...(f.retail?.trim() ? { retail: n('retail') } : {}),
        ...(f.snii?.trim() ? { snii: n('snii') } : {}),
        ...(f.total?.trim() ? { total: n('total') } : {}),
        ...(f.apps?.trim() ? { retailApplications: n('apps') } : {}),
      },
      ...(f.listing?.trim() ? { listingPrice: n('listing') } : {}),
    };
    try {
      await api(`/ipo/issues/${issue.id}/figures`, { method: 'PUT', body });
      toast({ title: 'Saved', tone: 'success' });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save', tone: 'danger' });
    }
  };
  const field = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      {(id) => (
        <Input
          id={id}
          inputMode="decimal"
          value={f[k] ?? ''}
          onChange={(e) => setF({ ...f, [k]: e.target.value })}
        />
      )}
    </Field>
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Type figures"
      subtitle="They stay until you clear them, even when the feed refreshes."
      footer={
        <>
          {issue.manual.length ? (
            <Button
              variant="ghost"
              onClick={async () => {
                await api(`/ipo/issues/${issue.id}/figures`, { method: 'DELETE' });
                onSaved();
                onClose();
              }}
            >
              Back to the feed
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        {field('gmp', 'GMP (₹)')}
        {field('listing', 'Listing price (₹)')}
        {field('retail', 'Retail (×)')}
        {field('snii', 'Small HNI (×)')}
        {field('total', 'Total (×)')}
        {field('apps', 'Retail applications', 'Makes the odds exact')}
      </div>
    </Sheet>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[14px]">{title}</p>
        {hint ? <p className="text-[12px] text-orv-text2">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

function Chips<T extends string | number | null>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange(v: T): void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'h-8 rounded-full border px-3 text-[13px] transition-colors',
            value === v
              ? 'border-orv-accent bg-orv-tile font-medium text-orv-accent'
              : 'border-orv-line text-orv-text2 hover:bg-orv-fill',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The desk and its notifications: what shows, which IPOs ping, which moments, and "Will you apply?". */
export function IpoSettingsSheet({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose(): void;
  onSaved?(): void;
}) {
  const toast = useToast();
  const [s, setS] = useState<IpoSettings | null>(null);
  useEffect(() => {
    if (open) void api<IpoSettings>('/ipo/settings').then(setS);
  }, [open]);
  if (!s) return null;
  const toggle = <T,>(xs: T[], x: T, on: boolean) =>
    on ? [...new Set([...xs, x])] : xs.filter((y) => y !== x);
  const types = (t: 'mainboard' | 'sme', on: boolean) => {
    const next = toggle(s.types, t, on);
    return next.length ? next : s.types;
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="IPO desk & notifications"
      subtitle="What you see, what pings you, and when. Starred IPOs always get through."
      footer={
        <Button
          variant="primary"
          onClick={async () => {
            await api('/ipo/settings', { method: 'PUT', body: s });
            toast({ title: 'Saved', tone: 'success' });
            onSaved?.();
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <section>
          <Label className="mb-2 block">On the desk</Label>
          <div className="glass-pane divide-y divide-orv-line rounded-orv-md">
            <Row title="Show SME IPOs too" hint="Off: the desk shows mainboard IPOs only.">
              <Switch label="Show SME" checked={s.showSme} onChange={(v) => setS({ ...s, showSme: v })} />
            </Row>
          </div>
        </section>

        <section>
          <Label className="mb-2 block">Will you apply?</Label>
          <div className="glass-pane divide-y divide-orv-line rounded-orv-md">
            <Row title={EVENT.decide[0]} hint={EVENT.decide[1]}>
              <Switch
                label="Ask and follow up"
                checked={s.events.includes('decide')}
                onChange={(v) => setS({ ...s, events: toggle(s.events, 'decide', v) })}
              />
            </Row>
            <div className="px-3 py-2.5">
              <p className="mb-2 text-[14px]">Apply by, on the last day</p>
              <Chips
                label="Apply by"
                value={s.applyBy}
                options={[
                  ['11:00', '11 am'],
                  ['13:00', '1 pm'],
                  ['14:00', '2 pm'],
                  ['15:30', '3:30 pm'],
                ]}
                onChange={(v) => setS({ ...s, applyBy: v })}
              />
              <p className="mt-1.5 text-[12px] text-orv-text2">
                Bids close at 5 pm, and UPI mandates can be slow late in the day.
              </p>
            </div>
          </div>
        </section>

        <section>
          <Label className="mb-2 block">Which IPOs ping you</Label>
          <div className="glass-pane divide-y divide-orv-line rounded-orv-md">
            <div className="px-3 py-2.5">
              <p className="mb-2 text-[14px]">Issue size</p>
              <Chips
                label="Minimum issue size"
                value={s.minIssueSizeCr}
                options={[
                  [0, 'Any'],
                  [500, '₹500 cr+'],
                  [1000, '₹1,000 cr+'],
                  [2500, '₹2,500 cr+'],
                  [5000, '₹5,000 cr+'],
                ]}
                onChange={(v) => setS({ ...s, minIssueSizeCr: v })}
              />
            </div>
            <div className="px-3 py-2.5">
              <p className="mb-2 text-[14px]">GMP of at least</p>
              <Chips
                label="Minimum GMP"
                value={s.minGmpPct}
                options={[
                  [null, 'Any'],
                  [5, '5%'],
                  [10, '10%'],
                  [20, '20%'],
                  [30, '30%'],
                ]}
                onChange={(v) => setS({ ...s, minGmpPct: v })}
              />
            </div>
            <Row title="Mainboard">
              <Switch
                label="Mainboard"
                checked={s.types.includes('mainboard')}
                onChange={(v) => setS({ ...s, types: types('mainboard', v) })}
              />
            </Row>
            <Row title="SME">
              <Switch
                label="SME"
                checked={s.types.includes('sme')}
                onChange={(v) => setS({ ...s, types: types('sme', v) })}
              />
            </Row>
            <Row title="Only IPOs I starred">
              <Switch
                label="Only starred"
                checked={s.onlyStarred}
                onChange={(v) => setS({ ...s, onlyStarred: v })}
              />
            </Row>
          </div>
        </section>

        <section>
          <Label className="mb-2 block">Moments</Label>
          <div className="glass-pane divide-y divide-orv-line rounded-orv-md">
            {IPO_EVENTS.filter((e) => e !== 'decide').map((e) => (
              <Row key={e} title={EVENT[e][0]} hint={EVENT[e][1]}>
                <Switch
                  label={EVENT[e][0]}
                  checked={s.events.includes(e)}
                  onChange={(v) => setS({ ...s, events: toggle(s.events, e, v) })}
                />
              </Row>
            ))}
          </div>
        </section>

        <section>
          <Label className="mb-2 block">Keep it calm</Label>
          <div className="glass-pane divide-y divide-orv-line rounded-orv-md">
            <div className="px-3 py-2.5">
              <p className="mb-2 text-[14px]">A GMP move worth a ping</p>
              <Chips
                label="GMP move"
                value={s.gmpMovePct}
                options={[
                  [3, '3 pts'],
                  [5, '5 pts'],
                  [10, '10 pts'],
                  [20, '20 pts'],
                ]}
                onChange={(v) => setS({ ...s, gmpMovePct: v })}
              />
            </div>
            <div className="px-3 py-2.5">
              <p className="mb-2 text-[14px]">At most a day</p>
              <Chips
                label="At most a day"
                value={s.maxPerDay}
                options={[
                  [2, '2'],
                  [4, '4'],
                  [6, '6'],
                  [10, '10'],
                  [20, '20'],
                ]}
                onChange={(v) => setS({ ...s, maxPerDay: v })}
              />
            </div>
          </div>
        </section>
      </div>
    </Sheet>
  );
}

/** Add an IPO by hand (no feed yet, or one the feed doesn't carry). */
export function AddIssueSheet({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose(): void;
  onAdded(): void;
}) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ type: 'mainboard' });
  const ok = ['name', 'openDate', 'closeDate', 'priceMax', 'lotSize', 'issueSizeCr'].every((k) =>
    f[k]?.trim(),
  );
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add an IPO"
      subtitle="From the offer document or the exchange’s page."
      footer={
        <Button
          variant="primary"
          disabled={!ok}
          onClick={async () => {
            try {
              await api('/ipo/issues', {
                method: 'POST',
                body: {
                  name: f.name,
                  type: f.type,
                  openDate: f.openDate,
                  closeDate: f.closeDate,
                  allotmentDate: f.allotmentDate || null,
                  listingDate: f.listingDate || null,
                  priceMin: f.priceMin ? Number(f.priceMin) : null,
                  priceMax: Number(f.priceMax),
                  lotSize: Number(f.lotSize),
                  issueSizeCr: Number(f.issueSizeCr),
                },
              });
              onAdded();
              onClose();
            } catch (e) {
              toast({ title: e instanceof ApiError ? e.message : 'Couldn’t add it', tone: 'danger' });
            }
          }}
        >
          <Plus size={14} /> Add
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <Field label="Company">
            {(id) => <Input id={id} value={f.name ?? ''} onChange={set('name')} />}
          </Field>
        </div>
        <Field label="Opens">
          {(id) => <Input id={id} type="date" value={f.openDate ?? ''} onChange={set('openDate')} />}
        </Field>
        <Field label="Closes">
          {(id) => <Input id={id} type="date" value={f.closeDate ?? ''} onChange={set('closeDate')} />}
        </Field>
        <Field label="Allotment">
          {(id) => (
            <Input id={id} type="date" value={f.allotmentDate ?? ''} onChange={set('allotmentDate')} />
          )}
        </Field>
        <Field label="Listing">
          {(id) => <Input id={id} type="date" value={f.listingDate ?? ''} onChange={set('listingDate')} />}
        </Field>
        <Field label="Price from (₹)">
          {(id) => <Input id={id} inputMode="decimal" value={f.priceMin ?? ''} onChange={set('priceMin')} />}
        </Field>
        <Field label="Price to (₹)">
          {(id) => <Input id={id} inputMode="decimal" value={f.priceMax ?? ''} onChange={set('priceMax')} />}
        </Field>
        <Field label="Lot (shares)">
          {(id) => <Input id={id} inputMode="numeric" value={f.lotSize ?? ''} onChange={set('lotSize')} />}
        </Field>
        <Field label="Issue size (₹ cr)">
          {(id) => (
            <Input id={id} inputMode="decimal" value={f.issueSizeCr ?? ''} onChange={set('issueSizeCr')} />
          )}
        </Field>
        <div className="col-span-2 flex items-center gap-3">
          <span className="flex-1 text-[14px]">SME</span>
          <Switch
            label="SME"
            checked={f.type === 'sme'}
            onChange={(v) => setF({ ...f, type: v ? 'sme' : 'mainboard' })}
          />
        </div>
      </div>
    </Sheet>
  );
}

export { formatMoney };
