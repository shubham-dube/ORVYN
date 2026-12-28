'use client';

import './home.css';
import type { DashIpoRow, HomeView } from '@orvyn/contracts';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useShell } from '@/lib/shell';
import {
  CardDue,
  Closing,
  cols,
  DayLine,
  Desk,
  Focus,
  Money,
  Needs,
  Next,
  People,
  Safe,
  Spent,
  Tasks,
  Top,
  Week,
} from './cards';
import { say, useHome, useNeeds } from './data';
import { Allotment, CloseDay, Tomorrow } from './evening';
import { Glance } from './glance';
import { TodayCard, useTicks } from './tasks';
import { minuteNow } from './words';

const useNow = () => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
};
const useNarrow = () => {
  const [n, setN] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const on = () => setN(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return n;
};

/** Home (spec 0038): one dashboard. What a person hasn't got leaves no hole; the others share its place. */
export function Board() {
  const { home, failed, reload } = useHome();
  if (!home) return <Waiting failed={failed} retry={() => void reload()} />;
  // Today's ticks need its offline store, which only people with Today have
  return home.dash.tasks ? <WithTicks v={home} reload={reload} /> : <Page v={home} reload={reload} />;
}

function WithTicks({ v, reload }: { v: HomeView; reload(): Promise<unknown> }) {
  const ticks = useTicks(v.dash.tasks, reload);
  return <Page v={v} reload={reload} ticks={ticks} />;
}

function Page({
  v,
  reload,
  ticks,
}: {
  v: HomeView;
  reload(): Promise<unknown>;
  ticks?: ReturnType<typeof useTicks>;
}) {
  const d = v.dash;
  const clock = useNow();
  const narrow = useNarrow();
  const router = useRouter();
  const toast = useToast();
  const shell = useShell();
  const needs = useNeeds(reload);
  const now = minuteNow(v, clock);
  const e = d.evening;

  const { setDots } = shell;
  const chats = d.glance.chats?.unread ?? 0;
  const mail = v.badges.mail ?? 0;
  const ipo = d.needs.concat(d.first ?? []).some((n) => n.group === 'ipo');
  useEffect(
    () => setDots([...(mail ? ['/mail'] : []), ...(chats ? ['/chat'] : []), ...(ipo ? ['/ipo'] : [])]),
    [setDots, mail, chats, ipo],
  );

  const onDesk = async (r: DashIpoRow) => {
    if (r.act.kind === 'open') return router.push(r.act.href ?? `/ipo/${r.id}`);
    try {
      await api(`/home/items/${encodeURIComponent(`ipo:${r.id}`)}/act`, {
        method: 'POST',
        body: { kind: r.act.kind },
      });
      toast({
        title:
          r.act.kind === 'skip' ? 'Skipped' : r.act.kind === 'apply' ? 'Added to Today' : 'Marked applied',
        body: r.name,
        tone: 'success',
      });
      await reload();
    } catch (x) {
      toast({ title: say(x), tone: 'danger' });
    }
  };

  const tasks = ticks ? (
    <Tasks key="tasks" done={ticks.done} total={ticks.total} overdue={ticks.overdue} />
  ) : null;
  const next = d.next ? <Next key="next" n={d.next} now={now} /> : null;
  const last = d.ipo ? (
    <Closing key="ipo" i={d.ipo} now={now} />
  ) : d.due ? (
    <CardDue key="due" d={d.due} />
  ) : d.glance.pc ? (
    <Focus key="focus" min={d.glance.pc.focusMin} />
  ) : null;
  const stats: ReactNode[] = (
    e
      ? [
          tasks,
          d.safe ? <Spent key="spent" s={d.safe} /> : null,
          e.focus ? <Focus key="focus" min={e.focus.min} bars={e.focus.bars} /> : last,
          next,
        ]
      : [d.safe ? <Safe key="safe" s={d.safe} month={d.money?.spentMinor ?? 0} /> : null, next, tasks, last]
  ).filter(Boolean);

  const waiting =
    d.needs.filter((n) => !needs.gone.has(n.id)).length + (d.first && !needs.gone.has(d.first.id) ? 1 : 0);
  const money = d.money ? <Money m={d.money} onDate={d.money.curve.length} /> : null;
  const today =
    ticks && !e ? (
      <TodayCard
        t={ticks}
        // as many tasks as the longer column beside it has room for
        most={
          waiting <= 2 ? 4 : Math.min(8, Math.max(4, Math.round((92 + 64 * Math.min(6, waiting) - 250) / 43)))
        }
      />
    ) : null;
  const side = [today, money].filter(Boolean);
  // little is waiting: three equal cards instead of a long empty one
  const few = waiting <= 2 && side.length > 0;
  const each = 12 / (side.length + 1);

  const row = [d.desk && 'desk', d.week && 'week', d.people && 'people'].filter(Boolean).join(' ');
  const share: Record<string, number[]> = {
    'desk week people': [5, 3, 4],
    'desk week': [7, 5, 0],
    'desk people': [7, 0, 5],
    'week people': [0, 6, 6],
    desk: [12, 0, 0],
    week: [0, 12, 0],
    people: [0, 0, 12],
  };
  const [a = 0, b = 0, c = 0] = share[row] ?? [];

  return (
    <div className="hd">
      <Top v={{ ...v, dash: { ...d, nowMin: now } }} />
      {stats.length ? (
        <div className={stats.length % 2 ? 'hd-stats hd-odd' : 'hd-stats'} style={cols(12 / stats.length)}>
          {stats}
        </div>
      ) : null}
      {d.line && !e ? <DayLine l={d.line} now={now} narrow={narrow} /> : null}
      {e ? (
        <>
          <CloseDay e={e} tomorrowMinor={d.safe?.tomorrowMinor ?? null} span={7} reload={reload} />
          <div className="hd-sp flex flex-col gap-4 max-md:gap-3" style={cols(5)}>
            {e.allotment ? <Allotment a={e.allotment} /> : null}
            <Tomorrow t={e.tomorrow} />
          </div>
        </>
      ) : null}
      <Needs d={d} api={needs} span={few ? each : side.length ? 7 : 12} />
      {few ? (
        side.map((x, i) => (
          <div key={i} className="hd-sp flex flex-col [&>*]:flex-1" style={cols(each)}>
            {x}
          </div>
        ))
      ) : side.length ? (
        <div className="hd-sp flex flex-col gap-4 max-md:gap-3" style={cols(5)}>
          {side.map((x, i) => (
            <div key={i} className={i || side.length === 1 ? 'flex flex-1 flex-col [&>*]:flex-1' : ''}>
              {x}
            </div>
          ))}
        </div>
      ) : null}
      {d.desk ? <Desk d={d.desk} span={a} onAct={(r) => void onDesk(r)} /> : null}
      {d.week ? <Week w={d.week} today={v.today} span={b} /> : null}
      {d.people ? <People p={d.people} span={c} /> : null}
      <Glance g={d.glance} vault={shell.has('/vault')} />
    </div>
  );
}

function Waiting({ failed, retry }: { failed: boolean; retry(): void }) {
  if (failed)
    return (
      <div className="hd-c mx-auto mt-16 flex max-w-sm flex-col items-center gap-3 p-8 text-center">
        <span className="font-medium">ORVYN can’t be reached</span>
        <span className="hd-k">Your tasks, money and notes on this device still open.</span>
        <button type="button" className="hd-pill p" onClick={retry}>
          Try again
        </button>
      </div>
    );
  return (
    <div className="hd" role="status" aria-label="Loading your day">
      <div className="skeleton h-11 !w-56 rounded-orv-md" />
      {[3, 3, 3, 3, 12, 7, 5].map((s, i) => (
        <div
          key={i}
          className={`skeleton hd-sp rounded-[20px] ${i < 4 ? 'hd-s3 h-[142px]' : i === 4 ? 'h-[138px]' : 'h-[420px]'}`}
          style={cols(s)}
        />
      ))}
    </div>
  );
}
