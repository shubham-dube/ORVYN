'use client';

import { CAPTURE_SUGGESTIONS } from '@orvyn/capture';
import {
  ArrowUpRight,
  Camera,
  ClipboardPaste,
  FileUp,
  Image as ImageIcon,
  Mic,
  Receipt,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { clipboardChip, type ClipChip, type Made } from '@/lib/capture';
import { cn } from '@/lib/cn';
import { KIND_ICON, KIND_MODULE } from './preview';

export type Tile = 'camera' | 'photo' | 'bill' | 'file' | 'voice' | 'paste';
const TILES: { id: Tile; label: string; icon: LucideIcon; phoneOnly?: boolean }[] = [
  { id: 'camera', label: 'Camera', icon: Camera, phoneOnly: true },
  { id: 'photo', label: 'Photo', icon: ImageIcon },
  { id: 'bill', label: 'Scan bill', icon: Receipt },
  { id: 'file', label: 'File', icon: FileUp },
  { id: 'voice', label: 'Voice note', icon: Mic },
  { id: 'paste', label: 'Paste', icon: ClipboardPaste },
];

/**
 * The clipboard, read only when the browser already allows it (no prompt just for opening the bar), and offered only
 * as a link or an amount — never a code (spec 0028 §B5).
 */
function useClipboardChip(open: boolean): ClipChip | null {
  const [chip, setChip] = useState<ClipChip | null>(null);
  useEffect(() => {
    if (!open) return;
    let off = false;
    void (async () => {
      try {
        const p = await navigator.permissions?.query({ name: 'clipboard-read' as PermissionName });
        if (p?.state !== 'granted') return;
        const t = await navigator.clipboard.readText();
        if (!off) setChip(clipboardChip(t));
      } catch {
        /* not allowed here: no chip */
      }
    })();
    return () => {
      off = true;
    };
  }, [open]);
  return chip;
}

function Section({ label, children, aside }: { label: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-label uppercase text-orv-text3">{label}</span>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The empty bar (spec 0028 §B5): media tiles, the clipboard, suggestions for the time of day, and Just captured. */
export function EmptyState({
  open,
  features,
  timeZone,
  tiles,
  recent,
  voiceSupported,
  onTile,
  onText,
  onUndo,
  onOpen,
}: {
  open: boolean;
  features: readonly string[];
  timeZone: string;
  /** which tiles this person can use */
  tiles: Tile[];
  recent: Made[];
  voiceSupported: boolean;
  onTile(t: Tile): void;
  onText(t: string): void;
  onUndo(m: Made): void;
  onOpen(m: Made): void;
}) {
  const clip = useClipboardChip(open);
  const [now] = useState(() => new Date());
  const suggestions = CAPTURE_SUGGESTIONS(now, timeZone, features);
  const shown = TILES.filter((t) => tiles.includes(t.id) && (t.id !== 'voice' || voiceSupported));
  return (
    <div className="flex flex-col gap-5">
      {shown.length ? (
        <div className="grid grid-cols-3 gap-2 md:grid-cols-5" role="group" aria-label="Capture from">
          {shown.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTile(t.id)}
              className={cn(
                'group flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-orv-md border border-orv-line bg-orv-raised text-[12.5px] font-medium text-orv-text transition-colors duration-[120ms] hover:border-orv-line-strong hover:bg-orv-surface',
                t.phoneOnly && 'md:hidden',
              )}
            >
              <t.icon
                size={19}
                strokeWidth={1.75}
                className="text-orv-text2 transition-colors group-hover:text-orv-accent-ink"
                aria-hidden
              />
              {t.label}
            </button>
          ))}
        </div>
      ) : null}

      {clip ? (
        <button
          type="button"
          onClick={() => onText(clip.text)}
          className="inline-flex h-9 w-fit items-center gap-2 rounded-orv-md border border-dashed border-orv-line-strong px-3 text-[13px] font-medium text-orv-text hover:border-orv-accent-fill"
        >
          <ClipboardPaste size={15} className="text-orv-accent-ink" aria-hidden />
          <span className="tabular">{clip.label}</span>
        </button>
      ) : null}

      {suggestions.length ? (
        <Section label="Try">
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => {
              const Icon = KIND_ICON[s.kind];
              return (
                <button
                  key={s.text}
                  type="button"
                  onClick={() => onText(s.text)}
                  className="inline-flex h-8 items-center gap-2 rounded-orv-md border border-orv-line bg-orv-surface px-2.5 text-[13px] text-orv-text transition-colors hover:border-orv-line-strong"
                >
                  <Icon size={14} className="text-orv-text2" aria-hidden />
                  {s.text}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      {recent.length ? (
        <Section label="Just captured">
          <ul className="card flex flex-col divide-y divide-orv-line overflow-hidden">
            {recent.map((m) => {
              const Icon = m.kind === 'drop' ? ArrowUpRight : KIND_ICON[m.kind];
              return (
                <li key={m.id} className="flex h-12 items-center gap-2.5 pl-3 pr-1.5">
                  <span
                    data-module={m.kind === 'drop' ? 'drop' : KIND_MODULE[m.kind]}
                    className="tile size-7 shrink-0 !rounded-[9px]"
                  >
                    <Icon size={14} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{m.label}</span>
                  <span className="tabular hidden shrink-0 text-caption text-orv-text2 sm:inline">
                    {m.detail}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUndo(m)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-orv-sm px-2 text-caption font-semibold text-orv-text2 hover:bg-orv-fill hover:text-orv-text"
                  >
                    <Undo2 size={13} aria-hidden /> Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpen(m)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-orv-sm px-2 text-caption font-semibold text-orv-accent-ink hover:bg-orv-accent-soft"
                  >
                    Open
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
