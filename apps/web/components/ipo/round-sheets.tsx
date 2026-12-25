'use client';

/** The sheets of a round (spec 0018, 0035 §2–§5): messages, a sale, settling, and a person's PAN and number. */
import { formatMoney } from '@orvyn/contracts';
import { Check, MessageCircle, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Partner } from '@/components/pool';
import { Badge, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { type CheckView, MESSAGE_WORD, type MessageKind, preview, type Stage } from '@/lib/pool-roster';

/** One person's application in a round, as the API sends it. */
export interface RoundApp {
  id: string;
  partner: { id: string; name: string; upi: string; phone: string };
  category: string;
  lots: number;
  amountMinor: number;
  status: string;
  stage: Stage;
  canUndo: boolean;
  reportedBy: string;
  allottedLots: number | null;
  soldPrice: number | null;
  holdsMinor: number;
  fundedMinor: number;
  needMinor: number;
  suggestion: { sourceId: string; source: string; feeMinor: number } | null;
  gainMinor: number | null;
  shareMinor: number | null;
  backMinor: number | null;
  /** spec 0035 §5 */
  applicationNo: string | null;
  check: CheckView | null;
}
interface Message {
  partnerId: string;
  name: string;
  phone: string;
  text: string;
  url: string;
  /** Ask and tell: which message this is */
  kind?: MessageKind;
}
const m = (x: number) => formatMoney(x);

/** One tap per chat: browsers open one window per click, so the queue walks you through them. */
export function QueueSheet({
  roundId,
  kind,
  ids,
  onKind,
  onClose,
}: {
  roundId: string;
  /** 'tell': Ask and tell (spec 0035 §2), Apply now for whoever will apply and Ask for the rest */
  kind: MessageKind | 'tell';
  ids: string[];
  onKind(k: MessageKind): void;
  onClose(): void;
}) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  useEffect(() => {
    setMsgs(null);
    setSent(new Set());
    void (
      kind === 'tell'
        ? api<Message[]>(`/ipo/pool/rounds/${roundId}/ask`, { method: 'POST' })
        : api<Message[]>(`/ipo/pool/rounds/${roundId}/messages`, {
            method: 'POST',
            body: { partnerIds: ids, kind },
          })
    ).then(setMsgs, () => setMsgs([]));
  }, [roundId, ids, kind]);
  const next = msgs?.find((x) => !sent.has(x.partnerId));
  return (
    <Sheet
      open
      onClose={onClose}
      title={
        kind === 'tell' ? 'Ask and tell' : `WhatsApp ${ids.length} ${ids.length === 1 ? 'person' : 'people'}`
      }
      subtitle="Each one opens their chat with the message ready. Send it, come back, tap the next."
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {kind === 'tell' ? null : (
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(MESSAGE_WORD) as MessageKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onKind(k)}
                className={cn(
                  'h-8 rounded-full border px-3 text-[12.5px]',
                  k === kind
                    ? 'border-orv-accent font-medium text-orv-accent'
                    : 'border-orv-line text-orv-text2',
                )}
              >
                {MESSAGE_WORD[k]}
              </button>
            ))}
          </div>
        )}
        {msgs === null ? (
          <p className="text-small text-orv-text2">Writing the messages…</p>
        ) : (
          msgs.map((x) => (
            <div
              key={x.partnerId}
              className={cn(
                'flex flex-col gap-2 rounded-orv-md border p-3',
                next?.partnerId === x.partnerId ? 'border-orv-accent' : 'border-orv-line',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[14px] font-semibold">
                  {x.name}
                  {x.kind ? (
                    <span className="ml-2 text-[12px] font-normal text-orv-text2">
                      {x.kind === 'apply' ? 'Apply now' : 'Ask'}
                    </span>
                  ) : null}
                </span>
                {sent.has(x.partnerId) ? (
                  <Badge tone="success">
                    <Check size={11} /> opened
                  </Badge>
                ) : (
                  <Button
                    size="sm"
                    variant={next?.partnerId === x.partnerId ? 'primary' : 'ghost'}
                    onClick={() => {
                      window.open(x.url, '_blank', 'noopener');
                      setSent(new Set([...sent, x.partnerId]));
                    }}
                  >
                    <MessageCircle size={13} /> Open chat
                  </Button>
                )}
              </div>
              <p className="whitespace-pre-wrap text-[12.5px] text-orv-text2">{x.text}</p>
            </div>
          ))
        )}
      </div>
    </Sheet>
  );
}

