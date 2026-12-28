'use client';

import {
  APPLY_PLATFORMS,
  type ApplyLegal,
  type ApplyNumbers,
  type ApplyPlatform,
  type ApplySettings,
  type ApplySettingsPatch,
} from '@orvyn/contracts';
import { Check, Lock } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { Badge, Empty, SkeletonRows, Switch } from '@/components/ui/bits';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Choice, Line, Panel, useAct, useLive } from './kit';

const MODE = [
  ['review', 'Review', 'You press Submit on every application.'],
  ['auto', 'Auto if sure', 'Sends when every rule passes. The rest wait for you.'],
  ['paused', 'Paused', 'Nothing opens, fills or is sent.'],
] as const;
const ALWAYS = [
  'Every required field filled and checked on the page',
  'Every answer has a source',
  'No made-up facts',
  '“I used no AI” is never ticked for you',
  'Never the same job twice',
  'Never presses Submit twice',
];
const LEGAL: [ApplyLegal, string, string][] = [
  ['privacy', 'Privacy notice', 'And “everything here is true”'],
  ['terms', 'Terms of the site', ''],
  ['marketing', 'News and other jobs by mail', ''],
  ['background', 'Background check', ''],
  ['covenant', 'Non-compete, confidentiality', ''],
  ['arbitration', 'Arbitration', 'Gives up the right to go to court'],
];
const nums = (xs: number[], word = '') => xs.map((n) => ({ value: n, label: `${n}${word}` }));
const HOURS = [
  { value: 'any', label: 'Any time' },
  { value: '9-18', label: '9 am to 6 pm' },
  { value: '8-22', label: '8 am to 10 pm' },
  { value: '20-8', label: 'Evenings and nights' },
];

