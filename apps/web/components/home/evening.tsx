'use client';

import type { HomeDash } from '@orvyn/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { companyLetters, firstName, personColour } from '@/lib/ipo-look';
import { cols } from './cards';
import { say } from './data';
import { Ic } from './icons';
import { hhmm, inr, short } from './words';

type Evening = NonNullable<HomeDash['evening']>;

/** Close the day (spec 0038 §3): what is left goes to tomorrow or is let go, and tomorrow starts with up to three. */
export function CloseDay({
  e,
  tomorrowMinor,
  span,
  reload,
}: {
  e: Evening;
  tomorrowMinor: number | null;
  span: number;
  reload(): Promise<unknown>;
}) {
  const toast = useToast();
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(false);
  const closed = e.closed && !again;
  const picked = (p: Evening['picks'][number]) => on[p.key] ?? p.on;
  const mine = e.picks.filter(picked);
  const rows = e.left.filter((t) => !gone.includes(t.id));

  const move = async (id: string, to: 'tomorrow' | 'let_go') => {
    setGone((g) => [...g, id]);
    try {
      await api(`/home/left/${id}`, { method: 'POST', body: { to } });
      await reload();
    } catch (x) {
      setGone((g) => g.filter((y) => y !== id));
      toast({ title: say(x), tone: 'danger' });
    }
  };
  const close = async () => {
    setBusy(true);
    try {
      await api('/home/close', { method: 'POST', body: { picks: mine.map((p) => p.key) } });
      await reload();
      setAgain(false);
      setOn({});
    } catch (x) {
      toast({ title: say(x), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="hd-c hd-sp flex flex-col border-orv-line-strong p-3.5"
      style={cols(span)}
      aria-label="Close the day"
    >
      <div className="hd-row0 mb-3">
        <h2 className="hd-h">{closed ? 'Day closed' : 'Close the day'}</h2>
        <span className="flex-1" />
        {e.streak > 1 ? (
          <span className="hd-note hd-tint" data-module="ipo">
            {e.streak}-day streak
          </span>
        ) : null}
      </div>
      {closed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-5 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-orv-success-soft text-orv-success">
            <Ic name="check" size={24} width={2.5} />
          </span>
          <span className="font-medium">
            {mine.length ? `Tomorrow starts with ${mine.length}` : 'Nothing planned for tomorrow'}
          </span>
          <div className="flex flex-wrap justify-center gap-1.5">
            {mine.map((p) => (
              <span key={p.key} className="hd-pick hd-cut inline-flex items-center">
                {p.title}
              </span>
            ))}
          </div>
          <button type="button" className="hd-pill mt-1" onClick={() => setAgain(true)}>
            Change
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            {rows.map((t) => (
              <div key={t.id} className="hd-soft flex items-center gap-2.5 px-3 py-2.5">
                <span aria-hidden className="size-2 flex-none rounded-full bg-orv-warning" />
                <span className="hd-cut flex-1">{t.title}</span>
                <button type="button" className="hd-pill" onClick={() => void move(t.id, 'tomorrow')}>
                  Tomorrow
                </button>
                <button
                  type="button"
                  className="hd-pill !bg-transparent"
                  onClick={() => void move(t.id, 'let_go')}
                >
                  Let go
                </button>
              </div>
            ))}
            {!rows.length || e.filed ? (
              <div className="flex items-center gap-2.5 rounded-[14px] bg-orv-success-soft px-3 py-2.5">
                <span className="text-orv-success">
                  <Ic name="check" width={2.5} />
                </span>
                <span className="flex-1 font-medium text-orv-success">
                  {e.filed
                    ? `${e.filed} ${e.filed === 1 ? 'payment' : 'payments'} filed`
                    : 'Nothing left open'}
                </span>
                {tomorrowMinor !== null ? <span className="hd-k">tomorrow {inr(tomorrowMinor)}</span> : null}
              </div>
            ) : null}
          </div>
          {e.picks.length ? (
            <>
              <div className="hd-k mx-0.5 mb-2 mt-3.5">Tomorrow’s three</div>
              <div className="flex flex-wrap gap-1.5">
                {e.picks.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={picked(p)}
                    className="hd-pick hd-cut"
                    disabled={!picked(p) && mine.length >= 3}
                    onClick={() => setOn((o) => ({ ...o, [p.key]: !picked(p) }))}
                  >
                    {p.title}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <div className="mt-auto pt-3.5">
            <button
              type="button"
              disabled={busy}
              className="hd-pill p !h-[46px] w-full !text-[14px]"
              onClick={() => void close()}
            >
              Close the day
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function Allotment({ a }: { a: NonNullable<Evening['allotment']> }) {
  const n = a.rows.length;
  return (
    <Link
      href={`/ipo/${a.issueId}/allotment`}
      className="hd-c block flex-1 p-3.5"
      aria-label={`${a.name} allotment`}
    >
      <div className="hd-row0 mb-3">
        <h2 className="hd-h">{a.name} allotment</h2>
        <span className="flex-1" />
        {a.checkedAt ? <span className="hd-k">checked {a.checkedAt}</span> : null}
      </div>
      <div
        className="grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${n === 1 || n === 2 || n === 4 ? Math.min(n, 2) : 3}, minmax(0, 1fr))`,
        }}
      >
        {a.rows.slice(0, 6).map((r) => (
          <div key={r.name} className="hd-soft flex flex-col items-center gap-2 px-2 py-3">
            <span
              aria-hidden
              className="hd-face size-[34px] text-[12px]"
              style={{ background: r.me ? 'var(--orv-accent-fill)' : personColour(r.name) }}
            >
              {r.me ? 'ME' : companyLetters(r.name)}
            </span>
            <span className="hd-cut max-w-full text-[13px]">{r.me ? 'You' : firstName(r.name)}</span>
            <span
              className="hd-cut max-w-full rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{
                background: r.tone === 'good' ? 'var(--orv-success-soft)' : 'var(--orv-sunken)',
                color: r.tone === 'good' ? 'var(--orv-success)' : 'var(--orv-text2)',
              }}
            >
              {r.result}
            </span>
          </div>
        ))}
      </div>
    </Link>
  );
}

export function Tomorrow({ t }: { t: Evening['tomorrow'] }) {
  const tiles = 1 + (t.weather ? 1 : 0) + 1;
  return (
    <section className="hd-c flex-1 p-3.5" aria-label="Tomorrow">
      <div className="hd-row0 mb-3">
        <h2 className="hd-h">Tomorrow</h2>
        <span className="flex-1" />
        <span className="hd-k">
          {t.day} · {t.note}
        </span>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tiles}, minmax(0, 1fr))` }}>
        <Tile
          k="First"
          big={t.first ? hhmm(t.first.atMin) : 'Free'}
          small={t.first?.title ?? 'no meetings'}
        />
        {t.weather ? (
          <Tile
            k="Weather"
            big={t.weather.high === null ? t.weather.sky : `${Math.round(t.weather.high)}°`}
            small={t.weather.high === null ? '' : t.weather.sky}
          />
        ) : null}
        {t.due ? (
          <Link href="/money/cards" className="rounded-[14px] bg-orv-warning-soft p-2.5 text-orv-warning">
            <span className="block text-[12px]">Card due</span>
            <span className="mt-0.5 block font-semibold">{short(t.due.amountMinor)}</span>
            <span className="hd-cut block text-[12px]">{t.due.name}</span>
          </Link>
        ) : (
          <Tile k="Tasks" big={String(t.tasks)} small={t.tasks ? 'planned' : 'nothing yet'} />
        )}
      </div>
    </section>
  );
}

const Tile = ({ k, big, small }: { k: string; big: string; small: string }) => (
  <div className="hd-soft p-2.5">
    <span className="hd-k block">{k}</span>
    <span className="mt-0.5 block font-semibold">{big}</span>
    <span className="hd-k hd-cut block">{small}</span>
  </div>
);
