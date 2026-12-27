'use client';

import { PARTNER_WAYS, type PartnerFields, type PartnerWay, type SourceFields } from '@orvyn/contracts';
import { Copy, Link2, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { Label, Sheet, SkeletonRows, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

// ------------------------------------------------------------------ shapes (as the API returns them)

export interface Partner extends PartnerFields {
  id: string;
  way: PartnerWay;
  /** reply record from past rounds (spec 0035 §9) */
  record?: { asked: number; answered: number; applied: number; of: number; noReplyRun: number };
  /** ORVYN suggests Quiet: 3 asks with no reply in a row */
  suggestQuiet?: boolean;
  /** spec 0035 §5: ABCDE····F, or null; the PAN itself never comes back */
  panMask?: string | null;
  panVaultOnly?: boolean;
}

export const WAY_WORD: Record<PartnerWay, string> = {
  ready: 'Ready',
  ask: 'Ask first',
  quiet: 'Quiet',
  archived: 'Archived',
};
const WAY_HINT: Record<PartnerWay, string> = {
  ready: 'Just tell them: Plan it puts them at Will apply.',
  ask: 'Plan it puts them at To ask.',
  quiet: 'Rarely replies: kept at the bottom, never asked automatically.',
  archived: 'Hidden from rounds and the list.',
};

/** Names and phones from a .vcf file (one or many cards). Nothing leaves the browser until Import is pressed. */
export function parseVcf(text: string): { name: string; phone: string }[] {
  const out: { name: string; phone: string }[] = [];
  for (const card of text
    .replace(/\r\n[ \t]/g, '')
    .split(/BEGIN:VCARD/i)
    .slice(1)) {
    const line = (k: string) => new RegExp(`^${k}(?:;[^:\\n]*)?:(.*)$`, 'im').exec(card)?.[1]?.trim() ?? '';
    let name = line('FN');
    if (!name) name = line('N').split(';').filter(Boolean).reverse().join(' ').trim();
    const phone = line('TEL').replace(/[^\d+]/g, '');
    if (name) out.push({ name: name.slice(0, 80), phone: phone.slice(0, 20) });
  }
  return out;
}
export interface Source extends SourceFields {
  id: string;
}
interface Position {
  partnerId: string;
  name: string;
  cash: number;
  blocked: number;
  available: number;
  inShares: number;
  shareDue: number;
}
interface SourceBalance {
  sourceId: string;
  name: string;
  kind: string;
  given: number;
  back: number;
  fees: number;
  owed: number;
}
interface RoundSummary {
  id: string;
  issue: { id: string; name: string; status: string; closeDate: string | null; listingDate: string | null };
  accounts: number;
  applied: number;
  allotted: number;
  gainMinor: number;
  costsMinor: number;
  sharesMinor: number;
  netMinor: number;
}
export interface Summary {
  gainMinor: number;
  costsMinor: number;
  sharesMinor: number;
  netMinor: number;
  withPartnersMinor: number;
  inSharesMinor: number;
  sharesDueMinor: number;
  owedMinor: number;
  fromMeMinor: number;
  backHomeMinor: number;
  rounds: RoundSummary[];
  partners: Position[];
  sources: SourceBalance[];
}

function Chips<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange(v: T): void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            'h-8 rounded-full border px-3 text-[13px]',
            value === v ? 'border-orv-accent bg-orv-tile text-orv-accent' : 'border-orv-line text-orv-text2',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export function PartnerSheet({
  partner,
  onClose,
  onSaved,
}: {
  partner: Partner | null;
  onClose(): void;
  onSaved(): void;
}) {
  const toast = useToast();
  const [f, setF] = useState<PartnerFields>(
    partner ?? {
      name: '',
      phone: '',
      upi: '',
      relation: '',
      categories: ['retail'],
      share: { kind: 'none', value: 0 },
      active: true,
      way: 'ask',
      notes: '',
    },
  );
  const way = f.way ?? (f.active ? 'ask' : 'archived');
  const [link, setLink] = useState<string | null>(null);
  const [pan, setPan] = useState('');
  const [vaultOnly, setVaultOnly] = useState(partner?.panVaultOnly ?? false);
  const save = async () => {
    try {
      const saved = await api<{ id: string }>(
        partner ? `/ipo/pool/partners/${partner.id}` : '/ipo/pool/partners',
        {
          method: partner ? 'PUT' : 'POST',
          body: f,
        },
      );
      // the PAN goes on its own, sealed on the server (spec 0035 §5)
      if (pan.trim() || vaultOnly !== (partner?.panVaultOnly ?? false))
        await api(`/ipo/pool/partners/${partner?.id ?? saved.id}/pan`, {
          method: 'PUT',
          body: vaultOnly ? { vaultOnly: true } : { pan: pan.trim(), vaultOnly: false },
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
      title={partner ? partner.name : 'Add a person'}
      subtitle="Someone whose account applies with your money."
      footer={
        <Button variant="primary" disabled={!f.name.trim()} onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Name">
          {(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone (WhatsApp)">
            {(id) => (
              <Input
                id={id}
                inputMode="tel"
                value={f.phone}
                onChange={(e) => setF({ ...f, phone: e.target.value })}
              />
            )}
          </Field>
          <Field label="UPI ID">
            {(id) => <Input id={id} value={f.upi} onChange={(e) => setF({ ...f, upi: e.target.value })} />}
          </Field>
        </div>
        <Field label="Relation (optional)">
          {(id) => (
            <Input id={id} value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })} />
          )}
        </Field>
        <div>
          <Label className="mb-2 block">Their share when they get an allotment</Label>
          <Chips
            label="Share rule"
            value={f.share.kind}
            onChange={(kind) =>
              setF({
                ...f,
                share: { kind, value: kind === 'none' ? 0 : f.share.value || (kind === 'fixed' ? 500 : 25) },
              })
            }
            options={[
              ['none', 'Nothing'],
              ['fixed', 'Fixed ₹'],
              ['percent', '% of the gain'],
            ]}
          />
          {f.share.kind !== 'none' ? (
            <div className="mt-2 w-40">
              <Field label={f.share.kind === 'fixed' ? '₹ per allotment' : '% of the gain'}>
                {(id) => (
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={String(f.share.value)}
                    onChange={(e) =>
                      setF({ ...f, share: { ...f.share, value: Number(e.target.value) || 0 } })
                    }
                  />
                )}
              </Field>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <span className="flex-1 text-[14px]">Can also apply as small HNI (₹2–10 lakh)</span>
          <Switch
            label="Small HNI"
            checked={f.categories.includes('snii')}
            onChange={(v) => setF({ ...f, categories: v ? ['retail', 'snii'] : ['retail'] })}
          />
        </div>
        <div className="flex flex-col gap-2 rounded-orv-md border border-orv-line p-3">
          {!vaultOnly ? (
            <Field label={partner?.panMask ? `PAN (now ${partner.panMask})` : 'PAN, for allotment checks'}>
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
          <div className="flex items-center gap-3">
            <span className="flex-1 text-[13px] text-orv-text2">
              Keep PAN in the Vault only (ORVYN won’t check for them by itself)
            </span>
            <Switch label="Vault only" checked={vaultOnly} onChange={setVaultOnly} />
          </div>
          <p className="text-[12px] text-orv-text2">
            Kept encrypted, shown masked, used only to ask the registrar.
          </p>
        </div>
        <div>
          <Label className="mb-2 block">How they work</Label>
          <Chips
            label="How they work"
            value={way}
            onChange={(w) => setF({ ...f, way: w, active: w !== 'archived' })}
            options={PARTNER_WAYS.map((w) => [w, WAY_WORD[w]] as [PartnerWay, string])}
          />
          <p className="mt-1.5 text-[12.5px] text-orv-text2">{WAY_HINT[way]}</p>
        </div>
        {partner?.record?.of || partner?.record?.asked ? (
          <p className="text-[13px] text-orv-text2">
            {partner.record.asked ? `Answered ${partner.record.answered} of ${partner.record.asked}` : ''}
            {partner.record.asked && partner.record.of ? ' · ' : ''}
            {partner.record.of ? `applied ${partner.record.applied} of ${partner.record.of}` : ''}
          </p>
        ) : null}
        {partner ? (
          <div className="rounded-orv-md border border-orv-line p-3">
            <p className="text-[13px] font-semibold">Their private link</p>
            <p className="text-[12px] text-orv-text2">
              They tap “I applied”, “Allotted”, “Sold at…” — no app or account. A new link turns off the old
              one.
            </p>
            {link ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-orv-fill px-2 py-1 text-[12px]">
                  {link}
                </code>
                <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(link)}>
                  <Copy size={13} /> Copy
                </Button>
                {f.phone ? (
                  <a
                    className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-orv-accent hover:underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`https://wa.me/${f.phone.replace(/\D/g, '').replace(/^(?=\d{10}$)/, '91')}?text=${encodeURIComponent(`Hi ${f.name}, your IPO page: ${link}`)}`}
                  >
                    <MessageCircle size={13} /> WhatsApp
                  </a>
                ) : null}
              </div>
            ) : (
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () =>
                    setLink(
                      (
                        await api<{ url: string }>(`/ipo/pool/partners/${partner.id}/link`, {
                          method: 'POST',
                        })
                      ).url,
                    )
                  }
                >
                  <Link2 size={13} /> Make a link
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api(`/ipo/pool/partners/${partner.id}/link`, { method: 'DELETE' });
                    toast({ title: 'Their link is off' });
                  }}
                >
                  Turn off links
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

export function SourceSheet({
  source,
  onClose,
  onSaved,
}: {
  source: Source | null;
  onClose(): void;
  onSaved(): void;
}) {
  const [f, setF] = useState<SourceFields>(
    source ?? { name: '', kind: 'family', feePct: 0, repay: true, active: true },
  );
  return (
    <Sheet
      open
      onClose={onClose}
      title={source ? source.name : 'Add a source'}
      subtitle="Where money for IPOs comes from."
      footer={
        <Button
          variant="primary"
          disabled={!f.name.trim()}
          onClick={async () => {
            await api(source ? `/ipo/pool/sources/${source.id}` : '/ipo/pool/sources', {
              method: source ? 'PUT' : 'POST',
              body: f,
            });
            onSaved();
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Name" hint="e.g. Brother, Dad, HDFC card cash">
          {(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
        </Field>
        <Chips
          label="Kind"
          value={f.kind}
          onChange={(kind) =>
            setF({
              ...f,
              kind,
              repay: kind === 'family' ? true : kind === 'self' ? false : f.repay,
              feePct: kind === 'card' ? f.feePct || 2.5 : f.feePct,
            })
          }
          options={[
            ['self', 'My own'],
            ['family', 'Family'],
            ['card', 'Credit card'],
            ['other', 'Other'],
          ]}
        />
        <Field label="What it costs to use (%)" hint="Card cash, wallet loads… usually 2–3%">
          {(id) => (
            <Input
              id={id}
              inputMode="decimal"
              value={String(f.feePct)}
              onChange={(e) => setF({ ...f, feePct: Number(e.target.value) || 0 })}
            />
          )}
        </Field>
        <div className="flex items-center gap-3">
          <span className="flex-1 text-[14px]">Has to be paid back</span>
          <Switch label="Has to be paid back" checked={f.repay} onChange={(v) => setF({ ...f, repay: v })} />
        </div>
      </div>
    </Sheet>
  );
}

/**
 * Plan an IPO with my partners (spec 0018): pick who's in now — or nobody, and add them one by one as you ask. They
 * start at "To ask", or at "Will apply" if they already said yes.
 */
export function StartRoundSheet({
  issueId,
  issueName,
  onClose,
  onStarted,
}: {
  issueId: string;
  issueName: string;
  onClose(): void;
  onStarted(roundId: string): void;
}) {
  const toast = useToast();
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState<'retail' | 'snii'>('retail');
  const [start, setStart] = useState<'to_ask' | 'planned'>('to_ask');
  const [byHand, setByHand] = useState(false);
  useEffect(() => {
    void api<Partner[]>('/ipo/pool/partners').then((p) => {
      const active = p.filter((x) => x.way !== 'archived');
      setPartners(active);
      setChosen(new Set(active.filter((x) => x.way !== 'quiet').map((x) => x.id)));
    });
  }, []);
  const eligible = (partners ?? []).filter((p) => p.categories.includes(category));
  const count = (w: PartnerWay) => eligible.filter((p) => p.way === w).length;
  const plan = async () => {
    try {
      const r = await api<{ id: string }>('/ipo/pool/plan', { method: 'POST', body: { issueId, category } });
      onStarted(r.id);
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : 'Couldn’t plan it', tone: 'danger' });
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Plan ${issueName} with your people`}
      subtitle="Plan it fills the round from how each person works. Or pick by hand."
      footer={
        !byHand ? (
          <Button variant="primary" disabled={!eligible.length} onClick={() => void plan()}>
            Plan it
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={async () => {
              try {
                const r = await api<{ id: string }>('/ipo/pool/rounds', {
                  method: 'POST',
                  body: {
                    issueId,
                    category,
                    status: start,
                    partnerIds: [...chosen].filter((id) => eligible.some((p) => p.id === id)),
                  },
                });
                onStarted(r.id);
              } catch (e) {
                toast({ title: e instanceof ApiError ? e.message : 'Couldn’t start it', tone: 'danger' });
              }
            }}
          >
            {[...chosen].some((id) => eligible.some((p) => p.id === id)) ? 'Open the round' : 'Open it empty'}
          </Button>
        )
      }
    >
      {partners === null ? (
        <SkeletonRows rows={3} label="Loading partners" />
      ) : !partners.length ? (
        <p className="text-small text-orv-text2">
          Add them first in{' '}
          <Link href="/ipo/people" className="text-orv-accent underline">
            People
          </Link>
          .
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <Chips
            label="Category"
            value={category}
            onChange={(v) => setCategory(v as 'retail' | 'snii')}
            options={[
              ['retail', 'Retail'],
              ['snii', 'Small HNI'],
            ]}
          />
          <ul
            className="flex flex-col gap-1 rounded-orv-md bg-orv-fill p-3 text-[13px]"
            aria-label="What Plan it does"
          >
            <li>
              <strong>{count('ready')}</strong> Ready → Will apply
            </li>
            <li>
              <strong>{count('ask')}</strong> Ask first → To ask
            </li>
            <li className="text-orv-text2">{count('quiet')} Quiet left out (add them by hand)</li>
          </ul>
          <button
            type="button"
            className="self-start text-[12.5px] text-orv-accent"
            onClick={() => setByHand(!byHand)}
          >
            {byHand ? 'Use Plan it' : 'Pick by hand instead'}
          </button>
          {byHand ? (
            <>
              <Chips
                label="They start at"
                value={start}
                onChange={(v) => setStart(v as 'to_ask' | 'planned')}
                options={[
                  ['to_ask', 'To ask'],
                  ['planned', 'Already said yes'],
                ]}
              />
              <div className="flex gap-3 text-[12.5px]">
                <button
                  type="button"
                  className="text-orv-accent"
                  onClick={() => setChosen(new Set(eligible.map((p) => p.id)))}
                >
                  Everyone
                </button>
                <button type="button" className="text-orv-text2" onClick={() => setChosen(new Set())}>
                  Nobody yet
                </button>
              </div>
              {eligible.map((p) => (
                <label key={p.id} className="flex items-center gap-3 text-[14px]">
                  <input
                    type="checkbox"
                    checked={chosen.has(p.id)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                      setChosen(next);
                    }}
                  />
                  {p.name}
                  {p.way === 'quiet' ? <span className="text-[12px] text-orv-text2">Quiet</span> : null}
                </label>
              ))}
            </>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

export function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div>
      <p className="text-[11.5px] uppercase tracking-wide text-orv-text2">{k}</p>
      <p className="text-[15px] font-semibold tabular-nums">{v}</p>
    </div>
  );
}
