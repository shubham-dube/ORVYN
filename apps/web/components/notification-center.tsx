'use client';

import { BellOff, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { Empty, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/logo';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';
import { fill, onFill, SPACES, type Space } from '@/lib/spaces';
import { useNotifications } from '@/lib/notifications';

/** Which space a notification belongs to (its colour and icon). */
function spaceFor(module: string): Space | null {
  return SPACES.find((s) => s.notify?.includes(module)) ?? null;
}

function ago(iso: string, now: number): string {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d` : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Right-hand panel: what needs you first (unread, or carrying a choice), then earlier; filter by place. */
export function NotificationCenter({ open, onClose }: { open: boolean; onClose(): void }) {
  const n = useNotifications();
  const router = useRouter();
  const toast = useToast();
  const [filter, setFilter] = useState<string>('all');
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  const now = Date.now();
  const places = [...new Set(n.items.map((i) => spaceFor(i.module)?.key).filter((k): k is string => !!k))];
  const shown = n.items.filter((i) => filter === 'all' || spaceFor(i.module)?.key === filter);
  const needs = shown.filter((i) => !i.readAt || i.actions.some((a) => !a.open));
  const earlier = shown.filter((i) => !needs.includes(i));

  const row = (item: (typeof n.items)[number]) => {
    const sp = spaceFor(item.module);
    const Icon = sp?.icon;
    return (
      <motion.li
        key={item.id}
        layout
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, x: 60 }}
        transition={spring.smooth}
        className="group relative flex flex-wrap gap-3 border-b border-orv-hairline px-4 py-3 last:border-b-0"
      >
        <span
          aria-hidden
          className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-orv-sm"
          style={sp ? { background: fill(sp.module), color: onFill(sp.module) } : undefined}
        >
          {Icon ? <Icon size={16} /> : <Logo size={32} />}
        </span>
        <button
          className="min-w-0 flex-1 text-left"
          onClick={() => {
            void n.markRead(item.id);
            if (item.url) {
              onClose();
              // a pull request, an IPO’s registrar…
              if (/^https?:/.test(item.url)) window.open(item.url, '_blank', 'noopener');
              else router.push(item.url);
            }
          }}
        >
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 text-[14px] font-semibold leading-snug">{item.title}</span>
            <span className="shrink-0 text-[11.5px] text-orv-faint">{ago(item.createdAt, now)}</span>
          </span>
          {item.body ? (
            <span className="mt-0.5 block text-[13px] leading-snug text-orv-muted">{item.body}</span>
          ) : null}
        </button>
        {!item.readAt ? (
          <span
            aria-label="Unread"
            className="absolute left-[38px] top-2.5 size-2.5 rounded-[3px] border-2 border-orv-card bg-[var(--orv-ipo-fill)]"
          />
        ) : null}
        <button
          aria-label={`Dismiss ${item.title}`}
          onClick={() => void n.dismiss(item.id)}
          className="grid size-7 shrink-0 place-items-center rounded-orv-sm text-orv-faint opacity-60 hover:bg-orv-chip hover:text-orv-text group-hover:opacity-100"
        >
          <X size={15} />
        </button>
        {item.actions.some((a) => !a.open && !a.reply) ? (
          <div
            className="flex basis-full flex-wrap gap-1.5 pl-11"
            role="group"
            aria-label={`Actions for ${item.title}`}
          >
            {item.actions
              .filter((a) => !a.open && !a.reply)
              .map((a, i) => (
                <Button
                  key={a.id}
                  size="sm"
                  variant={i === 0 ? 'primary' : 'secondary'}
                  onClick={() =>
                    void n
                      .act(item.id, a.id)
                      .catch(() => toast({ title: 'That didn’t work', tone: 'danger' }))
                  }
                >
                  {a.label}
                </Button>
              ))}
          </div>
        ) : null}
        {item.actions
          .filter((a) => a.reply)
          .map((a) => (
            <ReplyBox
              key={a.id}
              label={`${a.label} to ${item.title}`}
              placeholder={a.reply!.placeholder}
              onSend={(text) => n.act(item.id, a.id, text)}
            />
          ))}
      </motion.li>
    );
  };

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[60]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <button
            aria-label="Close notifications"
            className="absolute inset-0 bg-orv-scrim"
            onClick={onClose}
          />
          <motion.aside
            aria-label="Notifications"
            initial={{ x: 60, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 60, opacity: 0 }}
            transition={spring.smooth}
            className="absolute inset-y-0 right-0 flex w-[min(420px,100vw)] flex-col border-l border-orv-edge bg-orv-card shadow-[var(--orv-shadow-big)]"
          >
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-orv-hairline pl-4 pr-2 pt-[env(safe-area-inset-top)]">
              <h2 className="flex-1 text-[15px] font-semibold">Notifications</h2>
              {n.items.length ? (
                <Button size="sm" variant="ghost" onClick={() => void n.dismissAll()}>
                  Clear all
                </Button>
              ) : null}
              <button
                aria-label="Close"
                onClick={onClose}
                className="grid size-8 place-items-center rounded-orv-sm text-orv-muted hover:bg-orv-chip"
              >
                <X size={17} />
              </button>
            </div>
            {places.length > 1 ? (
              <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-orv-hairline px-3 py-2">
                {['all', ...places].map((k) => {
                  const sp = SPACES.find((s) => s.key === k);
                  const on = filter === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFilter(k)}
                      className={cn(
                        'flex h-7 shrink-0 items-center gap-1.5 rounded-orv-sm px-2.5 text-[12.5px] font-semibold',
                        on ? 'bg-orv-ink text-orv-ink-on' : 'bg-orv-chip text-orv-muted hover:text-orv-text',
                      )}
                    >
                      {sp ? (
                        <span
                          aria-hidden
                          className="size-2 rounded-[3px]"
                          style={{ background: fill(sp.module) }}
                        />
                      ) : null}
                      {sp ? sp.label.replace('IPO desk', 'IPO') : 'All'}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
              {needs.length ? (
                <>
                  <p className="px-4 pb-1 pt-3 text-[11.5px] font-semibold text-orv-faint">Needs you</p>
                  <ul>
                    <AnimatePresence initial={false}>{needs.map(row)}</AnimatePresence>
                  </ul>
                </>
              ) : null}
              {earlier.length ? (
                <>
                  <p className="px-4 pb-1 pt-4 text-[11.5px] font-semibold text-orv-faint">Earlier</p>
                  <ul>
                    <AnimatePresence initial={false}>{earlier.map(row)}</AnimatePresence>
                  </ul>
                </>
              ) : null}
              {!shown.length ? (
                <Empty title="All quiet">
                  <span className="inline-flex items-center gap-1">
                    <BellOff size={14} /> Nothing needs you right now.
                  </span>
                </Empty>
              ) : null}
            </div>
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** A short typed answer to a notification ("food", "split 3", "not mine"); Enter sends. */
function ReplyBox({
  label,
  placeholder,
  onSend,
}: {
  label: string;
  placeholder: string;
  onSend(text: string): Promise<void>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSend(text.trim());
      setText('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex basis-full items-center gap-1.5 pl-11"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        maxLength={200}
        className="field-ring h-8 min-w-0 flex-1 rounded-orv-sm px-2.5 text-[14px] outline-none placeholder:text-orv-faint"
      />
      <Button
        size="sm"
        variant="primary"
        type="submit"
        loading={busy}
        disabled={!text.trim()}
        aria-label="Send reply"
      >
        <Send size={14} />
      </Button>
    </form>
  );
}
