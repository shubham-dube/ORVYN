'use client';

import {
  APPLY_ABOUT,
  type ApplyAnswerInput,
  type ApplyLearned,
  type ApplyPrefs,
  type ApplyProfileView,
  type ApplyScope,
} from '@orvyn/contracts';
import { FileText, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Badge, Empty, Sheet, SkeletonRows } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input, TextArea } from '@/components/ui/field';
import { api, uploadFile } from '@/lib/api';
import { Choice, Line, Panel, useAct, useLive, when } from './kit';

const SCOPE: Record<ApplyScope, { label: string; line: string; tone: 'neutral' | 'accent' | 'warning' }> = {
  all: { label: 'Everywhere', line: 'Used for every job', tone: 'neutral' },
  country: { label: 'By country', line: 'Used for jobs in one country', tone: 'neutral' },
  example: { label: 'Example only', line: 'Shows AI how you sound; never copied', tone: 'accent' },
  ask: { label: 'Asked each time', line: 'Never filled for you', tone: 'warning' },
};
const ABOUT: Record<(typeof APPLY_ABOUT)[number], string> = {
  gender: 'Gender',
  race: 'Race or ethnicity',
  veteran: 'Veteran status',
  disability: 'Disability',
  orientation: 'Sexual orientation',
  pronouns: 'Pronouns',
};
const country = (c: string) => {
  try {
    return c === '*' ? 'Anywhere else' : (new Intl.DisplayNames('en', { type: 'region' }).of(c) ?? c);
  } catch {
    return c;
  }
};

