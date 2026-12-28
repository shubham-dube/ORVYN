'use client';

import { type ApplyAnswerView, type ApplyView, type ApplySource } from '@orvyn/contracts';
import {
  ArrowLeft,
  Brain,
  Check,
  ExternalLink,
  FileText,
  Hand,
  History,
  Lightbulb,
  type LucideIcon,
  Minus,
  Pencil,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Empty, SkeletonRows } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Input, TextArea } from '@/components/ui/field';
import { api } from '@/lib/api';
import { MailLine } from './home';
import {
  Choice,
  Line,
  Mark,
  nameOf,
  NEEDS,
  Panel,
  Questions,
  rewrite,
  secondsTo,
  siteOf,
  StateBadge,
  useAct,
  useLive,
  useNow,
  useShowTab,
  when,
} from './kit';

const FROM: Record<ApplySource, LucideIcon> = {
  you: Pencil,
  fact: User,
  pref: SlidersHorizontal,
  learned: History,
  resume: FileText,
  ai: Sparkles,
  assumed: Lightbulb,
  rule: SlidersHorizontal,
  page: ExternalLink,
};

export function ApplyReview({ id }: { id: string }) {
  const { data: v, setData, error, load } = useLive<ApplyView>(`/apply/applications/${id}`);
  const { busy, act, toast } = useAct();
  const show = useShowTab();
  const router = useRouter();
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const now = useNow(v?.state === 'sending');
  if (!v)
    return error ? (
      <Empty
        title="This application can’t be opened"
        action={
          <Link href="/apply" className="font-semibold text-orv-accent-ink hover:underline">
            All applications
          </Link>
        }
      >
        {error}
      </Empty>
    ) : (
      <SkeletonRows rows={6} />
    );
  const post = (what: string) =>
    act(what, async () =>
      setData(await api<ApplyView>(`/apply/applications/${id}/${what}`, { method: 'POST' })),
    );
  const canEdit = !['submitted', 'sending', 'skipped'].includes(v.state);
  const first = v.answers.filter((a) => a.ai);
  const rest = v.answers.filter((a) => !a.ai);
  const changed = Object.values(dirty).some(Boolean);
  const mine = v.rules.filter((r) => r.mine && !r.ok);
  const sure = v.rules.filter((r) => !r.mine);
  const have = v.wants.filter((w) => w.have).length;
  const one = {
    v,
    canEdit,
    setData,
    onDirty: (k: string, d: boolean) => setDirty((s) => ({ ...s, [k]: d })),
  };
  return (
    <div data-module="jobs" className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <Link
          href="/apply"
          aria-label="All applications"
          className="grid size-9 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
        >
          <ArrowLeft size={18} aria-hidden />
        </Link>
        <Mark name={nameOf(v)} size="size-11" />
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-heading [overflow-wrap:anywhere]">
            {nameOf(v)}
            {v.role ? `, ${v.role}` : ''}
          </h1>
          <p className="text-callout text-orv-text2">
            <a href={v.url} target="_blank" rel="noreferrer noopener" className="hover:underline">
              {siteOf(v)}
            </a>
            {v.location ? ` · ${v.location}` : ''}
            {v.submittedAt ? ` · sent ${when(v.submittedAt)}` : ` · ${when(v.updatedAt)}`}
          </p>
        </div>
        <StateBadge a={v} now={now} />
        {!['submitted', 'skipped'].includes(v.state) ? (
          <Button onClick={() => show(v)}>
            <ExternalLink size={15} aria-hidden />
            Show the tab
          </Button>
        ) : null}
        {v.state === 'ready' ? (
          <Button
            variant="primary"
            loading={busy === 'submit'}
            disabled={changed}
            title={changed ? 'Save your change first' : undefined}
            onClick={() => void post('submit')}
          >
            <Send size={15} aria-hidden />
            Submit
          </Button>
        ) : v.state === 'sending' ? (
          <Button variant="danger" loading={busy === 'stop'} onClick={() => void post('stop')}>
            <Hand size={15} aria-hidden />
            Stop
          </Button>
        ) : null}
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {v.state === 'needs_me' ? (
            <Panel title={v.need ? NEEDS[v.need].title : 'It needs you'} className="!border-orv-warning">
              {v.reason ? <p className="text-callout text-orv-text2">{v.reason}</p> : null}
              {v.says ? <p className="text-callout">The site says: “{v.says}”</p> : null}
              {v.open.length ? <Questions v={v} onDone={setData} /> : null}
              <div className="flex flex-wrap gap-2">
                {v.need === 'unconfirmed' ? (
                  <Button variant="primary" loading={busy === 'sent'} onClick={() => void post('sent')}>
                    It was sent
                  </Button>
                ) : null}
                {!v.open.length || v.open.every((q) => q.type === 'file') ? (
                  <Button loading={busy === 'continue'} onClick={() => void post('continue')}>
                    {v.need === 'unconfirmed' ? 'It was not sent' : 'Go on'}
                  </Button>
                ) : null}
                <Button variant="ghost" loading={busy === 'skip'} onClick={() => void post('skip')}>
                  Skip this job
                </Button>
              </div>
            </Panel>
          ) : null}
          {v.state === 'sending' ? (
            <p role="status" className="card !border-orv-accent p-4 text-body font-semibold">
              {secondsTo(v.sendAt, now) ? `It is sent in ${secondsTo(v.sendAt, now)} s` : 'It is being sent'}
            </p>
          ) : null}
          {(v.state === 'ready' || v.state === 'queued') && v.reason ? (
            <p className="card p-4 text-callout">{v.reason}</p>
          ) : null}

          {first.length ? (
            <Panel title="Read these first" right={`${first.length} by AI for this job`}>
              <div className="flex flex-col gap-6">
                {first.map((a) => (
                  <Written key={a.key} a={a} {...one} />
                ))}
              </div>
              {canEdit ? (
                <p className="flex items-center gap-2 rounded-orv-md bg-orv-raised px-3 py-2.5 text-callout text-orv-text2">
                  <Brain size={15} aria-hidden />
                  What you change here teaches ORVYN how you like to sound.
                </p>
              ) : null}
            </Panel>
          ) : null}

          <Panel
            title={first.length ? 'The rest' : 'What is written'}
            right={rest.length ? `${rest.length} answer${rest.length > 1 ? 's' : ''}` : undefined}
          >
            {rest.length ? (
              <dl>
                {rest.map((a) => (
                  <Rest key={a.key} a={a} {...one} />
                ))}
              </dl>
            ) : (
              <p className="text-callout text-orv-text2">Nothing yet. It is written when the form is open.</p>
            )}
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {v.mails.length ? (
            <Panel title="From them">
              <ul>
                {v.mails.map((m) => (
                  <MailLine key={m.id} m={m} reload={load} />
                ))}
              </ul>
            </Panel>
          ) : null}
          {v.wants.length ? (
            <Panel
              title="What they want"
              right={
                <Badge tone="success">
                  {have} of {v.wants.length}
                </Badge>
              }
            >
              <ul>
                {v.wants.map((w) => (
                  <Line
                    key={w.need}
                    icon={
                      w.have ? (
                        <Check size={16} className="shrink-0 text-orv-success" aria-label="You have it" />
                      ) : (
                        <Minus
                          size={16}
                          className="shrink-0 text-orv-text3"
                          aria-label="Not in your profile"
                        />
                      )
                    }
                    title={w.need}
                    sub={w.have ?? 'Not in your profile, so not claimed'}
                  />
                ))}
              </ul>
            </Panel>
          ) : null}
          {v.state === 'ready' && mine.length ? (
            <Panel title="Why it stopped here">
              <ul>
                {mine.map((r) => (
                  <Line
                    key={r.key}
                    title={r.text}
                    right={
                      <Link
                        href="/apply?tab=settings"
                        className="text-callout font-semibold text-orv-accent-ink hover:underline"
                      >
                        Change
                      </Link>
                    }
                  />
                ))}
              </ul>
            </Panel>
          ) : null}
          {['ready', 'sending'].includes(v.state) ? (
            <Panel title="Before it is sent">
              <ul className="flex flex-col gap-3">
                {sure.map((r) => (
                  <li key={r.key} className="flex items-start gap-2.5 text-callout">
                    {r.ok ? (
                      <Check size={16} className="mt-0.5 shrink-0 text-orv-success" aria-label="Yes" />
                    ) : (
                      <X size={16} className="mt-0.5 shrink-0 text-orv-warning" aria-label="Look at this" />
                    )}
                    {r.text}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          {v.log.length ? (
            <Panel title="What happened">
              <ol className="flex flex-col gap-2">
                {v.log
                  .slice(-14)
                  .reverse()
                  .map((l, i) => (
                    <li key={i} className="flex gap-3 text-callout">
                      <span className="tabular w-16 shrink-0 text-orv-text2">{when(l.at)}</span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
                    </li>
                  ))}
              </ol>
            </Panel>
          ) : null}
          {!['filling', 'sending'].includes(v.state) ? (
            <div className="flex flex-wrap gap-2">
              {['ready', 'queued'].includes(v.state) ? (
                <Button size="sm" variant="ghost" loading={busy === 'skip'} onClick={() => void post('skip')}>
                  Skip this job
                </Button>
              ) : null}
              {v.state === 'skipped' ? (
                <Button size="sm" loading={busy === 'continue'} onClick={() => void post('continue')}>
                  Take it up again
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                loading={busy === 'remove'}
                onClick={() => {
                  if (
                    !window.confirm(
                      'Remove this application from ORVYN? What was sent to the employer stays there.',
                    )
                  )
                    return;
                  void act('remove', async () => {
                    await api(`/apply/applications/${id}`, { method: 'DELETE' });
                    toast({ title: 'Removed' });
                    router.push('/apply');
                  });
                }}
              >
                Remove
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface One {
  a: ApplyAnswerView;
  v: ApplyView;
  canEdit: boolean;
  setData(v: ApplyView): void;
  onDirty(key: string, d: boolean): void;
}
const save = (id: string, key: string, value: string) =>
  api<ApplyView>(`/apply/applications/${id}/edit`, { method: 'POST', body: { key, value } });

function Written({ a, v, canEdit, setData, onDirty }: One) {
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, act, toast } = useAct();
  const value = draft ?? a.value;
  const edit = (x: string | null) => {
    setDraft(x);
    onDirty(a.key, x !== null && x !== a.value);
  };
  const again = (how: 'shorter' | 'again') =>
    void act(how, async () => {
      const r = await rewrite(v.id, a.key, how);
      if (r.value) edit(r.value);
      else toast({ title: r.why || 'AI had nothing better' });
    });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-callout font-medium">{a.label}</p>
        <Badge tone="accent">{a.ai === 'picked' ? 'Picked by AI' : 'Written by AI'}</Badge>
      </div>
      {a.options.length ? (
        canEdit && a.type !== 'multi' ? (
          <Choice<string>
            label={a.label}
            value={value}
            options={a.options.map((o) => ({ value: o, label: o }))}
            onChange={edit}
          />
        ) : (
          <p className="text-callout">{a.value}</p>
        )
      ) : (
        <TextArea
          aria-label={a.label}
          readOnly={!canEdit}
          rows={Math.min(
            14,
            Math.max(2, Math.ceil(value.length / 85) + (value.match(/\n/g)?.length ?? 0) + 1),
          )}
          value={value}
          onChange={(e) => edit(e.target.value)}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {a.refs.length ? (
          <p className="min-w-0 flex-1 text-callout text-orv-text2">From your profile: {a.refs.join(', ')}</p>
        ) : (
          <span className="flex-1" />
        )}
        {draft !== null && draft !== a.value ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => edit(null)}>
              Undo
            </Button>
            <Button
              size="sm"
              variant="ink"
              loading={busy === 'save'}
              onClick={() =>
                void act('save', async () => {
                  setData(await save(v.id, a.key, value));
                  edit(null);
                })
              }
            >
              Use this
            </Button>
          </>
        ) : canEdit && !a.options.length ? (
          <>
            <Button size="sm" loading={busy === 'shorter'} onClick={() => again('shorter')}>
              Shorter
            </Button>
            <Button size="sm" loading={busy === 'again'} onClick={() => again('again')}>
              {busy === 'again' ? null : <RefreshCw size={14} aria-hidden />}
              Write again
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Rest({ a, v, canEdit, setData }: One) {
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, act } = useAct();
  const Icon = FROM[a.source];
  const store = (x: string) =>
    act('save', async () => {
      if (x !== a.value) setData(await save(v.id, a.key, x));
      setDraft(null);
    });
  return (
    <div className="grid gap-1 border-t border-orv-line py-3 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[2fr_3fr] sm:gap-4">
      <dt className="text-callout text-orv-text2 [overflow-wrap:anywhere]">
        {a.label} {a.source === 'assumed' ? <Badge tone="warning">Assumed</Badge> : null}
      </dt>
      <dd className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          {draft === null ? (
            <p className="whitespace-pre-wrap text-callout font-medium [overflow-wrap:anywhere]">
              {a.type === 'checkbox'
                ? a.value === 'yes'
                  ? 'Ticked'
                  : 'Not ticked'
                : a.value || 'Left empty'}
            </p>
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void store(draft);
              }}
            >
              {a.options.length && a.type !== 'multi' ? (
                <Choice<string>
                  label={a.label}
                  value={draft}
                  options={a.options.map((o) => ({ value: o, label: o }))}
                  onChange={setDraft}
                />
              ) : a.long ? (
                <TextArea
                  aria-label={a.label}
                  rows={5}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              ) : (
                <Input
                  aria-label={a.label}
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              )}
              <div className="flex gap-2">
                <Button type="submit" size="sm" variant="ink" loading={busy === 'save'}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          <p className="mt-0.5 flex items-center gap-1.5 text-caption font-normal text-orv-text2">
            <Icon size={12} aria-hidden />
            {a.from}
          </p>
        </div>
        {canEdit && draft === null && !['file', 'checkbox', 'multi'].includes(a.type) ? (
          <button
            type="button"
            aria-label={`Change ${a.label}`}
            onClick={() => setDraft(a.value)}
            className="grid size-8 shrink-0 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
          >
            <Pencil size={14} aria-hidden />
          </button>
        ) : null}
      </dd>
    </div>
  );
}