/** The messages in my own words, with a live preview (spec 0018 D). */
export function TemplatesSheet({
  r,
  sample = 'Ravi',
  onClose,
}: {
  r?: {
    issue: { name: string; priceMax: number | null; lotSize: number | null; gmp: number | null };
    closesAt: string | null;
  };
  sample?: string;
  onClose(): void;
}) {
  const toast = useToast();
  const [t, setT] = useState<{
    templates: Record<MessageKind, string>;
    defaults: Record<MessageKind, string>;
    custom: MessageKind[];
    placeholders: string[];
  } | null>(null);
  const [kind, setKind] = useState<MessageKind>('ask');
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    void api<NonNullable<typeof t>>('/ipo/pool/templates').then((x) => {
      setT(x);
      setDraft(x.templates);
    });
  }, []);
  const lots = 1;
  const amount =
    r?.issue.priceMax && r.issue.lotSize
      ? m(Math.round(r.issue.priceMax * r.issue.lotSize * 100))
      : '₹14,850';
  const sampleVars: Record<string, string> = {
    name: sample.split(' ')[0] ?? sample,
    ipo: r?.issue.name ?? 'Nexa Mobility',
    lots: String(lots),
    amount,
    closes: r?.closesAt ?? 'Thu 26 Dec, 5 pm',
    link: 'https://orvyn.app/p/…',
    upi: 'ravi@okaxis',
    gmp: r?.issue.gmp != null ? `₹${r.issue.gmp}` : '₹62',
    back: '₹17,357',
    missedLast: '',
  };
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title="WhatsApp messages"
      subtitle="Write them your way. The {placeholders} fill in for each person."
      footer={
        <Button
          variant="primary"
          disabled={!t}
          onClick={async () => {
            try {
              const body = Object.fromEntries(
                (Object.keys(MESSAGE_WORD) as MessageKind[]).map((k) => [k, draft[k] ?? null]),
              );
              setT(await api('/ipo/pool/templates', { method: 'PUT', body }));
              toast({ title: 'Saved — your words from now on', tone: 'success' });
              onClose();
            } catch (e) {
              toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save', tone: 'danger' });
            }
          }}
        >
          Save
        </Button>
      }
    >
      {!t ? (
        <p className="text-small text-orv-text2">Loading…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1.5" role="tablist">
            {(Object.keys(MESSAGE_WORD) as MessageKind[]).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={k === kind}
                onClick={() => setKind(k)}
                className={cn(
                  'h-8 rounded-full border px-3 text-[12.5px]',
                  k === kind
                    ? 'border-orv-accent font-medium text-orv-accent'
                    : 'border-orv-line text-orv-text2',
                )}
              >
                {MESSAGE_WORD[k]}
                {draft[k] !== t.defaults[k] ? ' •' : ''}
              </button>
            ))}
          </div>
          <textarea
            aria-label={`The “${MESSAGE_WORD[kind]}” message`}
            className="min-h-32 rounded-orv-md border border-orv-line bg-transparent p-3 text-[14px] outline-none focus:border-orv-accent"
            value={draft[kind] ?? ''}
            onChange={(e) => setDraft({ ...draft, [kind]: e.target.value })}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {t.placeholders.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDraft({ ...draft, [kind]: `${draft[kind] ?? ''}{${p}}` })}
                className="h-7 rounded-full bg-orv-fill px-2.5 font-mono text-[11.5px] text-orv-text2 hover:text-orv-text"
              >
                {`{${p}}`}
              </button>
            ))}
            <div className="flex-1" />
            {draft[kind] !== t.defaults[kind] ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDraft({ ...draft, [kind]: t.defaults[kind] })}
              >
                <RotateCcw size={13} /> ORVYN’s words
              </Button>
            ) : null}
          </div>
          <div className="rounded-orv-md bg-orv-success-soft p-3">
            <p className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-orv-text2">
              Preview · to {sampleVars.name}
            </p>
            <p className="whitespace-pre-wrap text-[14px]">{preview(draft[kind] ?? '', sampleVars)}</p>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export function SaleSheet({
  app,
  suggested,
  onClose,
  onSave,
}: {
  app: { partner: { name: string } };
  suggested: number | null;
  onClose(): void;
  onSave(price: number, costs: number): Promise<void>;
}) {
  const [price, setPrice] = useState(suggested ? String(suggested) : '');
  const [costs, setCosts] = useState('20');
  return (
    <Sheet
      open
      onClose={onClose}
      title={`${app.partner.name} sold`}
      subtitle="The price per share, and the broker’s charges."
      footer={
        <Button
          variant="primary"
          disabled={!Number(price)}
          onClick={() => void onSave(Number(price), Number(costs) || 0)}
        >
          Save
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Sold at (₹ a share)">
          {(id) => (
            <Input
              id={id}
              inputMode="decimal"
              autoFocus
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          )}
        </Field>
        <Field label="Charges (₹)">
          {(id) => (
            <Input id={id} inputMode="decimal" value={costs} onChange={(e) => setCosts(e.target.value)} />
          )}
        </Field>
      </div>
    </Sheet>
  );
}

export function SettleSheet({
  app,
  onClose,
  onDone,
}: {
  app: RoundApp;
  onClose(): void;
  onDone(): Promise<void>;
}) {
  const toast = useToast();
  const full = (app.backMinor ?? 0) / 100;
  const profitOnly = Math.max(0, ((app.gainMinor ?? 0) - (app.shareMinor ?? 0)) / 100);
  const [keep, setKeep] = useState(false);
  const [amount, setAmount] = useState(String(full));
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Settle with ${app.partner.name}`}
      subtitle={`They keep ${m(app.shareMinor ?? 0)}. Everything is recorded in the ledger.`}
      footer={
        <Button
          variant="primary"
          onClick={async () => {
            try {
              await api(`/ipo/pool/applications/${app.id}/settle`, {
                method: 'POST',
                body: { returned: Number(amount) || 0 },
              });
              toast({ title: 'Settled', tone: 'success' });
              await onDone();
            } catch (e) {
              toast({ title: e instanceof ApiError ? e.message : 'Couldn’t settle', tone: 'danger' });
            }
          }}
        >
          <Check size={14} /> Settle
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex items-center gap-3 text-[14px]">
          <input
            type="checkbox"
            checked={keep}
            onChange={(e) => {
              setKeep(e.target.checked);
              setAmount(String(e.target.checked ? profitOnly : full));
            }}
          />
          Keep the principal with them for the next IPO (they send only the profit)
        </label>
        <Field label="They sent you (₹)">
          {(id) => (
            <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          )}
        </Field>
      </div>
    </Sheet>
  );
}

/**
 * A PAN (a partner's or mine) and this round's application number. The PAN is kept sealed on the server and shown
 * back only as ABCDE····F; "Vault only" keeps none of it here, and ORVYN doesn't check them by itself.
 */
export function IdsSheet({
  a,
  partner,
  mine,
  onClose,
  onSaved,
}: {
  a: RoundApp | null;
  partner: Partner | null;
  mine: string | null;
  onClose(): void;
  onSaved(): void;
}) {
  const toast = useToast();
  const [pan, setPan] = useState('');
  const [vaultOnly, setVaultOnly] = useState(partner?.panVaultOnly ?? false);
  const [appNo, setAppNo] = useState(a?.applicationNo ?? '');
  const shown = a ? (partner?.panMask ?? null) : mine;
  const save = async () => {
    try {
      const path = a ? `/ipo/pool/partners/${a.partner.id}/pan` : '/ipo/pool/me/pan';
      if (vaultOnly !== (partner?.panVaultOnly ?? false) || pan.trim())
        await api(path, {
          method: 'PUT',
          body: vaultOnly ? { vaultOnly: true } : { pan: pan.trim(), vaultOnly: false },
        });
      if (a && appNo.trim() !== (a.applicationNo ?? ''))
        await api(`/ipo/pool/applications/${a.id}/number`, {
          method: 'PUT',
          body: { applicationNo: appNo.trim() || null },
        });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'Couldn’t save', tone: 'danger' });
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={a ? `${a.partner.name}: allotment check` : 'My PAN'}
      subtitle="Used only to ask the registrar. Kept encrypted, shown masked, never sent to the AI."
      footer={
        <Button variant="primary" onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {!vaultOnly ? (
          <Field label={shown ? `PAN (now ${shown})` : 'PAN'}>
            {(id) => (
              <Input
                id={id}
                value={pan}
                maxLength={10}
                autoComplete="off"
                placeholder="ABCDE1234F"
                onChange={(e) => setPan(e.target.value.toUpperCase())}
              />
            )}
          </Field>
        ) : null}
        {a ? (
          <>
            <div className="flex items-center gap-3">
              <span className="flex-1 text-[14px]">
                Keep PAN in the Vault only
                <span className="block text-[12.5px] text-orv-text2">
                  ORVYN won’t keep it or check by itself.
                </span>
              </span>
              <Switch label="Vault only" checked={vaultOnly} onChange={setVaultOnly} />
            </div>
            <Field label="Application number for this IPO (optional)">
              {(id) => (
                <Input
                  id={id}
                  value={appNo}
                  maxLength={30}
                  onChange={(e) => setAppNo(e.target.value.trim())}
                />
              )}
            </Field>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}
