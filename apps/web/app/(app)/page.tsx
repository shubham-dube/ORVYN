'use client';

import { InboxPreview, LiveCard, NeedsYou, NowNext, useHome } from '@/components/home';

import { MODULE_KEYS } from '@orvyn/contracts';
import { groupTasks, localDay, useTodayMaybe } from '@/lib/today';
import {
  Bot,
  BookOpen,
  BriefcaseBusiness,
  CircleDollarSign,
  Inbox,
  KeyRound,
  Mail,
  ListTodo,
  type LucideIcon,
  MessagesSquare,
  Receipt,
  Sunrise,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { formatMoney } from '@orvyn/contracts';
import { FloodFact, FloodPage } from '@/components/flood';
import { useMoneyMaybe } from '@/lib/money';
import { fill, type ModuleKey, onFill } from '@/lib/spaces';
import { MoneyCard, QuickAddCard, TodayCard, WeekCard } from '@/components/dashboard';
import { useSession } from '@/lib/session';

const MODULE_INFO: Record<string, { name: string; line: string; icon: LucideIcon; href: string }> = {
  today: { name: 'Today', line: 'Tasks and calendar on one river of time', icon: ListTodo, href: '/today' },
  drop: {
    name: 'Drop',
    line: 'Photograph, say or forward anything — it files itself',
    icon: Inbox,
    href: '/drop',
  },
  money: {
    name: 'Money',
    line: 'Spending captured from SMS, receipts and statements',
    icon: CircleDollarSign,
    href: '/money',
  },
  library: { name: 'Library', line: 'Documents that organise themselves', icon: BookOpen, href: '/library' },
  vault: { name: 'Vault', line: 'Secrets only your devices can open', icon: KeyRound, href: '/vault' },
  assistant: {
    name: 'Assistant',
    line: 'Ask anything about your life, and act on it',
    icon: Bot,
    href: '/assistant',
  },
  split: { name: 'Split', line: 'Trips and parties: who paid, who owes', icon: Receipt, href: '/split' },
  brief: { name: 'Brief', line: 'Your morning in one look, and quiet nudges', icon: Sunrise, href: '/brief' },
  chat: {
    name: 'Chat',
    line: 'End-to-end encrypted conversations with friends',
    icon: MessagesSquare,
    href: '/chat',
  },
  ipo: {
    name: 'IPO desk',
    line: 'Every Indian IPO, read and reasoned for you',
    icon: TrendingUp,
    href: '/ipo',
  },
  jobs: {
    name: 'Jobs',
    line: 'JobOS reviews and applications from your phone',
    icon: BriefcaseBusiness,
    href: '/jobs',
  },
};
const MAIL_INFO = { name: 'Mail', line: 'The mail that matters, sorted for you', icon: Mail, href: '/mail' };
/** Modules that are built; the rest show as "soon". */
const BUILT = new Set([
  'today',
  'drop',
  'money',
  'library',
  'vault',
  'assistant',
  'brief',
  'ipo',
  'chat',
  'split',
]);

/**
 * Home (spec 0017 A), mission control: the hero, now & next, what needs me across everything, today, money, the mail
 * that matters, the week and what's live — then everything else as a compact grid.
 */
export default function Home() {
  const { me } = useSession();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const { home, reload } = useHome();
  const first = (me?.name || '').split(' ')[0] ?? '';
  const mine = MODULE_KEYS.filter((k) => me?.role === 'owner' || me?.entitlements.includes(k));
  const hasToday = !!useTodayMaybe();

  const today = useTodayMaybe();
  const money = useMoneyMaybe();
  const left = useMemo(() => {
    if (!today?.ready) return null;
    const g = groupTasks(today.tasks, now);
    return g.overdue.length + g.today.length;
  }, [today?.ready, today?.tasks, now]);
  const spentToday = useMemo(() => {
    if (!money?.ready) return null;
    const day = localDay(now);
    return money.transactions
      .filter(
        (t) =>
          t.direction === 'debit' && t.counted && !t.transfer && localDay(new Date(t.occurredAt)) === day,
      )
      .reduce((a, t) => a + t.amountMinor, 0);
  }, [money?.ready, money?.transactions, now]);
  const h = now.getHours();
  const hello =
    h < 5
      ? 'Good night'
      : h < 12
        ? 'Good morning'
        : h < 17
          ? 'Good afternoon'
          : h < 22
            ? 'Good evening'
            : 'Good night';
  const w = home?.brief?.weather;
  const needs = home?.needsYou.length ?? null;
  const ipoNext = home?.ipos
    .filter((i) => i.closeDate)
    .sort((a, b) => a.closeDate!.localeCompare(b.closeDate!))[0];

  return (
    <FloodPage
      phoneTitle
      kicker={[
        now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }),
        w ? `${w.now ?? w.high}° ${w.sky.toLowerCase()}` : null,
      ]
        .filter(Boolean)
        .join(' · ')}
      title={`${hello}${first ? `, ${first}` : ''}`}
      hero={needs ?? '–'}
      heroLabel={
        needs === null
          ? 'looking around…'
          : needs
            ? `${needs === 1 ? 'thing needs' : 'things need'} you`
            : 'nothing needs you — enjoy the quiet'
      }
      facts={
        <>
          {left !== null ? <FloodFact label="Tasks left today" value={left} href="/today" /> : null}
          {spentToday !== null ? (
            <FloodFact label="Spent today" value={formatMoney(spentToday)} href="/money" />
          ) : null}
          {home?.inbox ? (
            <FloodFact label="Mail that matters" value={home.inbox.important} href="/mail" />
          ) : null}
          {home?.ipos.length ? (
            <FloodFact
              label="IPOs open"
              hint={
                ipoNext
                  ? `${ipoNext.name} closes ${new Date(ipoNext.closeDate!).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`
                  : undefined
              }
              value={home.ipos.length}
              href="/ipo"
            />
          ) : null}
        </>
      }
      footer={
        home?.brief?.line ? (
          <Link
            href="/brief"
            className="flex items-start gap-2 text-[13.5px] leading-snug opacity-90 hover:opacity-100"
          >
            <Sparkles size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>{home.brief.line}</span>
          </Link>
        ) : null
      }
    >
      <div className="flex flex-col gap-4">
        {hasToday ? <NowNext now={now} /> : null}
        <NeedsYou home={home} reload={() => void reload()} />
        <QuickAddCard />
        <div className="grid gap-4 xl:grid-cols-2">
          {hasToday ? <TodayCard now={now} /> : null}
          <MoneyCard now={now} />
          <InboxPreview home={home} reload={() => void reload()} />
          <LiveCard home={home} />
          {hasToday ? <WeekCard now={now} /> : null}
        </div>

        <section aria-label="Your ORVYN" className="pt-2">
          <h2 className="mb-2 px-1 text-[14px] font-[650]">Everything else</h2>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {[
              ...mine.filter((k) => MODULE_INFO[k] && BUILT.has(k)),
              ...(mine.includes('today') ? ['mail'] : []),
            ].map((k) => {
              const info = k === 'mail' ? MAIL_INFO : MODULE_INFO[k]!;
              const Icon = info.icon;
              const mod = (k === 'jobs' ? 'core' : k) as ModuleKey;
              return (
                <li key={k}>
                  <Link
                    href={info.href}
                    className="flex items-center gap-3 rounded-orv-lg border border-orv-hairline bg-orv-card p-2.5 transition-colors hover:bg-orv-chip"
                  >
                    <span
                      aria-hidden
                      className="grid size-9 shrink-0 place-items-center rounded-orv-sm"
                      style={{ background: fill(mod), color: onFill(mod) }}
                    >
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold leading-tight">{info.name}</span>
                      <span className="block truncate text-[12px] text-orv-muted">{info.line}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </FloodPage>
  );
}