/** What it knows about me: the master .md, what I taught it, my preferences and resumes (spec 0036). */
export function ApplyAnswers() {
  const { data: p, setData, error, load } = useLive<ApplyProfileView>('/apply/profile');
  const bank = useLive<ApplyLearned[]>('/apply/answers');
  const { busy, act, toast } = useAct();
  const md = useRef<HTMLInputElement>(null);
  const cv = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<'draft' | 'prefs' | 'facts' | 'voice' | null>(null);
  const [one, setOne] = useState<ApplyLearned | 'new' | null>(null);
  const [resume, setResume] = useState<{ fileId: string; name: string; roles: string } | null>(null);
  if (!p)
    return error ? (
      <Empty title="My answers can’t be read just now">{error}</Empty>
    ) : (
      <SkeletonRows rows={5} />
    );
  const put = (path: string, method: string, body?: unknown) =>
    act(path, async () => setData(await api<ApplyProfileView>(`/apply/profile/${path}`, { method, body })));

  const readMd = (f: File) =>
    act('md', async () => {
      const next = await api<ApplyProfileView>('/apply/profile/md', {
        method: 'POST',
        body: { name: f.name, text: await f.text() },
      });
      setData(next);
      setSheet('draft');
    });
  const addResume = (f: File) =>
    act('resume', async () => {
      const up = await uploadFile(f, 'apply');
      setResume({ fileId: up.id, name: f.name, roles: '' });
    });
  const pay = p.prefs.pay.map((x) => `${country(x.country)}: ${x.text}`).join(' · ');
  const about = APPLY_ABOUT.filter((k) => p.prefs.about[k]).map((k) => `${ABOUT[k]}: ${p.prefs.about[k]}`);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <input
        ref={md}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        className="hidden"
        aria-label="Master .md file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void readMd(f);
        }}
      />
      <input
        ref={cv}
        type="file"
        accept=".pdf,.doc,.docx,application/pdf"
        className="hidden"
        aria-label="Resume file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void addResume(f);
        }}
      />
      <div className="flex min-w-0 flex-col gap-4">
        <Panel>
          <div className="flex flex-wrap items-center gap-3">
            <span className="tile size-10">
              <FileText size={18} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-body font-semibold">{p.md?.name ?? 'Your master .md'}</p>
              <p className="text-callout text-orv-text2">
                {p.md
                  ? `Read ${when(p.md.at)}: ${p.md.facts} facts, ${p.md.sections} parts`
                  : 'Everything about you, in one file. ORVYN reads your facts, work and projects from it.'}
              </p>
            </div>
            {p.draft ? (
              <Button variant="ink" onClick={() => setSheet('draft')}>
                See {p.draft.changes.length + p.draft.gone.length} changes
              </Button>
            ) : null}
            {p.md ? <Button onClick={() => setSheet('facts')}>My facts</Button> : null}
            <Button
              variant={p.md || p.draft ? 'secondary' : 'primary'}
              loading={busy === 'md'}
              onClick={() => md.current?.click()}
            >
              <Upload size={15} aria-hidden />
              {p.md ? 'New version' : 'Upload'}
            </Button>
          </div>
        </Panel>

        <Panel
          title="Learned from you"
          right={
            <Button size="sm" onClick={() => setOne('new')}>
              <Plus size={15} aria-hidden />
              Add an answer
            </Button>
          }
        >
          {bank.data?.length ? (
            <ul>
              {bank.data.map((b) => (
                <li key={b.id} className="border-t border-orv-line first:border-t-0">
                  <button
                    type="button"
                    onClick={() => setOne(b)}
                    className="grid w-full gap-1 py-3 text-left hover:bg-orv-raised sm:grid-cols-[3fr_3fr_auto] sm:items-center sm:gap-4"
                  >
                    <span className="text-callout font-medium [overflow-wrap:anywhere]">{b.q}</span>
                    <span className="line-clamp-2 text-callout text-orv-text2 [overflow-wrap:anywhere]">
                      {b.a}
                    </span>
                    <span className="flex items-center gap-2 sm:justify-end">
                      <Badge tone={SCOPE[b.scope].tone}>
                        {b.scope === 'country' && b.country ? country(b.country) : SCOPE[b.scope].label}
                      </Badge>
                      <span className="tabular text-callout text-orv-text2">
                        {b.uses === 1 ? 'once' : `${b.uses} times`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-callout text-orv-text2">
              Every answer you give is kept here and used again for questions that mean the same.
            </p>
          )}
        </Panel>

        <Panel
          title="Preferences"
          right={
            <Button size="sm" onClick={() => setSheet('prefs')}>
              Edit
            </Button>
          }
        >
          <dl>
            <Pref k="Expected pay" v={pay} sub="By the job’s country" />
            <Pref
              k="I may work without sponsorship in"
              v={p.prefs.workCountries.map(country).join(', ')}
              sub="Decides sponsorship and work permit questions"
            />
            <Pref
              k="Notice period"
              v={p.prefs.notice || (p.facts.find((f) => f.key === 'notice_period')?.value ?? '')}
            />
            <Pref k="Relocating" v={p.prefs.relocate} />
            <Pref k="Work" v={p.prefs.workMode} sub="Used for choices" />
            <Pref k="How I heard about the job" v={p.prefs.heard} />
            <Pref
              k="Gender, race, disability"
              v={about.join(' · ') || 'Prefer not to say'}
              sub="Unless you change it"
            />
          </dl>
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {p.clashes.length ? (
          <Panel
            title={p.clashes.length === 1 ? 'One thing to settle' : 'Things to settle'}
            right={<Badge tone="warning">{p.clashes.length}</Badge>}
          >
            {p.clashes.map((c) => (
              <div key={c.key} className="flex flex-col gap-2">
                <p className="text-callout text-orv-text2">
                  Your profile gives more than one “{c.label}”. Which is true?
                </p>
                <div className="flex flex-wrap gap-2">
                  {c.values.map((v) => (
                    <Button
                      key={v}
                      size="sm"
                      className="!h-auto min-h-[34px] max-w-full !whitespace-normal py-1.5 [overflow-wrap:anywhere]"
                      onClick={() => void put('settle', 'POST', { key: c.key, value: v })}
                    >
                      {v}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </Panel>
        ) : null}
        <Panel
          title="Resumes"
          right={
            <Button size="sm" loading={busy === 'resume'} onClick={() => cv.current?.click()}>
              <Plus size={15} aria-hidden />
              Add
            </Button>
          }
        >
          {p.resumes.length ? (
            <ul>
              {p.resumes.map((r) => (
                <Line
                  key={r.fileId}
                  icon={
                    <span className="grid size-9 shrink-0 place-items-center rounded-orv-sm bg-orv-fill text-orv-text2">
                      <FileText size={16} aria-hidden />
                    </span>
                  }
                  title={r.name}
                  sub={r.roles ? `For: ${r.roles}` : 'For everything else'}
                  right={
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Change ${r.name}`}
                      onClick={() => setResume({ ...r })}
                    >
                      <Pencil size={14} aria-hidden />
                    </Button>
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="text-callout text-orv-text2">
              Add at least one. With more, each goes to the roles you name.
            </p>
          )}
        </Panel>
        <Panel
          title="How you sound"
          right={
            <Button size="sm" onClick={() => setSheet('voice')}>
              Edit
            </Button>
          }
        >
          <p className="text-callout text-orv-text2">
            {p.prefs.voice ||
              'Say it in your words, for example “plain, short, specific”. AI writes that way.'}
          </p>
        </Panel>
        {p.never.length ? (
          <Panel title="Never claimed">
            <p className="text-callout text-orv-text2">
              From the skills you marked as not yours yet. ORVYN won’t say you have these.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {p.never.map((n) => (
                <Badge key={n}>{n}</Badge>
              ))}
            </div>
          </Panel>
        ) : null}
      </div>

      <Sheet
        open={sheet === 'draft' && !!p.draft}
        onClose={() => setSheet(null)}
        title="Is this right?"
        subtitle="Read from your file. Nothing is used until you say yes."
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => void put('confirm', 'POST', { yes: false }).then((ok) => ok && setSheet(null))}
            >
              Throw away
            </Button>
            <Button
              variant="primary"
              loading={busy === 'confirm'}
              onClick={() =>
                void put('confirm', 'POST', { yes: true }).then((ok) => {
                  if (!ok) return;
                  setSheet(null);
                  toast({ title: 'Saved', tone: 'success' });
                })
              }
            >
              Yes, use it
            </Button>
          </>
        }
      >
        {p.draft?.changes.length || p.draft?.gone.length ? (
          <dl>
            {p.draft.changes.map((c) => (
              <Pref key={c.key} k={c.label} v={c.to} sub={c.from ? `Was: ${c.from}` : 'New'} />
            ))}
            {p.draft.gone.map((g) => (
              <Pref key={g.key} k={g.label} v="Taken away" />
            ))}
          </dl>
        ) : (
          <p className="text-callout text-orv-text2">
            No fact changed. Your work and projects are read again.
          </p>
        )}
      </Sheet>
      {sheet === 'facts' ? <Facts p={p} onClose={() => setSheet(null)} onSaved={setData} /> : null}
      {sheet === 'prefs' || sheet === 'voice' ? (
        <Prefs voice={sheet === 'voice'} prefs={p.prefs} onClose={() => setSheet(null)} onSaved={setData} />
      ) : null}
      {one ? (
        <Answer b={one === 'new' ? null : one} onClose={() => setOne(null)} onSaved={bank.load} />
      ) : null}
      <Sheet
        open={!!resume}
        onClose={() => setResume(null)}
        title="Resume"
        footer={
          resume ? (
            <>
              {p.resumes.some((r) => r.fileId === resume.fileId) ? (
                <Button
                  variant="danger"
                  onClick={() =>
                    void put(`resumes/${resume.fileId}`, 'DELETE').then((ok) => ok && setResume(null))
                  }
                >
                  <Trash2 size={15} aria-hidden />
                  Remove
                </Button>
              ) : null}
              <Button
                variant="primary"
                loading={busy === 'resumes'}
                disabled={!resume.name.trim()}
                onClick={() => void put('resumes', 'PUT', resume).then((ok) => ok && setResume(null))}
              >
                Save
              </Button>
            </>
          ) : null
        }
      >
        {resume ? (
          <div className="flex flex-col gap-4">
            <Field label="File name" hint="Employers see this name">
              {(id) => (
                <Input
                  id={id}
                  value={resume.name}
                  onChange={(e) => setResume({ ...resume, name: e.target.value })}
                />
              )}
            </Field>
            <Field
              label="For roles with these words"
              hint="Like: backend, sde. Leave empty to use it for everything else."
            >
              {(id) => (
                <Input
                  id={id}
                  value={resume.roles}
                  onChange={(e) => setResume({ ...resume, roles: e.target.value })}
                />
              )}
            </Field>
          </div>
        ) : null}
      </Sheet>
      {/* a new read of the profile after something else changed it */}
      {error ? (
        <button type="button" className="sr-only" onClick={() => void load()}>
          Read again
        </button>
      ) : null}
    </div>
  );
}

function Pref({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="grid gap-1 border-t border-orv-line py-3 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[2fr_3fr] sm:gap-4">
      <dt className="text-callout text-orv-text2">{k}</dt>
      <dd className="min-w-0">
        <p className="text-callout font-medium [overflow-wrap:anywhere]">{v || 'Not set: you are asked'}</p>
        {sub ? (
          <p className="text-caption font-normal text-orv-text2 [overflow-wrap:anywhere]">{sub}</p>
        ) : null}
      </dd>
    </div>
  );
}

function Facts({
  p,
  onClose,
  onSaved,
}: {
  p: ApplyProfileView;
  onClose(): void;
  onSaved(p: ApplyProfileView): void;
}) {
  const [on, setOn] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  const { busy, act } = useAct();
  const shown = p.facts.filter((f) => `${f.label} ${f.value}`.toLowerCase().includes(find.toLowerCase()));
  return (
    <Sheet
      open
      onClose={onClose}
      title="My facts"
      subtitle="Forms are filled from these. Put any of them right here."
    >
      <Input
        aria-label="Find a fact"
        placeholder="Find"
        value={find}
        onChange={(e) => setFind(e.target.value)}
        className="mb-4"
      />
      <ul>
        {shown.map((f) =>
          on === f.key ? (
            <li key={f.key} className="border-t border-orv-line py-3 first:border-t-0">
              <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act('fact', async () => {
                    onSaved(
                      await api<ApplyProfileView>('/apply/profile/fact', {
                        method: 'PUT',
                        body: { key: f.key, label: f.label, value: text },
                      }),
                    );
                    setOn(null);
                  });
                }}
              >
                <p className="text-callout font-medium">{f.label}</p>
                <TextArea
                  aria-label={f.label}
                  rows={2}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button type="submit" size="sm" variant="ink" loading={busy === 'fact'}>
                    Save
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOn(null)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </li>
          ) : (
            <Line
              key={f.key}
              title={f.value || 'Empty'}
              sub={f.label}
              right={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Change ${f.label}`}
                  onClick={() => {
                    setOn(f.key);
                    setText(f.value);
                  }}
                >
                  <Pencil size={14} aria-hidden />
                </Button>
              }
            />
          ),
        )}
      </ul>
    </Sheet>
  );
}

const COMMON = ['IN', 'US', 'GB', 'CA', 'AE', 'SG', 'DE', 'NL', 'IE', 'AU'];
function Prefs({
  prefs,
  voice,
  onClose,
  onSaved,
}: {
  prefs: ApplyPrefs;
  voice: boolean;
  onClose(): void;
  onSaved(p: ApplyProfileView): void;
}) {
  const [x, setX] = useState<ApplyPrefs>(prefs);
  const { busy, act } = useAct();
  const set = (patch: Partial<ApplyPrefs>) => setX((s) => ({ ...s, ...patch }));
  const text = (
    label: string,
    key: 'notice' | 'relocate' | 'workMode' | 'heard',
    hint: string,
  ): ReactNode => (
    <Field label={label} hint={hint}>
      {(id) => <Input id={id} value={x[key]} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  const codes = [...new Set([...COMMON, ...x.workCountries, ...x.pay.map((p) => p.country)])].filter(
    (c) => c !== '*',
  );
  const setPay = (i: number, patch: Partial<ApplyPrefs['pay'][number]>) =>
    set({ pay: x.pay.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  return (
    <Sheet
      open
      onClose={onClose}
      title={voice ? 'How you sound' : 'Preferences'}
      footer={
        <Button
          variant="primary"
          loading={busy === 'prefs'}
          onClick={() =>
            void act('prefs', async () => {
              onSaved(
                await api<ApplyProfileView>('/apply/profile/prefs', {
                  method: 'PUT',
                  body: { ...x, pay: x.pay.filter((p) => p.text.trim()) },
                }),
              );
              onClose();
            })
          }
        >
          Save
        </Button>
      }
    >
      {voice ? (
        <Field label="In your words" hint="For example: plain, short, specific. No big words.">
          {(id) => (
            <TextArea id={id} rows={5} value={x.voice} onChange={(e) => set({ voice: e.target.value })} />
          )}
        </Field>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="text-callout font-medium">Where you may work without sponsorship</p>
            <div
              role="group"
              aria-label="Where you may work without sponsorship"
              className="flex flex-wrap gap-2"
            >
              {codes.map((c) => {
                const on = x.workCountries.includes(c);
                return (
                  <button
                    key={c}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() =>
                      set({
                        workCountries: on ? x.workCountries.filter((y) => y !== c) : [...x.workCountries, c],
                      })
                    }
                    className={`h-9 rounded-full border px-3 text-callout ${on ? 'border-orv-accent-ink bg-orv-accent-soft font-semibold text-orv-accent-ink' : 'border-orv-line-strong hover:bg-orv-raised'}`}
                  >
                    {country(c)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-callout font-medium">Expected pay</p>
            {x.pay.map((p, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Choice
                  label="Jobs in"
                  value={p.country}
                  options={[...codes, '*'].map((c) => ({ value: c, label: country(c) }))}
                  onChange={(c) => setPay(i, { country: c })}
                />
                <Input
                  aria-label={`Pay in ${country(p.country)}`}
                  className="!w-auto min-w-40 flex-1"
                  placeholder="As you would say it: ₹18 lakh a year"
                  value={p.text}
                  onChange={(e) => setPay(i, { text: e.target.value })}
                />
                <Input
                  aria-label={`A year in numbers, ${country(p.country)}`}
                  className="!w-32"
                  inputMode="numeric"
                  placeholder="1800000"
                  value={p.amount ?? ''}
                  onChange={(e) => setPay(i, { amount: Number(e.target.value.replace(/\D/g, '')) || null })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove pay in ${country(p.country)}`}
                  onClick={() => set({ pay: x.pay.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} aria-hidden />
                </Button>
              </div>
            ))}
            {x.pay.length < 10 ? (
              <Button
                size="sm"
                className="self-start"
                onClick={() =>
                  set({
                    pay: [
                      ...x.pay,
                      {
                        country: [...codes, '*'].find((c) => !x.pay.some((p) => p.country === c)) ?? '*',
                        text: '',
                        amount: null,
                      },
                    ],
                  })
                }
              >
                <Plus size={15} aria-hidden />
                Add a country
              </Button>
            ) : null}
            <p className="text-callout text-orv-text2">The number is for boxes that take only a number.</p>
          </div>
          {text('Notice period', 'notice', 'Like: 30 days')}
          {text('Relocating', 'relocate', 'Like: Yes, anywhere in India')}
          {text('How you like to work', 'workMode', 'Like: Remote, then hybrid, then office')}
          {text('How you heard about the job', 'heard', '')}
          {APPLY_ABOUT.map((k) => (
            <Field key={k} label={ABOUT[k]} hint="Empty = prefer not to say">
              {(id) => (
                <Input
                  id={id}
                  value={x.about[k] ?? ''}
                  onChange={(e) => set({ about: { ...x.about, [k]: e.target.value } })}
                />
              )}
            </Field>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function Answer({
  b,
  onClose,
  onSaved,
}: {
  b: ApplyLearned | null;
  onClose(): void;
  onSaved(): Promise<void>;
}) {
  const [x, setX] = useState<ApplyAnswerInput>(
    b ? { q: b.q, a: b.a, scope: b.scope, country: b.country } : { q: '', a: '', scope: 'all', country: '' },
  );
  const { busy, act } = useAct();
  const done = async () => {
    await onSaved();
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={b ? 'Your answer' : 'Add an answer'}
      subtitle={b?.company ? `First given to ${b.company}, ${when(b.at)}` : undefined}
      footer={
        <>
          {b ? (
            <Button
              variant="danger"
              loading={busy === 'forget'}
              onClick={() =>
                void act('forget', async () => {
                  await api(`/apply/answers/${b.id}`, { method: 'DELETE' });
                  await done();
                })
              }
            >
              Forget it
            </Button>
          ) : null}
          <Button
            variant="primary"
            loading={busy === 'answer'}
            disabled={
              x.q.trim().length < 2 || !x.a.trim() || (x.scope === 'country' && x.country.length !== 2)
            }
            onClick={() =>
              void act('answer', async () => {
                await api(b ? `/apply/answers/${b.id}` : '/apply/answers', {
                  method: b ? 'PUT' : 'POST',
                  body: x,
                });
                await done();
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Question" hint="Others that mean the same get this answer too">
          {(id) => <Input id={id} value={x.q} onChange={(e) => setX({ ...x, q: e.target.value })} />}
        </Field>
        <Field label="Answer">
          {(id) => (
            <TextArea id={id} rows={4} value={x.a} onChange={(e) => setX({ ...x, a: e.target.value })} />
          )}
        </Field>
        <Field label="Used" hint={SCOPE[x.scope].line}>
          {() => (
            <div className="flex flex-wrap gap-2">
              <Choice
                label="Used"
                value={x.scope}
                options={(Object.keys(SCOPE) as ApplyScope[]).map((s) => ({
                  value: s,
                  label: SCOPE[s].label,
                }))}
                onChange={(scope) => setX({ ...x, scope })}
              />
              {x.scope === 'country' ? (
                <Choice
                  label="Country"
                  value={x.country}
                  options={[
                    { value: '', label: 'Choose' },
                    ...[...new Set([...COMMON, x.country].filter(Boolean))].map((c) => ({
                      value: c,
                      label: country(c),
                    })),
                  ]}
                  onChange={(c) => setX({ ...x, country: c })}
                />
              ) : null}
            </div>
          )}
        </Field>
      </div>
    </Sheet>
  );
}
