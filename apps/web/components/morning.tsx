'use client';

import {
  BRIEF_SECTIONS,
  type BriefPlace,
  type BriefSettings,
  type HomeSettings,
  NUDGE_KINDS,
} from '@orvyn/contracts';
import { MapPin, Moon, Sparkles, Sunrise } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Label, SkeletonRows, Switch, useToast } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

const SECTION_NAME: Record<(typeof BRIEF_SECTIONS)[number], string> = {
  weather: 'Weather',
  focus: 'Your three for today',
  agenda: 'Your day',
  ipo: 'IPOs',
  money: 'Money',
  markets: 'Markets',
  work: 'From your tools',
  mail: 'Mail',
  drop: 'Drop',
  library: 'Running out',
  yesterday: 'Yesterday',
};
const NUDGE_NAME: Record<(typeof NUDGE_KINDS)[number], { name: string; line: string }> = {
  slipped: { name: 'Things that slipped', line: '3 or more overdue tasks, with “Move to today”' },
  budget: { name: 'Budget drifting', line: 'A budget at 80% early in the month, or used up' },
  payments: { name: 'Payments waiting', line: '5 or more captured payments not looked at' },
  drop: { name: 'Drop piling up', line: '3 or more things waiting for a day' },
};

function PlacePicker({
  value,
  onChange,
}: {
  value: BriefPlace | null;
  onChange(p: BriefPlace | null): void;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<BriefPlace[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(
      () =>
        void api<BriefPlace[]>(`/brief/places?q=${encodeURIComponent(q.trim())}`)
          .then(setFound)
          .catch(() => setFound([])),
      300,
    );
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="flex flex-col gap-2">
      {value ? (
        <div className="flex items-center gap-2 text-[14px]">
          <MapPin size={14} className="text-orv-accent" /> <span className="flex-1">{value.name}</span>
          <button
            type="button"
            className="text-[12px] text-orv-text2 underline"
            onClick={() => onChange(null)}
          >
            Remove
          </button>
        </div>
      ) : null}
      <input
        aria-label="Find a place"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={value ? 'Change the place…' : 'Your city, e.g. Bengaluru'}
        className="h-10 rounded-orv-md field-ring px-3 text-[14px] outline-none"
      />
      {found.length ? (
        <ul className="flex flex-col rounded-orv-md border border-orv-line">
          {found.map((p) => (
            <li key={`${p.lat},${p.lon}`}>
              <button
                type="button"
                onClick={() => {
                  onChange(p);
                  setQ('');
                  setFound([]);
                }}
                className="w-full px-3 py-2 text-left text-[13.5px] hover:bg-orv-fill"
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Morning and evening (spec 0038 §4): the morning notification, the nudges, the place for the weather, and when Home
 * turns to the evening. Each change is saved as it is made.
 */
export function MorningSettings() {
  const toast = useToast();
  const { me } = useSession();
  const mine = me?.role === 'owner' || !!me?.entitlements.includes('brief');
  const [s, put] = useState<BriefSettings | null>(null);
  const [home, putHome] = useState<HomeSettings | null>(null);
  useEffect(() => {
    void api<HomeSettings>('/home/settings').then(putHome, () => undefined);
    if (mine) void api<BriefSettings>('/brief/settings').then(put, () => undefined);
  }, [mine]);
  const line = useRef(Promise.resolve());
  // one after another, so the last change is the one that stays
  const save = (path: string, body: unknown, back: () => void) => {
    line.current = line.current.then(() =>
      api(path, { method: 'PUT', body }).then(
        () => undefined,
        () => {
          back();
          toast({ title: 'Couldn’t save', tone: 'danger' });
        },
      ),
    );
  };
  const setS = (n: BriefSettings) => {
    const was = s;
    put(n);
    save('/brief/settings', n, () => put(was));
  };
  const setHome = (n: HomeSettings) => {
    const was = home;
    putHome(n);
    save('/home/settings', n, () => putHome(was));
  };
  const toggle = <T,>(xs: T[], x: T, on: boolean) =>
    on ? [...new Set([...xs, x])] : xs.filter((y) => y !== x);
  if (!home || (mine && !s)) return <SkeletonRows rows={3} label="Loading" />;
  const row = 'flex items-center gap-3 px-3 py-2.5';
  const field = 'h-9 rounded-orv-md field-ring px-2 text-[14px]';
  return (
    <div className="flex flex-col gap-5">
      <div className="divide-y divide-orv-line rounded-orv-md border border-orv-line">
        {s ? (
          <>
            <div className={row}>
              <Sunrise size={16} className="text-orv-accent" aria-hidden />
              <div className="flex-1">
                <p className="text-[14px] font-semibold">Good morning</p>
                <p className="text-[12px] text-orv-text2">One notification that opens your dashboard.</p>
              </div>
              <input
                type="time"
                aria-label="Morning time"
                value={s.at}
                onChange={(e) => e.target.value && setS({ ...s, at: e.target.value })}
                className={field}
              />
              <Switch label="Good morning" checked={s.enabled} onChange={(v) => setS({ ...s, enabled: v })} />
            </div>
            <div className={row}>
              <Sparkles size={16} className="text-orv-accent" aria-hidden />
              <div className="flex-1">
                <p className="text-[14px] font-semibold">Write it with AI</p>
                <p className="text-[12px] text-orv-text2">
                  A short opening from the day’s facts. They go to the AI provider; it only writes.
                </p>
              </div>
              <Switch label="Write it with AI" checked={s.ai} onChange={(v) => setS({ ...s, ai: v })} />
            </div>
          </>
        ) : null}
        <div className={row}>
          <Moon size={16} className="text-orv-accent" aria-hidden />
          <div className="flex-1">
            <p className="text-[14px] font-semibold">Evening</p>
            <p className="text-[12px] text-orv-text2">When your dashboard turns to closing the day.</p>
          </div>
          <input
            type="time"
            aria-label="Evening time"
            value={home.eveningAt}
            onChange={(e) => e.target.value && setHome({ ...home, eveningAt: e.target.value })}
            className={field}
          />
        </div>
      </div>
      {s ? (
        <>
          <div>
            <Label className="mb-2 block">Weather for</Label>
            <PlacePicker
              value={home.place ?? s.place}
              onChange={(p) => {
                setS({ ...s, place: p });
                if (home.place) setHome({ ...home, place: null });
              }}
            />
          </div>
          <div>
            <Label className="mb-2 block">What the morning says</Label>
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {BRIEF_SECTIONS.map((k) => (
                <div key={k} className="flex items-center gap-3">
                  <span className="flex-1 text-[14px]">{SECTION_NAME[k]}</span>
                  <Switch
                    label={SECTION_NAME[k]}
                    checked={s.sections.includes(k)}
                    onChange={(v) => setS({ ...s, sections: toggle(s.sections, k, v) })}
                  />
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-3">
              <Label className="flex-1">Nudges during the day</Label>
              <Switch
                label="Nudges"
                checked={s.nudges.enabled}
                onChange={(v) => setS({ ...s, nudges: { ...s.nudges, enabled: v } })}
              />
            </div>
            <div className="flex flex-col gap-2">
              {NUDGE_KINDS.map((k) => (
                <div key={k} className="flex items-center gap-3">
                  <div className="flex-1">
                    <p className="text-[14px]">{NUDGE_NAME[k].name}</p>
                    <p className="text-[12px] text-orv-text2">{NUDGE_NAME[k].line}</p>
                  </div>
                  <Switch
                    label={NUDGE_NAME[k].name}
                    disabled={!s.nudges.enabled}
                    checked={s.nudges.kinds.includes(k)}
                    onChange={(v) =>
                      setS({ ...s, nudges: { ...s.nudges, kinds: toggle(s.nudges.kinds, k, v) } })
                    }
                  />
                </div>
              ))}
              <div className="flex items-center gap-3">
                <span className="flex-1 text-[14px]">At most a day</span>
                <select
                  aria-label="Nudges a day"
                  value={s.nudges.max}
                  disabled={!s.nudges.enabled}
                  onChange={(e) => setS({ ...s, nudges: { ...s.nudges, max: Number(e.target.value) } })}
                  className="h-9 rounded-orv-md field-ring px-2 text-[14px]"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[12px] text-orv-text3">
                Only between your morning time and 8 pm, never in quiet hours.
              </p>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
