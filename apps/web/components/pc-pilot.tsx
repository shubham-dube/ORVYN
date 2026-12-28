'use client';

import { Check, Loader, Mic, Play, Send, Square, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { PcPicture, PilotMark } from '@/components/pc-picture';
import { Badge, Glass } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import type { PcLink, PcPilot } from '@/lib/pc';
import { useVoice } from '@/lib/voice';

const WORDS: Record<PcPilot['status'], string> = {
  idle: 'Ready',
  thinking: 'Thinking…',
  working: 'Working…',
  paused: 'Paused',
  allow: 'Needs your yes',
  asking: 'Has a question',
  done: 'Done',
  failed: 'Not done',
  stopped: 'Stopped',
};
const BUSY: PcPilot['status'][] = ['thinking', 'working', 'paused', 'allow', 'asking'];

/** Pilot from here (spec 0039): say or write a wish; the PC does it, and asks before what can't be undone. */
export function PilotPanel({ link, view }: { link: PcLink; view: PcPilot | null }) {
  const [text, setText] = useState('');
  const voice = useVoice({ onText: setText });
  const live = link.remote.live;
  useEffect(() => () => link.live(false), [link]); // nothing streams unseen

  if (!view) return <p className="text-small text-orv-text2">Asking the PC…</p>;
  const busy = BUSY.includes(view.status);
  const asking = view.status === 'asking';
  const noKey = view.keys.length === 0;

  const go = (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || link.status !== 'open') return;
    if (voice.listening) void voice.stop();
    link.pilotAsk(asking ? { do: 'say', text: words } : { do: 'start', wish: words });
    setText('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <Glass className="flex flex-col gap-3 p-4">
        {!busy || asking ? (
          <form onSubmit={go}>
            <Field
              label={asking ? 'Your answer' : 'What should the PC do?'}
              error={voice.error}
              hint={
                noKey
                  ? 'No AI key on the PC yet: only simple things like “open notepad” work. Add one there: tray icon → Pilot.'
                  : voice.interim || undefined
              }
            >
              {(id) => (
                <div className="flex gap-2">
                  <Input
                    id={id}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={asking ? '' : 'open Chrome and find the cheapest flight to Goa'}
                    autoComplete="off"
                  />
                  {voice.supported ? (
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={voice.listening ? 'Stop listening' : 'Speak'}
                      aria-pressed={voice.listening}
                      onClick={() => void (voice.listening ? voice.stop() : voice.start(text))}
                    >
                      {voice.listening ? <Square size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
                    </Button>
                  ) : null}
                  <Button type="submit" variant="primary" disabled={!text.trim()}>
                    <Send size={16} aria-hidden /> {asking ? 'Answer' : 'Go'}
                  </Button>
                </div>
              )}
            </Field>
          </form>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            tone={
              view.status === 'done'
                ? 'success'
                : view.status === 'failed'
                  ? 'danger'
                  : view.status === 'allow' || asking
                    ? 'warning'
                    : 'neutral'
            }
          >
            {WORDS[view.status]}
          </Badge>
          <span className="min-w-0 flex-1 truncate font-semibold">{view.wish}</span>
          <span className="text-small text-orv-text2">
            ${view.spent.toFixed(2)} of ${view.cap.toFixed(2)} today
          </span>
        </div>
        {view.say ? (
          <p role="status" className="whitespace-pre-wrap">
            {view.say}
          </p>
        ) : null}
        {busy ? (
          <div className="flex flex-wrap gap-2">
            {view.status === 'allow' ? (
              <>
                <Button variant="primary" onClick={() => link.pilotAsk({ do: 'yes', n: view.steps.length })}>
                  Allow once
                </Button>
                <Button variant="ghost" onClick={() => link.pilotAsk({ do: 'no' })}>
                  Don’t
                </Button>
              </>
            ) : null}
            {view.status === 'paused' ? (
              <Button variant="primary" onClick={() => link.pilotAsk({ do: 'continue' })}>
                Continue
              </Button>
            ) : null}
            <Button variant="danger" onClick={() => link.pilotAsk({ do: 'stop' })}>
              <Square size={14} aria-hidden /> Stop
            </Button>
          </div>
        ) : null}
        {view.skill && !busy ? (
          <p className="flex flex-wrap items-center gap-2 text-small text-orv-text2">
            Done from memory, without AI.
            <Button size="sm" variant="ghost" onClick={() => link.pilotAsk({ do: 'wrong' })}>
              Not right: ask the AI
            </Button>
          </p>
        ) : null}
        {view.steps.length ? (
          <ol aria-label="Steps" className="flex max-h-64 flex-col gap-1 overflow-y-auto">
            {view.steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-small">
                {s.ok === null ? (
                  <Loader size={14} aria-label="Now" className="mt-0.5 shrink-0 text-orv-text2" />
                ) : s.ok ? (
                  <Check size={14} aria-label="Done" className="mt-0.5 shrink-0 text-orv-success" />
                ) : (
                  <X size={14} aria-label="Didn’t work" className="mt-0.5 shrink-0 text-orv-danger" />
                )}
                <span className="min-w-0 break-words">{s.text}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </Glass>
      {view.later?.length ? (
        <Glass className="flex flex-col gap-2 p-4">
          <h3 className="font-semibold">Later</h3>
          <ul className="flex flex-col gap-1">
            {view.later.map((l) => (
              <li key={l.id} className="flex items-center gap-2 text-small">
                <span className="min-w-0 flex-1 break-words">
                  {l.wish} <span className="text-orv-text2">{l.when}</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove: ${l.wish}`}
                  onClick={() => link.pilotAsk({ do: 'drop', id: l.id })}
                >
                  <X size={14} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </Glass>
      ) : null}
      <Button size="sm" variant="ghost" className="self-start" onClick={() => link.live(!live)}>
        {live ? <Square size={14} aria-hidden /> : <Play size={14} aria-hidden />}
        {live ? 'Stop watching' : 'Watch the screen'}
      </Button>
      {live ? (
        <div className="relative shrink-0 overflow-hidden rounded-orv-md border border-orv-line">
          <PcPicture deck={link.remote} className="block w-full" />
          <PilotMark view={view} area={link.remote.area} />
        </div>
      ) : null}
    </div>
  );
}
