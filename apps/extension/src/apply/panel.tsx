import { APPLY_PLATFORMS, type ApplyQuestionView, type ApplyRow, type ApplyView } from '@orvyn/contracts';
import { ExternalLink, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { WEB_URL } from '../config';
import type { ApplyPanel } from '../core';
import { get } from '../tabs';
import { Btn, Card, field, fieldSm, IconBtn, Line, muted, Skeleton } from '../ui';

const MODES = { review: 'Review', auto: 'Auto if sure', paused: 'Paused' } as const;
const name = (a: ApplyRow) => a.company || new URL(a.url).hostname.replace(/^www\./, '');
const stateWord = (a: ApplyRow) =>
  a.state === 'filling'
    ? `Filling${a.step ? ` · ${a.step}` : ''}`
    : a.state === 'queued'
      ? a.reason || 'Waiting'
      : a.state === 'ready'
        ? 'Ready for your Submit'
        : a.state === 'sending'
          ? 'Sending'
          : a.state === 'submitted'
            ? 'Sent'
            : a.reason;

/** Apply beside the form (spec 0036): what this tab's application needs, what was written, and the other ones. */
export function ApplyTab() {
  const [p, setP] = useState<ApplyPanel | null>(null);
  const [v, setV] = useState<ApplyView | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [old, setOld] = useState(false);
  const id = pick ?? p?.here ?? null;

  const load = useCallback(async () => {
    try {
      const next = await get<ApplyPanel | undefined>({ type: 'apply' });
      // new files were put in the folder while Chrome still runs the old background, which knows no Apply
      if (!next) return setOld(true);
      setP(next);
      const on = pick ?? next.here;
      setV(on ? await get<ApplyView>({ type: 'applyView', id: on }) : null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [pick]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [load]);
  const run = async (what: string, f: () => Promise<string | void>) => {
    setBusy(what);
    setError(null);
    setSaid(null);
    try {
      const s = await f();
      if (s) setSaid(s);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };
  const add = (t: string) =>
    run('add', async () => {
      const r = await get<{ added: number; already: number; none: boolean }>({ type: 'applyAdd', text: t });
      setText('');
      return r.none
        ? 'There is no job link in this'
        : `${r.added} added${r.already ? `, ${r.already} already there` : ''}`;
    });

  if (old)
    return (
      <Card label="Apply">
        <p className="mb-3 text-callout">
          ORVYN has new files, but Chrome still runs the older version. Reload it, then open ORVYN again.
        </p>
        <Btn onClick={() => chrome.runtime.reload()}>Reload ORVYN</Btn>
      </Card>
    );
  if (!p)
    return error ? (
      <Card label="Apply">
        <Line error={error} />
      </Card>
    ) : (
      <Skeleton rows={4} />
    );
  const needs = p.items.filter((a) => a.state === 'needs_me' && a.id !== id);
  const ready = p.items.filter((a) => a.state === 'ready' && a.id !== id);
  const now = p.items.filter((a) => ['filling', 'sending'].includes(a.state) && a.id !== id);
  const queued = p.items.filter((a) => a.state === 'queued').length;
  return (
    <>
      <Card label="Apply" module="jobs">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-callout">
            <span className="font-semibold">{MODES[p.mode]}</span>
            <span className="text-orv-text2">
              {' '}
              · {p.sentToday} of {p.perDay} sent today{queued ? ` · ${queued} waiting` : ''}
            </span>
          </p>
          <IconBtn
            label={p.mode === 'paused' ? 'Go on applying' : 'Pause everything'}
            onClick={() =>
              void run(
                'mode',
                async () =>
                  void (await get({ type: 'applyMode', mode: p.mode === 'paused' ? 'review' : 'paused' })),
              )
            }
          >
            {p.mode === 'paused' ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
          </IconBtn>
          <a
            className="grid size-(--orv-size-sm) place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-sunken"
            href={`${WEB_URL}/apply`}
            target="_blank"
            rel="noreferrer"
            aria-label="Open Apply in ORVYN"
          >
            <ExternalLink size={16} aria-hidden />
          </a>
        </div>
        {p.setup.length ? (
          <p className="mt-2 text-callout text-orv-text2">
            Before it can start: {p.setup.join(', ')}.{' '}
            <a
              className="font-semibold text-orv-accent-ink hover:underline"
              href={`${WEB_URL}/apply?tab=answers`}
              target="_blank"
              rel="noreferrer"
            >
              Open
            </a>
          </p>
        ) : p.waiting ? (
          <p className="mt-2 text-callout text-orv-text2">{p.waiting}.</p>
        ) : null}
        {p.vault === 'locked' ? (
          <p className="mt-2 text-callout text-orv-text2">
            The Vault is locked: sites that want a sign-in wait for you.
          </p>
        ) : null}
        <form
          className="mt-3 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void add(text);
          }}
        >
          <input
            className={fieldSm}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Job links"
            placeholder="Paste job links"
          />
          <Btn main={!!text} type="submit" busy={busy === 'add'}>
            Start
          </Btn>
        </form>
        <Line said={said} error={error} />
      </Card>

      {v ? <One v={v} busy={busy} run={run} /> : null}

      <List title="Needs you" items={needs} onPick={setPick} />
      <List title="Ready for your Submit" items={ready} onPick={setPick} />
      <List title="Working now" items={now} onPick={setPick} />
    </>
  );
}

function List({ title, items, onPick }: { title: string; items: ApplyRow[]; onPick(id: string): void }) {
  if (!items.length) return null;
  return (
    <Card label={title}>
      <h2 className="mb-1 text-label text-orv-text2">
        {title} · {items.length}
      </h2>
      <ul className="divide-y divide-orv-line">
        {items.slice(0, 12).map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="w-full py-2 text-left hover:bg-orv-sunken"
              onClick={() => onPick(a.id)}
            >
              <span className="block truncate text-body font-medium">{name(a)}</span>
              <span className="block truncate text-caption font-normal text-orv-text2">
                {a.role ? `${a.role} · ` : ''}
                {a.state === 'needs_me' ? a.reason : APPLY_PLATFORMS[a.platform]}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function One({
  v,
  busy,
  run,
}: {
  v: ApplyView;
  busy: string | null;
  run(what: string, f: () => Promise<string | void>): Promise<void>;
}) {
  const [all, setAll] = useState(false);
  const act = (what: 'submit' | 'stop' | 'continue' | 'skip' | 'sent') => () =>
    void run(what, async () => void (await get({ type: 'applyDo', id: v.id, what })));
  const show = () =>
    void run('show', async () =>
      (await get<boolean>({ type: 'applyShow', id: v.id }))
        ? undefined
        : 'Its tab is closed. Go on opens it again.',
    );
  const ai = v.answers.filter((a) => a.ai);
  const rest = v.answers.filter((a) => !a.ai);
  return (
    <Card label={name(v)} module="jobs">
      <h2 className="text-body font-semibold">{name(v)}</h2>
      <p className={muted}>
        {v.role ? `${v.role} · ` : ''}
        {stateWord(v)}
      </p>
      {v.state === 'needs_me' && v.reason ? <p className="mt-2 text-callout">{v.reason}</p> : null}
      {v.open.length ? <Questions key={v.open.map((q) => q.key).join()} v={v} busy={busy} run={run} /> : null}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {v.state === 'ready' ? (
          <Btn main busy={busy === 'submit'} onClick={act('submit')}>
            Submit
          </Btn>
        ) : null}
        {v.state === 'needs_me' && v.need === 'unconfirmed' ? (
          <Btn main busy={busy === 'sent'} onClick={act('sent')}>
            It was sent
          </Btn>
        ) : null}
        {v.state === 'needs_me' && !v.open.length ? (
          <Btn busy={busy === 'continue'} onClick={act('continue')}>
            Go on
          </Btn>
        ) : null}
        {['filling', 'queued', 'sending'].includes(v.state) ? (
          <Btn busy={busy === 'stop'} onClick={act('stop')}>
            Stop
          </Btn>
        ) : null}
        <Btn onClick={show}>Show the tab</Btn>
        {['ready', 'needs_me', 'queued'].includes(v.state) ? (
          <Btn kind="ghost" busy={busy === 'skip'} onClick={act('skip')}>
            Skip
          </Btn>
        ) : null}
      </div>
      {ai.length ? (
        <>
          <h3 className="mt-4 text-label text-orv-text2">Written by AI: read these</h3>
          <dl className="mt-1 space-y-3">
            {ai.map((a) => (
              <div key={a.key}>
                <dt className="text-caption text-orv-text2">{a.label}</dt>
                <dd className="whitespace-pre-wrap text-callout">{a.value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      {rest.length ? (
        <>
          <button
            type="button"
            aria-expanded={all}
            className="mt-3 text-callout font-medium text-orv-accent-ink hover:underline"
            onClick={() => setAll(!all)}
          >
            {all ? 'Hide the rest' : `The other ${rest.length} answers`}
          </button>
          {all ? (
            <dl className="mt-2 space-y-2">
              {rest.map((a) => (
                <div key={a.key}>
                  <dt className="text-caption text-orv-text2">
                    {a.label} · {a.from}
                  </dt>
                  <dd className="text-callout break-words">{a.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </>
      ) : null}
      <a
        className="mt-3 inline-block text-callout font-medium text-orv-accent-ink hover:underline"
        href={`${WEB_URL}/apply/${v.id}`}
        target="_blank"
        rel="noreferrer"
      >
        Change an answer in ORVYN
      </a>
    </Card>
  );
}

function Questions({
  v,
  busy,
  run,
}: {
  v: ApplyView;
  busy: string | null;
  run(what: string, f: () => Promise<string | void>): Promise<void>;
}) {
  const [a, setA] = useState<Record<string, string>>({});
  const since = useRef(Date.now());
  const said = Object.entries(a).filter(([, x]) => x.trim());
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run('answer', async () => {
          await get({
            type: 'applyAnswer',
            id: v.id,
            answers: said.map(([key, value]) => ({ key, value })),
            took: Math.min(3600, (Date.now() - since.current) / 1000),
          });
          return 'Saved. It is not asked again.';
        });
      }}
    >
      {v.open.map((q) => (
        <Question key={q.key} q={q} value={a[q.key] ?? ''} onChange={(x) => setA({ ...a, [q.key]: x })} />
      ))}
      <Btn
        main
        type="submit"
        busy={busy === 'answer'}
        className={said.length ? '' : 'pointer-events-none opacity-60'}
      >
        Answer and go on
      </Btn>
    </form>
  );
}

export function Question({
  q,
  value,
  onChange,
}: {
  q: ApplyQuestionView;
  value: string;
  onChange(v: string): void;
}) {
  const picked = value ? value.split(' | ') : [];
  return (
    <div>
      <p className="text-callout font-medium">{q.label}</p>
      <p className="mb-1.5 text-caption font-normal text-orv-text2">{q.why}</p>
      {q.type === 'file' ? (
        <p className={muted}>Add the file in the tab, then press Go on.</p>
      ) : q.type === 'checkbox' ? (
        <label className="flex items-center gap-2 text-callout">
          <input
            type="checkbox"
            checked={value === 'yes'}
            onChange={(e) => onChange(e.target.checked ? 'yes' : '')}
          />{' '}
          I agree
        </label>
      ) : q.type === 'multi' ? (
        q.options.map((o) => (
          <label key={o} className="flex items-center gap-2 py-0.5 text-callout">
            <input
              type="checkbox"
              checked={picked.includes(o)}
              onChange={(e) =>
                onChange((e.target.checked ? [...picked, o] : picked.filter((x) => x !== o)).join(' | '))
              }
            />
            {o}
          </label>
        ))
      ) : q.options.length ? (
        <select
          className={fieldSm}
          aria-label={q.label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose</option>
          {q.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : q.type === 'textarea' ? (
        <textarea
          className={`${field} h-24 py-2`}
          aria-label={q.label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          className={fieldSm}
          aria-label={q.label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
