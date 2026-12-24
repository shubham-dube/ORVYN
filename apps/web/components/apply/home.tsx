'use client';

import type { ApplyBatchReply, ApplyHome, ApplyMailView, ApplyRow } from '@orvyn/contracts';
import { CalendarPlus, Check, ExternalLink, Hand, Play, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Empty } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { TextArea } from '@/components/ui/field';
import { api } from '@/lib/api';
import {
  Line,
  MAIL,
  Mark,
  nameOf,
  NEEDS,
  Panel,
  rowHref,
  secondsTo,
  siteOf,
  StateBadge,
  ToRow,
  useAct,
  useNow,
  useShowTab,
  when,
  whenFull,
} from './kit';

const IN_TAB = new Set([
  'captcha',
  'login',
  'code',
  'promise',
  'warning',
  'stuck',
  'unknown',
  'account',
  'vault',
]);
const ago = (iso: string) => (Date.now() - Date.parse(iso)) / 60_000;

export function ApplyApplications({ h, reload }: { h: ApplyHome; reload(): Promise<void> }) {
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const { busy, act, toast } = useAct();
  const show = useShowTab();
  const sending = h.items.filter((a) => a.state === 'sending');
  const now = useNow(sending.length > 0);
  const needs = h.items.filter((a) => a.state === 'needs_me');
  const ready = h.items.filter((a) => a.state === 'ready');
  const working = h.items.filter((a) => a.state === 'filling');
  const queued = h.items.filter((a) => a.state === 'queued');
  const news = h.mails.filter((m) => !m.seen && !['confirmation', 'other'].includes(m.kind));
  const post = (a: ApplyRow, what: string) =>
    act(`${what}${a.id}`, async () => {
      await api(`/apply/applications/${a.id}/${what}`, { method: 'POST' });
      await reload();
    });
  const start = () =>
    act('start', async () => {
      const r = await api<ApplyBatchReply>('/apply/batches', { method: 'POST', body: { text } });
      if (r.none) return void toast({ title: 'There is no job link in this text', tone: 'danger' });
      setText('');
      toast({
        title: `${r.added} added${r.already ? `, ${r.already} already here` : ''}`,
        tone: 'success',
      });
      await reload();
    });
  const chrome =
    h.chromeAt === null
      ? { tone: 'warning' as const, word: 'Chrome is not connected' }
      : ago(h.chromeAt) > 3
        ? { tone: 'warning' as const, word: `Chrome last seen ${when(h.chromeAt)}` }
        : { tone: 'success' as const, word: 'Chrome is connected' };
  const rows = all ? h.items : h.items.slice(0, 25);
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:items-start">
      <div className="contents min-w-0 flex-col gap-4 lg:flex">
        {h.setup.length ? (
          <Panel title="Before it can start" className="!border-orv-accent">
            <p className="text-callout text-orv-text2">It still needs: {h.setup.join(', ')}.</p>
            <Link
              href="/apply?tab=answers"
              className="text-callout font-semibold text-orv-accent-ink hover:underline"
            >
              Open My answers
            </Link>
          </Panel>
        ) : null}
        <Panel title="Paste job links">
          <TextArea
            rows={3}
            aria-label="Job links"
            placeholder="Links, or any text with links in it"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) void start();
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={chrome.tone}>{chrome.word}</Badge>
            <p className="min-w-40 flex-1 text-callout text-orv-text2">
              Start lets it sign in, and make accounts, for these links.
            </p>
            <Button
              variant="primary"
              loading={busy === 'start'}
              disabled={!text.trim()}
              onClick={() => void start()}
            >
              <Play size={15} aria-hidden />
              Start
            </Button>
          </div>
          {h.waiting ? <p className="text-callout text-orv-text2">{h.waiting}.</p> : null}
        </Panel>

        {sending.map((a) => (
          <section
            key={a.id}
            aria-label={`Sending to ${nameOf(a)}`}
            className="card flex flex-wrap items-center gap-3 !border-orv-accent p-4"
          >
            <Mark name={nameOf(a)} size="size-10" />
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold">
                {secondsTo(a.sendAt, now)
                  ? `Sending to ${nameOf(a)} in ${secondsTo(a.sendAt, now)} s`
                  : `Sending to ${nameOf(a)}`}
              </p>
              <p className="text-callout text-orv-text2">
                {a.role}
                {a.sentBy === 'rules' ? ' · every rule passed' : ''}
              </p>
            </div>
            <ToRow a={a}>Read it</ToRow>
            <Button
              size="sm"
              variant="danger"
              loading={busy === `stop${a.id}`}
              onClick={() => void post(a, 'stop')}
            >
              <Hand size={15} aria-hidden />
              Stop
            </Button>
          </section>
        ))}

        <Panel
          title="All applications"
          className="order-last lg:order-none"
          right={h.items.length ? `${h.items.length} so far` : undefined}
        >
          {h.items.length ? (
            <>
              <div className="-mx-2 overflow-x-auto">
                <table className="w-full border-collapse text-left text-callout">
                  <thead>
                    <tr className="text-orv-text2">
                      <th className="px-2 pb-2 font-medium">Job</th>
                      <th className="hidden px-2 pb-2 font-medium sm:table-cell">Site</th>
                      <th className="px-2 pb-2 font-medium">Status</th>
                      <th className="hidden px-2 pb-2 font-medium md:table-cell">Written by AI</th>
                      <th className="hidden px-2 pb-2 font-medium sm:table-cell">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => (
                      <tr key={a.id} className="border-t border-orv-line hover:bg-orv-raised">
                        <td className="px-2 py-2.5">
                          <Link href={rowHref(a)} className="flex items-center gap-3">
                            <Mark name={nameOf(a)} />
                            <span className="min-w-0">
                              <span className="block font-medium [overflow-wrap:anywhere]">{nameOf(a)}</span>
                              <span className="block text-orv-text2">{a.role}</span>
                            </span>
                          </Link>
                        </td>
                        <td className="hidden px-2 sm:table-cell">{siteOf(a)}</td>
                        <td className="px-2">
                          <span className="flex flex-wrap gap-1">
                            <StateBadge a={a} now={now} />
                            {a.reply && !['confirmation', 'other'].includes(a.reply) ? (
                              <Badge tone={MAIL[a.reply].tone}>{MAIL[a.reply].label}</Badge>
                            ) : null}
                          </span>
                        </td>
                        <td className="hidden px-2 text-orv-text2 md:table-cell">
                          {[a.aiLong ? `${a.aiLong} long` : '', a.aiShort ? `${a.aiShort} short` : '']
                            .filter(Boolean)
                            .join(', ') || (a.state === 'queued' ? '' : 'None')}
                        </td>
                        <td className="hidden px-2 text-orv-text2 sm:table-cell">
                          {a.state === 'filling'
                            ? a.step || 'Now'
                            : a.state === 'queued'
                              ? 'Next'
                              : a.submittedAt
                                ? `${a.sentBy === 'rules' ? 'Your rules' : 'You'}, ${when(a.submittedAt)}`
                                : when(a.updatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {h.items.length > rows.length ? (
                <Button size="sm" className="self-center" onClick={() => setAll(true)}>
                  Show all {h.items.length}
                </Button>
              ) : null}
            </>
          ) : (
            <Empty title="No applications yet">
              Paste a job link above. It opens in Chrome on your computer, in a tab group called ORVYN Apply.
            </Empty>
          )}
        </Panel>
      </div>

      <div className="contents min-w-0 flex-col gap-4 lg:flex">
        {news.length ? (
          <Panel title="From employers" right={<Badge tone="success">{news.length}</Badge>}>
            <ul>
              {news.slice(0, 8).map((m) => (
                <MailLine key={m.id} m={m} reload={reload} />
              ))}
            </ul>
          </Panel>
        ) : null}
        <Panel
          title="Needs you"
          right={needs.length ? <Badge tone="warning">{needs.length}</Badge> : undefined}
        >
          {needs.length ? (
            <ul>
              {needs.slice(0, 20).map((a, i) => {
                const n = NEEDS[a.need ?? 'question'];
                const tab = a.need && IN_TAB.has(a.need);
                return (
                  <Line
                    key={a.id}
                    icon={
                      <span className="grid size-9 shrink-0 place-items-center rounded-orv-sm bg-orv-warning-soft text-orv-warning">
                        <n.icon size={17} aria-hidden />
                      </span>
                    }
                    title={
                      <Link href={rowHref(a)} className="hover:underline">
                        {nameOf(a)}
                        {a.questions ? `: ${a.questions} question${a.questions > 1 ? 's' : ''}` : ''}
                      </Link>
                    }
                    sub={a.reason || n.title}
                    right={
                      tab ? (
                        <Button size="sm" onClick={() => show(a)}>
                          Open tab
                        </Button>
                      ) : a.need === 'tab' ? (
                        <Button
                          size="sm"
                          loading={busy === `continue${a.id}`}
                          onClick={() => void post(a, 'continue')}
                        >
                          Go on
                        </Button>
                      ) : i === 0 && a.questions ? (
                        <Link
                          href={rowHref(a)}
                          className="inline-flex h-[34px] items-center rounded-orv-sm bg-orv-accent-fill px-3 text-[13px] font-semibold text-orv-on-accent hover:brightness-110"
                        >
                          Answer
                        </Link>
                      ) : (
                        <ToRow a={a}>{a.questions ? 'Answer' : 'Look'}</ToRow>
                      )
                    }
                  />
                );
              })}
            </ul>
          ) : (
            <p className="text-callout text-orv-text2">Nothing waits for you.</p>
          )}
        </Panel>
        {ready.length ? (
          <Panel title="Ready for your Submit" right={<Badge tone="success">{ready.length}</Badge>}>
            <ul>
              {ready.slice(0, 20).map((a) => {
                const ai = a.aiLong + a.aiShort;
                return (
                  <Line
                    key={a.id}
                    icon={<Mark name={nameOf(a)} />}
                    title={nameOf(a)}
                    sub={`${a.role ? `${a.role} · ` : ''}${ai ? `${ai} answer${ai > 1 ? 's' : ''} by AI` : 'nothing by AI'}`}
                    right={<ToRow a={a}>Review</ToRow>}
                  />
                );
              })}
            </ul>
          </Panel>
        ) : null}
        {working.length || queued.length ? (
          <Panel
            title="Working now"
            right={queued.length ? <Badge>{queued.length} waiting</Badge> : undefined}
          >
            {working.length ? (
              <ul>
                {working.map((a) => (
                  <Line
                    key={a.id}
                    icon={<Mark name={nameOf(a)} />}
                    title={nameOf(a)}
                    sub={`${siteOf(a)}${a.step ? ` · ${a.step}` : ''}`}
                    right={
                      <Button size="sm" onClick={() => show(a)}>
                        Show
                      </Button>
                    }
                  />
                ))}
              </ul>
            ) : (
              <p className="text-callout text-orv-text2">
                {h.waiting || (h.chromeAt && ago(h.chromeAt) < 3 ? 'Starting' : 'Waits for Chrome to open')}
              </p>
            )}
          </Panel>
        ) : null}
        <Panel title="Today">
          <dl className="grid grid-cols-2 divide-x divide-orv-line">
            <Stat
              label="Sent"
              value={`${h.sentToday} of ${h.perDay}`}
              sub={`${h.sentByRules} by your rules`}
            />
            <Stat
              label="AI"
              value={`$${h.aiTodayUsd.toFixed(2)}`}
              sub={`of $${h.aiCapUsd.toFixed(2)} a day`}
              className="pl-5"
            />
          </dl>
        </Panel>
      </div>
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="text-callout text-orv-text2">{label}</dt>
      <dd>
        <span className="tabular block text-heading">{value}</span>
        <span className="text-callout text-orv-text2">{sub}</span>
      </dd>
    </div>
  );
}

/** One mail from an employer: what it says, its time only if it says one, and where its link leads. */
export function MailLine({ m, reload }: { m: ApplyMailView; reload(): Promise<void> }) {
  const { busy, act, toast } = useAct();
  const kind = MAIL[m.kind];
  return (
    <li className="flex flex-col gap-2 border-t border-orv-line py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <Mark name={m.company || m.from} />
        <div className="min-w-0 flex-1">
          <p className="text-callout font-medium">{m.company || m.from}</p>
          <p className="text-callout text-orv-text2 [overflow-wrap:anywhere]">{m.line || m.subject}</p>
          {m.when ? <p className="mt-0.5 text-callout font-medium">{whenFull(m.when)}</p> : null}
        </div>
        <Badge tone={kind.tone}>{kind.label}</Badge>
      </div>
      {m.kind === 'fake' ? (
        <p className="text-callout text-orv-danger">
          It says it is an employer, but where it comes from does not fit. Do not open its links or pay
          anything.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 pl-12">
        {m.when && m.kind !== 'fake' ? (
          <Button
            size="sm"
            disabled={m.addedToToday}
            loading={busy === 'today'}
            onClick={() =>
              void act('today', async () => {
                await api(`/apply/mails/${m.id}/today`, { method: 'POST' });
                toast({ title: 'Added to Today', tone: 'success' });
                await reload();
              })
            }
          >
            <CalendarPlus size={15} aria-hidden />
            {m.addedToToday ? 'In Today' : 'Add to Today'}
          </Button>
        ) : null}
        {m.link && m.kind !== 'fake' ? (
          <a
            href={m.link}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex h-[34px] items-center gap-1.5 rounded-orv-sm border border-orv-line-strong px-3 text-[13px] font-medium hover:bg-orv-raised"
          >
            <ExternalLink size={14} aria-hidden />
            {m.linkHost}
          </a>
        ) : null}
        {!m.seen ? (
          <Button
            size="sm"
            variant="ghost"
            loading={busy === 'seen'}
            onClick={() =>
              void act('seen', async () => {
                await api(`/apply/mails/${m.id}/seen`, { method: 'POST' });
                await reload();
              })
            }
          >
            <Check size={15} aria-hidden />
            Seen
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function CheckMail({ reload }: { reload(): Promise<void> }) {
  const { busy, act, toast } = useAct();
  return (
    <Button
      size="sm"
      loading={busy === 'mail'}
      onClick={() =>
        void act('mail', async () => {
          const r = await api<{ found: number }>('/apply/mails/check', { method: 'POST' });
          toast({ title: r.found ? `${r.found} new from employers` : 'Nothing new from employers' });
          await reload();
        })
      }
    >
      {busy === 'mail' ? null : <RefreshCw size={15} aria-hidden />}
      Check now
    </Button>
  );
}
