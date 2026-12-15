'use client';

import type { IpoIssueView } from '@orvyn/contracts';
import { ExternalLink, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, Suspense, useCallback, useEffect, useState } from 'react';
import { FloodFact, FloodPage } from '@/components/flood';
import { useFab } from '@/lib/fab';
import { AddIssueSheet, type FeedInfo, IpoSettingsSheet, IssueCard, NotifyButton } from '@/components/ipo';
import { PoolOverview } from '@/components/pool';
import { Glass, Segmented, SkeletonCards } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

type When = 'current' | 'closed' | 'listed';

type Show = 'mainboard' | 'sme' | 'all';

function Desk({ switcher }: { switcher: ReactNode }) {
  const [when, setWhen] = useState<When>('current');
  // null until the server says what this person chose last (mainboard first — spec 0016 A1)
  const [show, setShow] = useState<Show | null>(null);
  const [data, setData] = useState<{ issues: IpoIssueView[]; feed: FeedInfo; show: Show } | null>(null);
  const [settings, setSettings] = useState(false);
  const [adding, setAdding] = useState(false);
  const load = useCallback(
    () =>
      api<{ issues: IpoIssueView[]; feed: FeedInfo; show: Show }>(
        `/ipo/issues?when=${when}${show ? `&type=${show}` : ''}`,
      ).then((r) => {
        setData(r);
        setShow((s) => s ?? r.show);
      }),
    [when, show],
  );
  useEffect(() => void load().catch(() => undefined), [load]);
  const pick = async (v: Show) => {
    setShow(v);
    // remembered on every device: SME on or off
    const s = await api<Record<string, unknown>>('/ipo/settings');
    if (Boolean(s.showSme) !== (v !== 'mainboard'))
      await api('/ipo/settings', { method: 'PUT', body: { ...s, showSme: v !== 'mainboard' } });
  };
  const closingToday =
    data?.issues.filter(
      (i) => i.status === 'open' && i.closeDate === new Date().toLocaleDateString('en-CA'),
    ) ?? [];
  const issues = data?.issues ?? [];
  const open = issues.filter((i) => i.status === 'open');
  const upcoming = issues.filter((i) => i.status === 'upcoming');
  const nextClose = [...open]
    .filter((i) => i.closeDate)
    .sort((x, y) => x.closeDate!.localeCompare(y.closeDate!))[0];
  const bestGmp = [...issues].filter((i) => i.gmpPct !== null).sort((x, y) => y.gmpPct! - x.gmpPct!)[0];
  const mine = issues.filter((i) => i.decision === 'applying' || i.decision === 'applied');
  const day = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(Math.abs(n) < 10 ? 1 : 0)}%`;
  useFab(data && !data.feed.ready ? { label: 'Add IPO', icon: Plus, run: () => setAdding(true) } : null);

  return (
    <FloodPage
      kicker="India · mainboard and SME"
      title="IPO desk"
      hero={data === null ? '–' : when === 'current' ? open.length : issues.length}
      heroLabel={
        data === null
          ? 'reading the market…'
          : when === 'current'
            ? `open now${upcoming.length ? ` · ${upcoming.length} coming` : ''}`
            : when === 'closed'
              ? 'awaiting listing'
              : 'listed recently'
      }
      facts={
        data ? (
          <>
            {closingToday.length ? (
              <FloodFact
                label="Last day today"
                hint={closingToday.map((i) => i.name).join(', ')}
                value="5 pm"
              />
            ) : nextClose ? (
              <FloodFact label="Closes next" hint={nextClose.name} value={day(nextClose.closeDate!)} />
            ) : null}
            {bestGmp ? <FloodFact label="Best GMP" hint={bestGmp.name} value={pct(bestGmp.gmpPct!)} /> : null}
            <FloodFact
              label="You’re in"
              hint={mine.length ? mine.map((i) => i.name).join(', ') : 'Nothing applied yet'}
              value={mine.length}
            />
          </>
        ) : null
      }
      footer={<p className="text-[12px] opacity-75">GMP is unofficial · not investment advice</p>}
    >
      <div className="flex flex-col gap-4">
        {switcher}
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Which IPOs"
            value={when}
            onChange={(v) => setWhen(v as When)}
            options={[
              { value: 'current', label: 'Open & upcoming' },
              { value: 'closed', label: 'Awaiting listing' },
              { value: 'listed', label: 'Listed' },
            ]}
          />
          <Segmented
            label="Mainboard or SME"
            value={show ?? 'mainboard'}
            onChange={(v) => void pick(v as Show)}
            options={[
              { value: 'mainboard', label: 'Mainboard' },
              { value: 'sme', label: 'SME' },
              { value: 'all', label: 'All' },
            ]}
          />
          <div className="flex-1" />
          <NotifyButton onClick={() => setSettings(true)} />
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add by hand
          </Button>
        </div>
        {data && !data.feed.ready ? (
          <Glass level="pane" className="p-4 text-[13.5px]">
            No market feed is connected yet, so figures are typed in by hand. Set{' '}
            <code>IPO_FEED=ipoguru</code> and <code>IPO_FEED_KEY</code> on the server for the calendar and GMP
            to arrive on their own.
          </Glass>
        ) : null}
        {closingToday.length ? (
          <div className="flex items-center gap-2 rounded-orv-md bg-[var(--orv-ipo-fill)] px-4 py-2.5 text-[13.5px] text-[var(--orv-ipo-on)]">
            <span className="size-2 animate-pulse rounded-[3px] bg-current" />
            <span className="font-semibold">Last day:</span> {closingToday.map((i) => i.name).join(', ')} —
            bids close at 5 pm.
          </div>
        ) : null}
        {data === null ? (
          <SkeletonCards count={4} label="Loading IPOs" />
        ) : !data.issues.length ? (
          <p className="px-1 text-small text-orv-muted">Nothing here right now.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {data.issues.map((i) => (
              <IssueCard key={i.id} i={i} onChange={() => void load()} />
            ))}
          </div>
        )}
        {data?.feed.credit ? (
          <p className="px-1 text-[12px] text-orv-faint">
            Data:{' '}
            <a className="underline" href={data.feed.credit} target="_blank" rel="noreferrer">
              {data.feed.name} <ExternalLink size={10} className="inline" />
            </a>{' '}
            · GMP is unofficial · not investment advice
          </p>
        ) : null}
        <IpoSettingsSheet
          open={settings}
          onClose={() => setSettings(false)}
          onSaved={() => {
            setShow(null);
            void load();
          }}
        />
        <AddIssueSheet open={adding} onClose={() => setAdding(false)} onAdded={() => void load()} />
      </div>
    </FloodPage>
  );
}

function Inner() {
  const q = useSearchParams();
  const router = useRouter();
  const tab = q.get('tab') === 'pool' ? 'pool' : 'desk';
  const switcher = (
    <Segmented
      label="Desk or Pool"
      value={tab}
      onChange={(v) => router.replace(v === 'pool' ? '/ipo?tab=pool' : '/ipo')}
      options={[
        { value: 'desk', label: 'Desk' },
        { value: 'pool', label: 'My Pool' },
      ]}
    />
  );
  return tab === 'pool' ? (
    <FloodPage kicker="Family accounts, one desk" title="My Pool" hero={undefined}>
      <div className="flex flex-col gap-4">
        {switcher}
        <PoolOverview />
      </div>
    </FloodPage>
  ) : (
    <Desk switcher={switcher} />
  );
}

/** The IPO desk and the IPO Pool (spec 0010). */
export default function IpoPage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
