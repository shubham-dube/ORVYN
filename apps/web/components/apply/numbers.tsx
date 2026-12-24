'use client';

import type { ApplyHome, ApplyNumbers } from '@orvyn/contracts';
import { TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { Badge, Empty, Segmented, SkeletonRows } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { CheckMail, Stat } from './home';
import { Line, MAIL, Mark, NEEDS, Panel, useAct, useLive, when } from './kit';

const DAYS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
] as const;
const money = (n: number) => `$${n.toFixed(2)}`;
export const span = (s: number) =>
  s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;

/** What the last weeks show (spec 0036 “Measuring”), and the one change they suggest. Only I make it. */
export function ApplyNumbersTab() {
  const [days, setDays] = useState<(typeof DAYS)[number]['value']>('30');
  const { data: n, load, error } = useLive<ApplyNumbers>(`/apply/numbers?days=${days}`);
  const home = useLive<ApplyHome>('/apply');
  const { busy, act, toast } = useAct();
  const [later, setLater] = useState<string[]>([]);
  if (!n)
    return error ? (
      <Empty title="The numbers can’t be read just now">{error}</Empty>
    ) : (
      <SkeletonRows rows={5} />
    );
  const stops = n.stops.reduce((t, s) => t + s.n, 0);
  const mails = home.data?.mails.filter((m) => m.kind !== 'other') ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <dl className="flex flex-wrap gap-x-10 gap-y-4">
            <Stat label="Links" value={String(n.links)} sub={`last ${n.days} days`} />
            <Stat label="Sent" value={String(n.sent)} sub={`${n.byRules} by your rules`} />
            <Stat label="Replies" value={String(n.replies)} sub={`${n.interviews} interviews or tests`} />
            <Stat label="Your time" value={span(n.mySeconds)} sub="per application sent" />
            <Stat
              label="AI cost"
              value={money(n.aiUsd)}
              sub={n.links ? `${((n.aiUsd * 100) / n.links).toFixed(1)} cents each` : 'nothing yet'}
            />
          </dl>
          <Segmented<(typeof DAYS)[number]['value']>
            label="Days"
            value={days}
            options={[...DAYS]}
            onChange={setDays}
          />
        </div>
      </Panel>
      {n.suggest
        .filter((s) => !later.includes(s.platform))
        .map((s) => (
          <section
            key={s.platform}
            aria-label={`Suggestion for ${s.name}`}
            className="card flex flex-wrap items-center gap-3 !border-orv-accent p-5"
          >
            <span className="tile size-10">
              <TrendingUp size={18} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-body font-semibold">
                {s.name}: {s.streak} in a row without a change
              </p>
              <p className="text-callout text-orv-text2">
                Send these by itself when every rule passes? It works only in “Auto if sure”, and you can turn
                it off at any time.
              </p>
            </div>
            <Button onClick={() => setLater((x) => [...x, s.platform])}>Not yet</Button>
            <Button
              variant="primary"
              loading={busy === s.platform}
              onClick={() =>
                void act(s.platform, async () => {
                  const now = await api<{ auto: Record<string, boolean> }>('/apply/settings');
                  await api('/apply/settings', {
                    method: 'PUT',
                    body: { auto: { ...now.auto, [s.platform]: true } },
                  });
                  toast({ title: `${s.name} may send by itself`, tone: 'success' });
                  await load();
                })
              }
            >
              Yes, send {s.name}
            </Button>
          </section>
        ))}
      <Panel title="By site">
        {n.bySite.length ? (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-right text-callout">
              <thead className="text-orv-text2">
                <tr>
                  {[
                    'Site',
                    'Links',
                    'Ready without you',
                    'Questions',
                    'Answers you changed',
                    'Replies',
                    'AI cost',
                  ].map((h, i) => (
                    <th key={h} className={`px-2 pb-2 font-medium ${i ? '' : 'text-left'}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular">
                {n.bySite.map((s) => (
                  <tr key={s.platform} className="border-t border-orv-line">
                    <td className="px-2 py-2.5 text-left font-medium">{s.name}</td>
                    <td className="px-2">{s.links}</td>
                    <td className="px-2">
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-orv-fill">
                          <span
                            className="block h-full rounded-full bg-orv-accent-fill"
                            style={{ width: `${Math.min(100, s.alone)}%` }}
                          />
                        </span>
                        {s.alone}%
                      </span>
                    </td>
                    <td className="px-2">{(s.questions / Math.max(1, s.links)).toFixed(1)} each</td>
                    <td className="px-2">{s.changed}</td>
                    <td className="px-2">{s.replies}</td>
                    <td className="px-2">{money(s.aiUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-callout text-orv-text2">Numbers come with your first links.</p>
        )}
      </Panel>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Why it stopped" right={stops ? (stops === 1 ? 'once' : `${stops} times`) : undefined}>
          {n.stops.length ? (
            <ul>
              {n.stops.map((s) => {
                const x = NEEDS[s.need];
                return (
                  <Line
                    key={s.need}
                    icon={
                      <span className="grid size-9 shrink-0 place-items-center rounded-orv-sm bg-orv-warning-soft text-orv-warning">
                        <x.icon size={17} aria-hidden />
                      </span>
                    }
                    title={x.title}
                    sub={x.line}
                    right={<span className="tabular text-callout font-semibold">{s.n}</span>}
                  />
                );
              })}
            </ul>
          ) : (
            <p className="text-callout text-orv-text2">It has not stopped for you yet.</p>
          )}
        </Panel>
        <Panel title="What came back" right={<CheckMail reload={home.load} />}>
          {mails.length ? (
            <ul>
              {mails.slice(0, 15).map((m) => (
                <Line
                  key={m.id}
                  icon={<Mark name={m.company || m.from} />}
                  title={m.company || m.from}
                  sub={`${m.line || m.subject} · ${when(m.at)}`}
                  right={<Badge tone={MAIL[m.kind].tone}>{MAIL[m.kind].label}</Badge>}
                />
              ))}
            </ul>
          ) : (
            <p className="text-callout text-orv-text2">
              Interviews, tests and answers show here when they come to a mailbox you connected. It only
              reads; it never replies or accepts anything.
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
