'use client';

import {
  APPLY_PLATFORMS,
  type ApplyMailKind,
  type ApplyNeed,
  type ApplyQuestionView,
  type ApplyRow,
  type ApplyView,
} from '@orvyn/contracts';
import {
  CircleHelp,
  Hand,
  KeyRound,
  type LucideIcon,
  PenLine,
  Puzzle,
  Scale,
  Send,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Badge, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Input, TextArea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { realtime } from '@/lib/realtime';

/** Apply (spec 0036): what every one of its screens shares. */

export const TABS = [
  { value: 'home', label: 'Applications' },
  { value: 'answers', label: 'My answers' },
  { value: 'numbers', label: 'Numbers' },
  { value: 'settings', label: 'Settings' },
] as const;
export type ApplyTabKey = (typeof TABS)[number]['value'];

export const MODES = { review: 'Review', auto: 'Auto if sure', paused: 'Paused' } as const;

/** One read of the server, again whenever an application moves. */
export function useLive<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void load();
    let soon: ReturnType<typeof setTimeout> | undefined;
    const off = realtime?.on((m) => {
      if (m.type !== 'apply.changed') return;
      clearTimeout(soon);
      soon = setTimeout(() => void load(), 250);
    });
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 20_000);
    return () => {
      clearInterval(t);
      clearTimeout(soon);
      off?.();
    };
  }, [load]);
  return { data, setData, error, load };
}

/** Runs one press at a time and says when it fails. */
export function useAct() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (what: string, f: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await f();
      return true;
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, act, toast };
}

export const nameOf = (a: Pick<ApplyRow, 'company' | 'url'>) => {
  if (a.company) return a.company;
  try {
    return new URL(a.url).hostname.replace(/^www\./, '');
  } catch {
    return 'A job';
  }
};

const HUES = ['money', 'vault', 'ipo', 'library', 'chat', 'brief', 'split', 'jobs', 'drop', 'today'];
export function Mark({ name, size = 'size-9' }: { name: string; size?: string }) {
  const letters = name
    .split(/[\s.-]+/)
    .filter((w) => /^[\p{L}\d]/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const hue = HUES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
  return (
    <span
      aria-hidden
      data-module={hue}
      className={cn('tile shrink-0 !rounded-orv-sm text-caption font-semibold', size)}
    >
      {letters || '?'}
    </span>
  );
}

export const NEEDS: Record<ApplyNeed, { title: string; line: string; icon: LucideIcon }> = {
  question: { title: 'A question it could not answer', line: 'Fewer as it learns', icon: CircleHelp },
  legal: { title: 'An agreement', line: 'Set standing answers in Settings', icon: Scale },
  promise: { title: 'A promise about AI', line: 'Always yours', icon: PenLine },
  captcha: { title: 'A CAPTCHA', line: 'Always yours', icon: ShieldCheck },
  login: { title: 'A sign-in', line: 'Yours, in its tab', icon: KeyRound },
  vault: { title: 'The Vault was locked', line: 'Unlock it in the extension', icon: KeyRound },
  account: { title: 'A new account', line: 'Allow them in Settings', icon: KeyRound },
  code: { title: 'A code', line: 'From your phone or mail', icon: ShieldCheck },
  warning: { title: 'The site warned you', line: 'It stops there for the day', icon: ShieldCheck },
  stuck: { title: 'A control that would not take an answer', line: 'Fill it in the tab', icon: Puzzle },
  unknown: { title: 'A page it did not understand', line: 'Mostly own sites', icon: Puzzle },
  tab: { title: 'Its tab was closed', line: 'Go on opens it again', icon: Hand },
  unconfirmed: { title: 'The site did not confirm it', line: 'Look before you send again', icon: Send },
};

export function secondsTo(at: string | null, now: number) {
  return at ? Math.max(0, Math.ceil((Date.parse(at) - now) / 1000)) : 0;
}
export function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

export function StateBadge({ a, now }: { a: ApplyRow; now: number }) {
  if (a.state === 'submitted')
    return (
      <Badge tone={a.confirmed ? 'success' : 'warning'}>
        {a.confirmed ? '✓ Sent' : 'Sent, not confirmed'}
      </Badge>
    );
  if (a.state === 'ready') return <Badge tone="success">Ready</Badge>;
  if (a.state === 'needs_me') return <Badge tone="warning">Needs you</Badge>;
  if (a.state === 'sending') {
    const s = secondsTo(a.sendAt, now);
    return <Badge tone="accent">{s ? `Sending in ${s} s` : 'Sending'}</Badge>;
  }
  if (a.state === 'filling') return <Badge tone="accent">Filling</Badge>;
  return <Badge>{a.state === 'skipped' ? 'Skipped' : 'Waiting'}</Badge>;
}

export const MAIL: Record<
  ApplyMailKind,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'accent' }
