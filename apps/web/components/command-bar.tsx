'use client';

import { type CandidateKind, type CaptureItem, routeCapture } from '@orvyn/capture';
import type { DropHint } from '@orvyn/contracts';
import { ArrowDownToLine, CornerDownLeft, Mic, Plus, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Answer, AnswerCard, askAssistant } from '@/components/capture/ask';
import { EmptyState, type Tile } from '@/components/capture/empty';
import { type Result, useFind, VaultUnlock } from '@/components/capture/find';
import { BecomesRow, KIND_ICON, KIND_MODULE, ManyList, PreviewCard } from '@/components/capture/preview';
import { type Reading, ReadingCard } from '@/components/capture/reading';
import { Switch, useToast } from '@/components/ui/bits';
import {
  cycleKind,
  highlightRuns,
  isSure,
  KEEP_OPEN_KEY,
  KIND_LABEL,
  type Made,
  makes,
  pickOf,
} from '@/lib/capture';
import { type Edits, useCaptureMaker, useRecent, useRouteContext } from '@/lib/capture-make';
import { cn } from '@/lib/cn';
import { useDropMaybe } from '@/lib/drop';
import { useLibraryMaybe } from '@/lib/library';
import { spring } from '@/lib/motion';
import { useVoice } from '@/lib/voice';

/** What opens the bar with something already in it: files dropped or pasted anywhere, or words. */
export interface CaptureSeed {
  /** changes every time, so the same file twice is read twice */
  n: number;
  files?: File[];
  text?: string;
  hint?: DropHint;
}

const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

/**
 * Capture (spec 0028 §B, web): ⌘K, `C`, the sidebar's Capture or the dock's +. Whatever is typed, said, pasted or
 * dropped is routed by the shared rules (`@orvyn/capture`) and shown exactly as it will be made — a task, a payment,
 * an event, a note, a link, a question or a search — before Enter adds it. Several things at once become a list.
 * Photos, files and voice notes are read in place (Drop) and confirmed here. Questions are answered here.
 */
