'use client';

import type { AssistantMessageView, AssistantProposalView } from '@orvyn/contracts';
import {
  ArrowUpRight,
  CalendarPlus,
  Check,
  CheckCircle2,
  FileText,
  ListPlus,
  MoveRight,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, useToast } from '@/components/ui/bits';
import { LoadingMark } from '@/components/ui/capture';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

export interface Answer {
  question: string;
  status: 'thinking' | 'done' | 'error';
  threadId?: string;
  message?: AssistantMessageView;
  error?: string;
}

const ICON: Record<string, typeof Check> = {
  create_task: ListPlus,
  move_task: MoveRight,
  complete_task: CheckCircle2,
  create_event: CalendarPlus,
  add_expense: Wallet,
  save_note: FileText,
};

/** Asks the Assistant (`POST /assistant/ask`); a follow-up continues the same conversation. */
export async function askAssistant(question: string, threadId?: string): Promise<Answer> {
  try {
    const r = await api<{ threadId: string; messages: AssistantMessageView[] }>('/assistant/ask', {
      method: 'POST',
      body: { text: question, ...(threadId ? { threadId } : {}) },
    });
    const message = [...r.messages].reverse().find((m) => m.role === 'assistant');
    return { question, status: 'done', threadId: r.threadId, message };
  } catch (e) {
    return {
      question,
      status: 'error',
      threadId,
      error: e instanceof ApiError ? e.message : 'The Assistant didn’t answer. Try again.',
    };
  }
}

/**
 * Ask in place (spec 0028 §E): the answer shows inside the bar, anything it would change is a card confirmed here (AI
 * never acts silently, AGENTS.md rule 4), and the conversation continues in the Assistant.
 */
export function AnswerCard({
  answer,
  onChange,
  onClose,
  onOpen,
}: {
  answer: Answer;
  onChange(a: Answer): void;
  onClose(): void;
  onOpen(): void;
}) {
  const toast = useToast();
  const m = answer.message;
  const decide = async (p: AssistantProposalView, confirm: boolean) => {
    if (!m) return;
    const r = await api<AssistantMessageView>(
      `/assistant/messages/${m.id}/proposals/${p.index}/${confirm ? 'confirm' : 'dismiss'}`,
      { method: 'POST' },
    ).catch(() => null);
    if (!r) return toast({ title: 'That didn’t work', tone: 'danger' });
    onChange({ ...answer, message: r });
    const now = r.proposals[p.index];
    if (confirm && now?.status === 'done') toast({ title: 'Done', body: now.summary, tone: 'success' });
    if (now?.status === 'failed')
      toast({ title: 'That didn’t work', body: now.problem ?? undefined, tone: 'danger' });
  };
  return (
    <section aria-label="Answer" aria-live="polite" className="card flex flex-col gap-3 p-4">
      <header className="flex items-start gap-2.5">
        <span data-module="assistant" className="tile size-7 shrink-0 !rounded-[9px]">
          <Sparkles size={14} aria-hidden />
        </span>
        <p className="min-w-0 flex-1 pt-1 text-[13px] font-medium text-orv-text2">{answer.question}</p>
        <button
          type="button"
          aria-label="Close the answer"
          onClick={onClose}
          className="grid size-7 shrink-0 place-items-center rounded-orv-sm text-orv-text3 hover:bg-orv-fill hover:text-orv-text"
        >
          <X size={15} />
        </button>
      </header>
      {answer.status === 'thinking' ? (
        <div className="flex flex-col gap-2 pl-[38px]">
          <p className="flex items-center gap-2.5 text-small text-orv-text2">
            <LoadingMark size={18} label="Thinking" /> Looking through your things…
          </p>
          <span className="skeleton block h-3 w-4/5" aria-hidden />
          <span className="skeleton block h-3 w-3/5" aria-hidden />
        </div>
      ) : answer.status === 'error' ? (
        <p className="pl-[38px] text-small text-orv-danger">{answer.error}</p>
      ) : (
        <div className="flex flex-col gap-2.5 pl-[38px]">
          <p
            className={cn('whitespace-pre-wrap text-[15px] leading-relaxed', m?.paused && 'text-orv-warning')}
          >
            {m?.text || 'No answer came back.'}
          </p>
          {m?.proposals.map((p) => (
            <Proposal key={p.index} p={p} onDecide={(c) => decide(p, c)} />
          ))}
          {m?.sources.length ? (
            <div className="flex flex-wrap gap-1">
              {m.sources.map((s) => (
                <span key={s} className="rounded-full bg-orv-fill px-2 py-0.5 text-[11px] text-orv-text2">
                  {s}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {answer.threadId ? (
        <div className="flex items-center gap-2 pl-[38px] text-caption text-orv-text3">
          <span className="flex-1">Type a follow-up to keep going here.</span>
          <Link
            href={`/assistant?thread=${answer.threadId}`}
            onClick={onOpen}
            className="inline-flex h-7 items-center gap-1 rounded-orv-sm px-2 font-semibold text-orv-accent-ink hover:bg-orv-accent-soft"
          >
            Open in Assistant <ArrowUpRight size={13} aria-hidden />
          </Link>
        </div>
      ) : null}
    </section>
  );
}

function Proposal({ p, onDecide }: { p: AssistantProposalView; onDecide(confirm: boolean): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const Icon = ICON[p.proposal.type] ?? Check;
  const run = async (c: boolean) => {
    setBusy(true);
    try {
      await onDecide(c);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      data-testid="proposal"
      className={cn(
        'flex items-center gap-3 rounded-orv-md border border-orv-line bg-orv-raised p-2.5',
        p.status === 'dismissed' && 'opacity-50',
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-orv-sm bg-orv-accent-soft text-orv-accent-ink">
        <Icon size={15} aria-hidden />
      </span>
      <p className="min-w-0 flex-1 text-[13.5px] font-medium">{p.summary}</p>
      {p.status === 'open' ? (
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            aria-label={`Not now: ${p.summary}`}
            disabled={busy}
            onClick={() => void run(false)}
            className="grid size-8 place-items-center rounded-orv-sm text-orv-text2 hover:bg-orv-fill"
          >
            <X size={15} />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(true)}
            className="flex h-8 items-center gap-1 rounded-orv-sm bg-orv-accent-fill px-3 text-[13px] font-semibold text-orv-on-accent disabled:opacity-60"
          >
            <Check size={14} /> Confirm
          </button>
        </div>
      ) : p.status === 'done' ? (
        <Badge tone="success">done</Badge>
      ) : p.status === 'failed' ? (
        <Badge tone="danger">{p.problem ?? 'failed'}</Badge>
      ) : (
        <Badge>dismissed</Badge>
      )}
    </div>
  );
}