> = {
  interview: { label: 'Interview', tone: 'success' },
  offer: { label: 'Offer', tone: 'success' },
  test: { label: 'Test', tone: 'warning' },
  question: { label: 'Asks you', tone: 'warning' },
  confirmation: { label: 'Received', tone: 'neutral' },
  rejection: { label: 'No', tone: 'neutral' },
  fake: { label: 'Looks fake', tone: 'danger' },
  other: { label: 'Mail', tone: 'neutral' },
};

export function when(iso: string): string {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return today
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export const whenFull = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

export function Panel({
  title,
  right,
  children,
  className,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn('card flex flex-col gap-3 p-5', className)}>
      {title ? (
        <div className="flex min-h-7 items-center justify-between gap-3">
          <h2 className="text-body font-semibold">{title}</h2>
          {right ? <div className="shrink-0 text-callout text-orv-text2">{right}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Line({
  icon,
  title,
  sub,
  right,
}: {
  icon?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-orv-line py-3 first:border-t-0 first:pt-0 last:pb-0">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-callout font-medium [overflow-wrap:anywhere]">{title}</p>
        {sub ? <p className="text-callout text-orv-text2 [overflow-wrap:anywhere]">{sub}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </li>
  );
}

export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(v: T): void;
  className?: string;
}) {
  const all = options.some((o) => o.value === value)
    ? options
    : [{ value, label: String(value) }, ...options];
  return (
    <select
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const o = all.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}
      className={cn(
        'field-ring h-10 max-w-full rounded-orv-md px-3 text-callout text-orv-text outline-none',
        className,
      )}
    >
      {all.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Brings the application's tab forward. The extension sees this page's address change to #tab=… and shows the tab;
 * nothing else is sent to it.
 */
export function useShowTab() {
  const toast = useToast();
  return (a: Pick<ApplyRow, 'id'>) => {
    const clean = window.location.pathname + window.location.search;
    window.history.replaceState(window.history.state, '', `${clean}#tab=${a.id}`);
    setTimeout(() => {
      window.history.replaceState(window.history.state, '', clean);
      if (document.visibilityState === 'visible' && document.hasFocus())
        toast({ title: 'Its tab is not open in this Chrome', body: 'Go on opens it again there.' });
    }, 1500);
  };
}

/** AI's words for one question: a proposal, used only when I press the button that saves it. */
export const rewrite = (id: string, key: string, how: 'shorter' | 'again' | 'longer' | 'write') =>
  api<{ value: string; refs: string[]; why: string }>(`/apply/applications/${id}/rewrite`, {
    method: 'POST',
    body: { key, how },
  });

/** The questions an application waits for, answered here; each answer is remembered for the next one that asks. */
export function Questions({ v, onDone }: { v: ApplyView; onDone(v: ApplyView): void }) {
  const [a, setA] = useState<Record<string, string>>({});
  const [remember, setRemember] = useState(true);
  const since = useRef(Date.now());
  const { busy, act, toast } = useAct();
  const said = Object.entries(a).filter(([, x]) => x.trim());
  const open = v.open.filter((q) => q.type !== 'file');
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void act('answer', async () => {
          const next = await api<ApplyView>(`/apply/applications/${v.id}/answer`, {
            method: 'POST',
            body: {
              answers: said.map(([key, value]) => ({ key, value })),
              remember,
              took: Math.min(3600, (Date.now() - since.current) / 1000),
            },
          });
          setA({});
          toast({ title: next.open.length ? 'Saved' : 'Saved. It goes on in Chrome.', tone: 'success' });
          onDone(next);
        });
      }}
    >
      {v.open.map((q) => (
        <QuestionField
          key={q.key}
          q={q}
          value={a[q.key] ?? ''}
          onChange={(x) => setA((s) => ({ ...s, [q.key]: x }))}
          onWrite={
            q.canWrite
              ? () =>
                  void act(`write${q.key}`, async () => {
                    const r = await rewrite(v.id, q.key, 'write');
                    if (r.value) setA((x) => ({ ...x, [q.key]: r.value }));
                    else toast({ title: r.why || 'Nothing in your profile answers this' });
                  })
              : undefined
          }
          writing={busy === `write${q.key}`}
        />
      ))}
      {open.length ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-callout text-orv-text2">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember for the next ones
          </label>
          <Button type="submit" variant="primary" loading={busy === 'answer'} disabled={!said.length}>
            Answer and go on
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function QuestionField({
  q,
  value,
  onChange,
  onWrite,
  writing,
}: {
  q: ApplyQuestionView;
  value: string;
  onChange(v: string): void;
  onWrite?: () => void;
  writing: boolean;
}) {
  const picked = value ? value.split(' | ') : [];
  const few = q.options.length > 0 && q.options.length <= 6;
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p className="text-callout font-medium">{q.label}</p>
        <p className="text-callout text-orv-text2">{q.why}</p>
      </div>
      {q.type === 'file' ? (
        <p className="text-callout text-orv-text2">Add this file in its tab in Chrome, then press Go on.</p>
      ) : q.type === 'checkbox' ? (
        <label className="flex items-center gap-2 text-callout">
          <input
            type="checkbox"
            checked={value === 'yes'}
            onChange={(e) => onChange(e.target.checked ? 'yes' : '')}
          />
          I agree
        </label>
      ) : q.type === 'multi' || few ? (
        <div
          role={q.type === 'multi' ? 'group' : 'radiogroup'}
          aria-label={q.label}
          className="flex flex-wrap gap-2"
        >
          {q.options.map((o) => {
            const on = q.type === 'multi' ? picked.includes(o) : value === o;
            return (
              <button
                key={o}
                type="button"
                role={q.type === 'multi' ? 'checkbox' : 'radio'}
                aria-checked={on}
                onClick={() =>
                  onChange(
                    q.type === 'multi'
                      ? (on ? picked.filter((x) => x !== o) : [...picked, o]).join(' | ')
                      : o,
                  )
                }
                className={cn(
                  'min-h-10 rounded-orv-md border px-3.5 py-2 text-left text-callout transition-colors',
                  on
                    ? 'border-orv-accent-ink bg-orv-accent-soft font-semibold text-orv-accent-ink'
                    : 'border-orv-line-strong hover:bg-orv-raised',
                )}
              >
                {o}
              </button>
            );
          })}
        </div>
      ) : q.options.length ? (
        <Choice
          label={q.label}
          value={value}
          options={[{ value: '', label: 'Choose' }, ...q.options.map((o) => ({ value: o, label: o }))]}
          onChange={onChange}
        />
      ) : q.type === 'textarea' ? (
        <TextArea aria-label={q.label} rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input aria-label={q.label} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      {onWrite ? (
        <Button size="sm" className="self-start" loading={writing} onClick={onWrite}>
          Write it for me
        </Button>
      ) : null}
    </div>
  );
}

export const siteOf = (a: ApplyRow) => APPLY_PLATFORMS[a.platform];
export const rowHref = (a: Pick<ApplyRow, 'id'>) => `/apply/${a.id}`;
export function ToRow({ a, children }: { a: ApplyRow; children: ReactNode }) {
  return (
    <Link
      href={rowHref(a)}
      className="inline-flex h-[34px] items-center rounded-orv-sm border border-orv-line-strong bg-orv-surface px-3 text-[13px] font-medium hover:bg-orv-raised"
    >
      {children}
    </Link>
  );
}