export function CommandBar({ open, onClose, seed }: { open: boolean; onClose(): void; seed?: CaptureSeed }) {
  const router = useRouter();
  const toast = useToast();
  const ctx = useRouteContext();
  const drop = useDropMaybe();
  const library = useLibraryMaybe();
  const { make, undo, remember } = useCaptureMaker('orb');
  const [recent] = useRecent();

  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Record<string, CandidateKind>>({});
  const [edits, setEdits] = useState<Record<string, Edits>>({});
  const [removed, setRemoved] = useState<string[]>([]);
  const [row, setRow] = useState(0);
  const [sel, setSel] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [keepOpen, setKeepOpen] = useState(true);
  const [reading, setReading] = useState<Reading[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [fileMode, setFileMode] = useState<{ accept: string; capture?: boolean; hint?: DropHint }>({
    accept: '*/*',
  });

  const focus = () => setTimeout(() => input.current?.focus(), 30);
  useEffect(() => {
    setKeepOpen(localStorage.getItem(KEEP_OPEN_KEY) !== '0');
  }, []);

  // ------------------------------------------------------------------ routing
  const typed = text.trim();
  const routed = useMemo(() => (typed ? routeCapture(text, ctx) : { items: [] }), [text, typed, ctx]);
  const items = routed.items.filter((i) => i.candidates.length && !removed.includes(i.text));
  const picks = items.map((i) => pickOf(i, picked[i.text]));
  const single = items.length === 1 ? items[0]! : null;
  const pick = single ? picks[0] : undefined;
  const many = items.length > 1;
  const runs = useMemo(() => highlightRuns(text, items, picks), [text, items, picks]);

  const findQuery = pick?.kind === 'find' ? pick.query : typed.length >= 2 && !many ? typed : '';
  const results = useFind(findQuery, () => setUnlocking(true));
  const shownResults =
    pick?.kind === 'find' || pick?.kind === 'go' ? results.slice(0, 8) : results.slice(0, 4);

  // ------------------------------------------------------------------ voice: words while speaking, or a voice note
  const words = useVoice({ onText: (t) => setText(t) });
  const note = useVoice({ onText: () => undefined, record: true });

  // ------------------------------------------------------------------ open / close
  const reset = useCallback(() => {
    setText('');
    setPicked({});
    setEdits({});
    setRemoved([]);
    setRow(0);
    setSel(-1);
  }, []);
  useEffect(() => {
    if (!open) {
      if (words.listening) void words.stop();
      if (note.listening) void note.stop();
      return;
    }
    reset();
    setUnlocking(false);
    focus();
  }, [open]);

  const readFiles = useCallback(
    async (list: File[], hint?: DropHint) => {
      if (!list.length) return;
      if (!drop) {
        if (!library) return toast({ title: 'Files need Drop or Library', tone: 'danger' });
        for (const f of list) await library.addFile(f);
        return toast({
          title: list.length > 1 ? `${list.length} files kept in Library` : 'Kept in Library',
          tone: 'success',
        });
      }
      for (const f of list) {
        try {
          const id = await drop.dropFile(f, '', { hint, source: 'web' });
          setReading((r) => [
            {
              id,
              name: f.name || 'Pasted picture',
              preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
            },
            ...r,
          ]);
        } catch (e) {
          toast({ title: 'That file couldn’t be read', body: (e as Error).message, tone: 'danger' });
        }
      }
    },
    [drop, library, toast],
  );

  useEffect(() => {
    if (!seed || !open) return;
    if (seed.files?.length) void readFiles(seed.files, seed.hint);
    if (seed.text) setText(seed.text);
  }, [seed?.n, open]);

  // ------------------------------------------------------------------ actions
  const close = () => onClose();
  const after = (andClose: boolean) => {
    reset();
    if (andClose || !keepOpen) close();
    else focus();
  };

  const ask = async (question: string) => {
    const thread = answer?.status === 'done' ? answer.threadId : undefined;
    setAnswer({ question, status: 'thinking', threadId: thread });
    reset();
    focus();
    setAnswer(await askAssistant(question, thread));
  };

  const add = async (andClose = false) => {
    if (busy) return;
    if (sel >= 0 && shownResults[sel]) return run(shownResults[sel]!);
    if (!items.length) return;
    if (single && pick) {
      if (pick.kind === 'ask') return ask(pick.question);
      if (pick.kind === 'go') {
        router.push(pick.path);
        return after(true);
      }
      if (pick.kind === 'find') {
        if (shownResults[0]) return run(shownResults[0]);
        return;
      }
    }
    const list = items
      .map((item, i) => ({ item, pick: picks[i]!, edits: edits[item.text] }))
      .filter((x) => makes(x.pick));
    if (!list.length) return;
    setBusy(true);
    try {
      await make(list);
      after(andClose);
    } catch (e) {
      toast({ title: 'That didn’t save', body: (e as Error).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const dropIt = async () => {
    if (!drop || !typed) return;
    const id = await drop.dropText(typed, { source: 'orb', hint: null });
    remember({
      id,
      entity: 'drop',
      kind: 'drop',
      label: typed.slice(0, 80),
      detail: 'Drop',
      path: '/drop',
      at: Date.now(),
    });
    toast({ title: 'Dropped', body: 'ORVYN will read it and suggest what it is.', tone: 'success' });
    after(false);
  };

  const run = async (r: Result) => {
    if (r.stay) return void r.run();
    close();
    try {
      await r.run();
    } catch {
      toast({ title: 'That didn’t work', tone: 'danger' });
    }
  };

  const onTile = async (t: Tile) => {
    if (t === 'paste') {
      try {
        const clip = await navigator.clipboard.read();
        const got: File[] = [];
        for (const it of clip) {
          const type = it.types.find((x) => x.startsWith('image/'));
          if (type)
            got.push(
              new File([await it.getType(type)], `Pasted ${new Date().toLocaleTimeString()}.png`, { type }),
            );
        }
        if (got.length) return void readFiles(got);
      } catch {
        /* fall back to text */
      }
      const t2 = await navigator.clipboard.readText().catch(() => '');
      if (t2) setText(t2.slice(0, 2000));
      else toast({ title: 'Nothing to paste', body: 'Copy something first, or press Ctrl+V here.' });
      return focus();
    }
    if (t === 'voice') {
      if (note.listening) {
        const blob = await note.stop();
        if (blob && blob.size > 1000 && drop) {
          const said = text.trim();
          const id = await drop.dropVoice(blob, said);
          setReading((r) => [
            { id, name: said ? `“${said.slice(0, 40)}”` : 'Voice note', voice: true },
            ...r,
          ]);
          setText('');
        }
      } else {
        await note.start('');
      }
      return;
    }
    setFileMode(
      t === 'camera'
        ? { accept: 'image/*', capture: true }
        : t === 'photo'
          ? { accept: 'image/*' }
          : t === 'bill'
            ? { accept: 'image/*,application/pdf', hint: 'expense' }
            : { accept: '*/*' },
    );
    setTimeout(() => files.current?.click(), 0);
  };

  const onUndoRecent = (m: Made) => {
    void undo([m]);
    toast({ title: 'Undone', body: m.label });
  };

  // ------------------------------------------------------------------ keys
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (words.listening) return void words.stop();
      return close();
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      return void add(e.metaKey || e.ctrlKey);
    }
    if (e.key === 'Tab' && items.length) {
      e.preventDefault();
      const it = many ? items[Math.min(row, items.length - 1)]! : items[0]!;
      const now = pickOf(it, picked[it.text])!.kind;
      setPicked((p) => ({ ...p, [it.text]: cycleKind(it, now, e.shiftKey ? -1 : 1) }));
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown';
      if (many) {
        e.preventDefault();
        setRow((r) => Math.max(0, Math.min(items.length - 1, r + (down ? 1 : -1))));
      } else if (shownResults.length) {
        e.preventDefault();
        setSel((s) => Math.max(-1, Math.min(shownResults.length - 1, s + (down ? 1 : -1))));
      }
    }
  };

  // ------------------------------------------------------------------ view
  const hasDrop = !!drop;
  const tiles: Tile[] = [
    ...(hasDrop || library ? (['camera', 'photo'] as const) : []),
    ...(hasDrop ? (['bill'] as const) : []),
    ...(hasDrop || library ? (['file'] as const) : []),
    ...(hasDrop ? (['voice'] as const) : []),
    'paste' as const,
  ];
  const PickIcon = pick ? KIND_ICON[pick.kind] : many ? KIND_ICON.task : Plus;
  const makeCount = picks.filter(makes).length;
  const addLabel = many
    ? `Add ${makeCount}`
    : !pick
      ? 'Add'
      : pick.kind === 'ask'
        ? 'Ask'
        : pick.kind === 'find'
          ? 'Open'
          : pick.kind === 'go'
            ? `Open ${pick.label}`
            : pick.kind === 'task'
              ? pick.inbox && !edits[single!.text]?.today
                ? 'Add to Inbox'
                : 'Add to Today'
              : pick.kind === 'note'
                ? 'Keep note'
                : pick.kind === 'link'
                  ? pick.suggested === 'task'
                    ? 'Add task'
                    : 'Keep link'
                  : `Add ${KIND_LABEL[pick.kind].toLowerCase()}`;
  const unsure = !!typed && hasDrop && !many && !!pick && makes(pick) && !isSure(pick);
  const listening = words.listening || note.listening;

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center md:items-start md:px-4 md:pt-[9vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <button
            aria-label="Close"
            tabIndex={-1}
            className="absolute inset-0 bg-orv-scrim"
            onClick={close}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Capture"
            data-testid="capture"
            initial={isPhone() ? { y: 40, opacity: 0 } : { y: -10, scale: 0.985, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={isPhone() ? { y: 30, opacity: 0 } : { y: -6, opacity: 0 }}
            transition={spring.smooth}
            onPaste={(e) => {
              const f = [...e.clipboardData.files];
              if (f.length) {
                e.preventDefault();
                void readFiles(f);
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const f = [...e.dataTransfer.files];
              if (f.length) {
                e.preventDefault();
                void readFiles(f);
              }
            }}
            className="glass-halo relative flex max-h-[calc(100dvh-0.75rem)] w-full flex-col overflow-hidden !rounded-b-none md:max-h-[82vh] md:max-w-[640px] md:!rounded-orv-lg"
          >
            {/* the field: what is typed, the words the rules read marked under it */}
            <div className="flex items-start gap-3 border-b border-orv-line px-4 pb-1 pt-3 md:pt-1">
              <span
                data-module={pick ? KIND_MODULE[pick.kind] : 'core'}
                className={cn(
                  'mt-3 shrink-0',
                  pick || many
                    ? 'tile size-7 !rounded-[9px]'
                    : 'grid size-7 place-items-center text-orv-text2',
                )}
                aria-hidden
              >
                <PickIcon size={pick || many ? 15 : 19} />
              </span>
              <div className="relative min-w-0 flex-1">
                <div
                  ref={mirror}
                  aria-hidden
                  className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words py-3.5 text-[16px] leading-6 text-transparent"
                >
                  {runs.map((r, i) =>
                    r.mark ? (
                      <mark
                        key={i}
                        data-mark={r.mark}
                        className={cn(
                          'rounded-[5px] text-transparent',
                          r.mark === 'amount'
                            ? 'bg-orv-success-soft'
                            : r.mark === 'prefix'
                              ? 'bg-orv-fill'
                              : 'bg-orv-accent-soft',
                        )}
                        style={{
                          boxShadow: `0 0 0 2px var(${r.mark === 'amount' ? '--orv-success-soft' : r.mark === 'prefix' ? '--orv-sunken' : '--orv-accent-soft'})`,
                        }}
                      >
                        {r.text}
                      </mark>
                    ) : (
                      <span key={i}>{r.text}</span>
                    ),
                  )}
                  {'\u200b'}
                </div>
                <textarea
                  ref={input}
                  value={
                    words.listening && words.interim ? `${text}${text ? ' ' : ''}${words.interim}` : text
                  }
                  onChange={(e) => {
                    setText(e.target.value);
                    setSel(-1);
                    setRemoved([]);
                  }}
                  onScroll={(e) => {
                    if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  onKeyDown={onKey}
                  rows={1}
                  maxLength={4000}
                  spellCheck={false}
                  placeholder={
                    listening ? 'Listening…' : 'Add, ask or find — “dentist fri 11”, “paid 240 lunch”'
                  }
                  aria-label="Capture"
                  role="combobox"
                  aria-expanded={shownResults.length > 0}
                  aria-controls="orv-capture-results"
                  aria-activedescendant={
                    sel >= 0 && shownResults[sel] ? `orv-r-${shownResults[sel]!.id}` : undefined
                  }
                  className="relative block max-h-40 w-full resize-none bg-transparent py-3.5 text-[16px] leading-6 outline-none [field-sizing:content] placeholder:text-orv-text3"
                />
              </div>
              {words.supported ? (
                <button
                  type="button"
                  aria-label={words.listening ? 'Stop listening' : 'Speak'}
                  onClick={() => void (words.listening ? words.stop() : words.start(text))}
                  className={cn(
                    'mt-2.5 grid size-9 shrink-0 place-items-center rounded-orv-sm transition-colors',
                    words.listening
                      ? 'bg-orv-danger-soft text-orv-danger'
                      : 'text-orv-text2 hover:bg-orv-fill hover:text-orv-text',
                  )}
                >
                  {words.listening ? <Square size={15} /> : <Mic size={18} />}
                </button>
              ) : null}
              <kbd className="orv-kbd mt-3.5 hidden md:inline-flex">Esc</kbd>
            </div>
            {listening ? (
              <div
                className="flex items-center gap-2 border-b border-orv-line px-4 py-2 text-small text-orv-accent-ink"
                aria-live="polite"
              >
                <span className="flex h-4 items-end gap-0.5" aria-hidden>
                  {[0.6, 1, 0.75, 0.9, 0.5].map((k, i) => (
                    <span
                      key={i}
                      className="w-0.5 rounded-full bg-orv-accent-fill transition-[height]"
                      style={{
                        height: `${Math.max(15, (note.listening ? note.level : words.level) * k * 100)}%`,
                      }}
                    />
                  ))}
                </span>
                {note.listening
                  ? 'Recording a voice note — tap Voice note again to keep it'
                  : 'Listening — your words land in the field'}
              </div>
            ) : null}
            {words.error || note.error ? (
              <p className="border-b border-orv-line px-4 py-2 text-small text-orv-danger">
                {words.error || note.error}
              </p>
            ) : null}

            {unlocking ? (
              <VaultUnlock
                onDone={() => {
                  setUnlocking(false);
                  focus();
                }}
                onCancel={() => {
                  setUnlocking(false);
                  focus();
                }}
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
                <div className="flex flex-col gap-4">
                  {reading.map((r) => (
                    <ReadingCard
                      key={r.id}
                      r={r}
                      onRemove={() => setReading((l) => l.filter((x) => x.id !== r.id))}
                      onDone={(m, title) => {
                        remember(m);
                        setReading((l) => l.filter((x) => x.id !== r.id));
                        toast({ title, body: m.label, tone: 'success' });
                        if (!keepOpen) close();
                      }}
                    />
                  ))}
                  {answer ? (
                    <AnswerCard
                      answer={answer}
                      onChange={setAnswer}
                      onClose={() => setAnswer(null)}
                      onOpen={close}
                    />
                  ) : null}

                  {single && pick ? (
                    <div className="flex flex-col gap-3">
                      <BecomesRow
                        item={single}
                        picked={pick.kind}
                        onPick={(k) => {
                          setPicked((p) => ({ ...p, [single.text]: k }));
                          focus();
                        }}
                      />
                      {pick.kind !== 'find' ? (
                        <PreviewCard
                          item={single}
                          pick={pick}
                          edits={edits[single.text] ?? {}}
                          onEdit={(e) => setEdits((x) => ({ ...x, [single.text]: e }))}
                        />
                      ) : null}
                    </div>
                  ) : many ? (
                    <ManyList
                      items={items}
                      picked={picked}
                      active={row}
                      onActive={setRow}
                      onPick={(it: CaptureItem, k) => setPicked((p) => ({ ...p, [it.text]: k }))}
                      onRemove={(it) => setRemoved((r) => [...r, it.text])}
                    />
                  ) : null}

                  {typed && shownResults.length ? (
                    <ResultList
                      results={shownResults}
                      sel={sel}
                      onHover={setSel}
                      onRun={(r) => void run(r)}
                    />
                  ) : null}

                  {!typed && !reading.length ? (
                    <EmptyState
                      open={open}
                      features={ctx.features}
                      timeZone={ctx.timeZone}
                      tiles={tiles}
                      recent={recent}
                      voiceSupported={note.supported}
                      onTile={(t) => void onTile(t)}
                      onText={(t) => {
                        setText(t);
                        focus();
                      }}
                      onUndo={onUndoRecent}
                      onOpen={(m) => {
                        router.push(m.path);
                        close();
                      }}
                    />
                  ) : null}
                </div>
              </div>
            )}

            {/* the foot: keep open, the keys, and Add */}
            <div className="flex items-center gap-3 border-t border-orv-line bg-orv-sunken/60 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
              <label className="flex shrink-0 items-center gap-2 text-caption text-orv-text2">
                <Switch
                  checked={keepOpen}
                  label="Keep open"
                  onChange={(v: boolean) => {
                    setKeepOpen(v);
                    localStorage.setItem(KEEP_OPEN_KEY, v ? '1' : '0');
                  }}
                />
                Keep open
              </label>
              <span className="hidden min-w-0 flex-1 truncate text-caption text-orv-text3 lg:inline">
                <kbd className="orv-kbd">Enter</kbd> add · <kbd className="orv-kbd">⌘Enter</kbd> add and close
              </span>
              <span className="flex-1 lg:hidden" />
              {unsure ? (
                <button
                  type="button"
                  onClick={() => void dropIt()}
                  title="Not sure? ORVYN reads it and suggests what it is in Drop"
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-orv-md px-3 text-[13px] font-medium text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
                >
                  <ArrowDownToLine size={15} aria-hidden /> Drop it
                </button>
              ) : null}
              <button
                type="button"
                disabled={!items.length || busy}
                onClick={() => void add()}
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-orv-md bg-orv-accent-fill px-3.5 text-[14px] font-semibold text-orv-on-accent transition-[filter] hover:brightness-110 disabled:opacity-40"
              >
                <span className="tabular">{addLabel}</span>
                <CornerDownLeft size={15} aria-hidden className="opacity-70" />
              </button>
            </div>
            <input
              ref={files}
              type="file"
              hidden
              multiple={!fileMode.capture}
              accept={fileMode.accept}
              {...(fileMode.capture ? { capture: 'environment' as const } : {})}
              aria-label="Choose a file"
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = '';
                void readFiles(list, fileMode.hint);
              }}
            />
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function ResultList({
  results,
  sel,
  onHover,
  onRun,
}: {
  results: Result[];
  sel: number;
  onHover(i: number): void;
  onRun(r: Result): void;
}) {
  return (
    <section aria-label="Matches" className="flex flex-col gap-1.5">
      <span className="px-1 text-label uppercase text-orv-text3">Matches</span>
      <ul id="orv-capture-results" role="listbox" aria-label="Matches" className="flex flex-col gap-0.5">
        {results.map((r, i) => (
          <li key={r.id} id={`orv-r-${r.id}`} role="option" aria-selected={i === sel}>
            <button
              type="button"
              tabIndex={-1}
              onMouseEnter={() => onHover(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onRun(r)}
              className={cn(
                'flex h-10 w-full items-center gap-3 rounded-orv-sm px-2.5 text-left text-[14px]',
                i === sel ? 'bg-orv-selected ring-1 ring-inset ring-orv-line' : 'hover:bg-orv-fill',
              )}
            >
              <span className={i === sel ? 'text-orv-accent-ink' : 'text-orv-text2'}>{r.icon}</span>
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="tabular shrink-0 text-caption text-orv-text3">{r.hint ?? r.group}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