/** Every rule of Apply, in force from the next page (spec 0036 “Settings”). */
export function ApplySettingsTab({ onSaved }: { onSaved(): Promise<void> }) {
  const { data: s, setData, error, load } = useLive<ApplySettings>('/apply/settings');
  const { data: n } = useLive<ApplyNumbers>('/apply/numbers?days=90');
  const { act } = useAct();
  // presses go up one after the other, each built on what the last one left
  const mine = useRef<ApplySettings | null>(null);
  const line = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  if (!s)
    return error ? <Empty title="Settings can’t be read just now">{error}</Empty> : <SkeletonRows rows={5} />;
  const save = (change: ApplySettingsPatch | ((now: ApplySettings) => ApplySettingsPatch)) => {
    const now = (waiting.current && mine.current) || s;
    const patch = typeof change === 'function' ? change(now) : change;
    // what I pressed shows at once; the server's answer to the last press settles it
    mine.current = { ...now, ...patch, auto: { ...now.auto, ...patch.auto } };
    setData(mine.current);
    waiting.current++;
    line.current = line.current.then(async () => {
      const ok = await act('save', async () => {
        const saved = await api<ApplySettings>('/apply/settings', { method: 'PUT', body: patch });
        if (waiting.current === 1) setData(saved);
        await onSaved();
      });
      waiting.current--;
      if (!ok) await load();
    });
    return line.current;
  };
  const streak = (p: ApplyPlatform) => n?.bySite.find((x) => x.platform === p)?.streak ?? 0;
  const row = (title: string, right: ReactNode, sub?: string) => (
    <Line key={title} title={title} sub={sub || undefined} right={right} />
  );
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Who presses Submit?">
        <div role="radiogroup" aria-label="Who presses Submit?" className="grid gap-3 md:grid-cols-3">
          {MODE.map(([k, title, line]) => {
            const on = s.mode === k;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && void save({ mode: k })}
                className={cn(
                  'flex items-start gap-3 rounded-orv-md border p-4 text-left transition-colors',
                  on
                    ? 'border-orv-accent-ink bg-orv-accent-soft'
                    : 'border-orv-line-strong hover:bg-orv-raised',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 size-[18px] shrink-0 rounded-full border-2',
                    on ? 'border-[5px] border-orv-accent-ink' : 'border-orv-line-strong',
                  )}
                />
                <span>
                  <span className="block text-callout font-semibold">{title}</span>
                  <span className="block text-callout text-orv-text2">{line}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Panel>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="Which sites may send by themselves"
            right={s.mode === 'auto' ? undefined : 'Only in Auto if sure'}
          >
            <ul>
              {(Object.keys(APPLY_PLATFORMS) as ApplyPlatform[]).map((p) =>
                row(
                  APPLY_PLATFORMS[p],
                  <Switch
                    label={`${APPLY_PLATFORMS[p]} may send by itself`}
                    checked={s.auto[p] === true}
                    onChange={(on) => void save({ auto: { [p]: on } })}
                  />,
                  p === 'linkedin'
                    ? 'LinkedIn may restrict your account for this'
                    : `${Math.min(streak(p), s.trust)} of ${s.trust} clean in a row`,
                ),
              )}
            </ul>
          </Panel>
          <Panel title="Sending">
            <ul>
              {row(
                'Answers by AI it may send unread',
                <Choice
                  label="Answers by AI it may send unread"
                  value={s.aiUnread}
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'short', label: 'Short ones' },
                    { value: 'any', label: 'Any' },
                  ]}
                  onChange={(aiUnread) => void save({ aiUnread })}
                />,
                'The rest wait for you',
              )}
              {row(
                'Clean applications before a site is worth trusting',
                <Choice
                  label="Clean applications before a site is worth trusting"
                  value={s.trust}
                  options={nums([3, 5, 10, 20])}
                  onChange={(trust) => void save({ trust })}
                />,
              )}
              {row(
                'Wait before sending',
                <Choice
                  label="Wait before sending"
                  value={s.waitSec}
                  options={[
                    { value: 10, label: '10 seconds' },
                    { value: 30, label: '30 seconds' },
                    { value: 60, label: '60 seconds' },
                    { value: 300, label: '5 minutes' },
                    { value: 1800, label: '30 minutes' },
                  ]}
                  onChange={(waitSec) => void save({ waitSec })}
                />,
                'With Stop on the phone, here and in Chrome',
              )}
            </ul>
          </Panel>
          <Panel title="Pace">
            <ul>
              {row(
                'Sent in a day',
                <Choice
                  label="Sent in a day"
                  value={s.perDay}
                  options={nums([5, 10, 25, 50, 100])}
                  onChange={(perDay) => void save({ perDay })}
                />,
              )}
              {row(
                'To one company in a day',
                <Choice
                  label="To one company in a day"
                  value={s.perCompany}
                  options={nums([1, 2, 3, 5, 10])}
                  onChange={(perCompany) => void save({ perCompany })}
                />,
              )}
              {row(
                'LinkedIn links in a day',
                <Choice
                  label="LinkedIn links in a day"
                  value={s.linkedinPerDay}
                  options={nums([0, 5, 10, 20, 50])}
                  onChange={(linkedinPerDay) => void save({ linkedinPerDay })}
                />,
                'One at a time. Stops at any warning',
              )}
              {row(
                'When one needs you',
                <Choice
                  label="When one needs you"
                  value={s.whenStuck}
                  options={[
                    { value: 'next', label: 'Go on with the next' },
                    { value: 'wait', label: 'Wait for me' },
                  ]}
                  onChange={(whenStuck) => void save({ whenStuck })}
                />,
              )}
              {row(
                'Working hours',
                <Choice
                  label="Working hours"
                  value={s.hours ? `${s.hours.from}-${s.hours.to}` : 'any'}
                  options={HOURS}
                  onChange={(h) => {
                    const [from, to] = h.split('-').map(Number);
                    void save({ hours: h === 'any' ? null : { from: from!, to: to! } });
                  }}
                />,
              )}
            </ul>
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="Always on"
            right={
              <Badge>
                <Lock size={11} className="mr-1" aria-hidden />
                Can’t be turned off
              </Badge>
            }
          >
            <ul className="flex flex-col gap-3">
              {ALWAYS.map((t) => (
                <li key={t} className="flex items-start gap-2.5 text-callout">
                  <Check size={16} className="mt-0.5 shrink-0 text-orv-success" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Answers">
            <ul>
              {row(
                'AI writes long answers',
                <Choice
                  label="AI writes long answers"
                  value={s.aiWrites}
                  options={[
                    { value: 'always', label: 'Always' },
                    { value: 'asked', label: 'When I ask' },
                    { value: 'never', label: 'Never' },
                  ]}
                  onChange={(aiWrites) => void save({ aiWrites })}
                />,
                'From the job and your profile',
              )}
              {row(
                'Obvious questions',
                <Choice
                  label="Obvious questions"
                  value={s.obvious}
                  options={[
                    { value: 'answer', label: 'Answer them' },
                    { value: 'ask', label: 'Ask me' },
                  ]}
                  onChange={(obvious) => void save({ obvious })}
                />,
                'Over 18, willing to relocate, no relatives there. Marked “Assumed”',
              )}
              {row(
                'How long they are',
                <Choice
                  label="How long they are"
                  value={s.length}
                  options={[
                    { value: 'short', label: 'Short' },
                    { value: 'normal', label: 'Normal' },
                    { value: 'long', label: 'Long' },
                  ]}
                  onChange={(length) => void save({ length })}
                />,
              )}
            </ul>
          </Panel>
          <Panel title="Agreements">
            <ul>
              {LEGAL.map(([k, title, sub]) =>
                row(
                  title,
                  <Choice
                    label={title}
                    value={s.legal[k]}
                    options={[
                      { value: 'agree', label: 'Agree' },
                      { value: 'ask', label: 'Ask me' },
                    ]}
                    onChange={(x) => void save((now) => ({ legal: { ...now.legal, [k]: x } }))}
                  />,
                  sub,
                ),
              )}
            </ul>
          </Panel>
          <Panel title="Accounts and mail">
            <ul>
              {row(
                'New accounts',
                <Choice
                  label="New accounts"
                  value={s.accounts}
                  options={[
                    { value: 'make', label: 'Make them' },
                    { value: 'ask', label: 'Ask me' },
                  ]}
                  onChange={(accounts) => void save({ accounts })}
                />,
                'Saved in your Vault first',
              )}
              {row(
                'Read my mail for answers from employers',
                <Switch
                  label="Read my mail for answers from employers"
                  checked={s.mail}
                  onChange={(mail) => void save({ mail })}
                />,
                'Only reads. Never replies or accepts',
              )}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
