'use client';

import type { BookView, IpoRoundRow } from '@orvyn/contracts';
import { Check, Copy, ExternalLink, MessageCircle, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DecisionBar } from '@/components/ipo';
import { MySaleSheet } from '@/components/my-sale';
import type { Partner, Source } from '@/components/pool';
import { Sheet, useToast } from '@/components/ui/bits';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { firstName, inr } from '@/lib/ipo-look';
import { openChat, useDo } from '@/lib/ipo-data';
import {
  checkWords,
  MENU_STATUSES,
  type MessageKind,
  nextActions,
  STATUS_WORD,
  upiPayUrl,
} from '@/lib/pool-roster';
import { Act, act, Chip, IconTile, Line, Nothing, PersonTile } from './kit';
import { IdsSheet, type RoundApp, SaleSheet, SettleSheet } from './round-sheets';
import type { IssueDetail } from '@/components/ipo';

/**
 * Send money to someone (spec 0035 §2). ORVYN never pays: it shows the amount and the UPI ID to copy, and records it
 * once you say it's sent. On a phone the UPI app opens with everything filled in.
 */
export function SendSheet({
  partnerId,
  name,
  upi,
  amountMinor,
  round,
  onClose,
  onDone,
}: {
  partnerId: string;
  name: string;
  upi: string;
  amountMinor: number;
  round: { id: string; name: string } | null;
  onClose(): void;
  onDone(): void;
}) {
  const toast = useToast();
  const { busy, run } = useDo();
  const [amount, setAmount] = useState(String(amountMinor / 100));
  const [sources, setSources] = useState<Source[]>([]);
  const [from, setFrom] = useState<string | null>(null);
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    setTouch(window.matchMedia('(pointer: coarse)').matches);
    void api<Source[]>('/ipo/pool/sources').then((s) => {
      const live = s.filter((x) => x.active);
      setSources(live);
      setFrom((live.find((x) => x.kind === 'self') ?? live[0])?.id ?? null);
    });
  }, []);
  const n = Number(amount.replace(/,/g, '')) || 0;
  const src = sources.find((s) => s.id === from);
  const pay = touch ? upiPayUrl(upi, name, Math.round(n * 100), round ? `IPO ${round.name}` : 'IPO') : null;
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Send to ${firstName(name)}`}
      subtitle={
        round
          ? `For ${round.name}. Pay in your UPI app, then say it’s sent.`
          : 'Pay in your UPI app, then say it’s sent.'
      }
      footer={
        <Act
          look="pri"
          size={44}
          busy={busy === 'sent'}
          disabled={!n}
          onClick={() =>
            void run(
              'sent',
              async () => {
                await api('/ipo/pool/ledger', {
                  method: 'POST',
                  body: { kind: 'fund', partnerId, sourceId: from, roundId: round?.id ?? null, amount: n },
                });
                onDone();
                onClose();
              },
              `Sent ${firstName(name)} ${inr(n * 100)}`,
            )
          }
        >
          I sent {inr(n * 100)}
        </Act>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
          Amount (₹)
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {upi ? (
          <Line lead={<PersonTile name={name} />} title={upi} sub="Their UPI ID">
            <Act
              size={32}
              onClick={() => {
                void navigator.clipboard.writeText(upi);
                toast({ title: 'UPI ID copied', tone: 'success' });
              }}
            >
              <Copy size={14} aria-hidden /> Copy
            </Act>
          </Line>
        ) : (
          <Nothing>No UPI ID saved for {firstName(name)}. Add it on their page.</Nothing>
        )}
        {pay ? (
          <a href={pay} className={act('soft', 44)}>
            Open my UPI app
          </a>
        ) : null}
        <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
          Paid from
          <select
            value={from ?? ''}
            onChange={(e) => setFrom(e.target.value)}
            className="field-ring h-10 rounded-orv-md px-3 text-[14px]"
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {src?.feePct ? (
          <p className="text-[12.5px] text-orv-text2">
            {src.name} costs {src.feePct}%: {inr(Math.round(n * src.feePct))} is added to this round’s costs.
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/** Whose payment is it: anyone Money knows. */
export function WhoSheet({
  title,
  not,
  onPick,
  onClose,
}: {
  title: string;
  /** already ruled out */
  not?: string;
  onPick(personId: string): void;
  onClose(): void;
}) {
  const [people, setPeople] = useState<{ personId: string; name: string; balanceMinor: number }[] | null>(
    null,
  );
  const [q, setQ] = useState('');
  useEffect(() => {
    void api<{ personId: string; name: string; balanceMinor: number }[]>('/money/people').then(
      setPeople,
      () => setPeople([]),
    );
  }, []);
  const shown = (people ?? []).filter(
    (p) => p.personId !== not && p.name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <Sheet open onClose={onClose} title="Who is it?" subtitle={title}>
      <div className="flex flex-col gap-2">
        <Input
          aria-label="Search people"
          placeholder="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div>
          {shown.map((p) => (
            <Line
              key={p.personId}
              lead={<PersonTile name={p.name} />}
              title={p.name}
              sub={
                p.balanceMinor > 0
                  ? `Holds ${inr(p.balanceMinor)} of yours`
                  : p.balanceMinor < 0
                    ? `You hold ${inr(-p.balanceMinor)}`
                    : 'Square'
              }
              onClick={() => onPick(p.personId)}
            />
          ))}
          {people && !shown.length ? <Nothing>Nobody by that name yet. Add them in People.</Nothing> : null}
        </div>
      </div>
    </Sheet>
  );
}

/** Pick someone who isn't in the round yet. */
export function AddToRoundSheet({
  people,
  onPick,
  onClose,
}: {
  people: { partnerId: string; name: string; why: string }[];
  onPick(partnerId: string, status: 'to_ask' | 'planned'): void;
  onClose(): void;
}) {
  return (
    <Sheet open onClose={onClose} title="Add to this round">
      <div>
        {people.map((p) => (
          <Line key={p.partnerId} lead={<PersonTile name={p.name} />} title={p.name} sub={p.why}>
            <Act size={32} onClick={() => onPick(p.partnerId, 'to_ask')}>
              To ask
            </Act>
            <Act size={32} look="soft" onClick={() => onPick(p.partnerId, 'planned')}>
              Will apply
            </Act>
          </Line>
        ))}
        {!people.length ? <Nothing>Everyone is in it already.</Nothing> : null}
      </div>
    </Sheet>
  );
}

/** My own application: will I, did I, what I got and sold at. */
export function MeSheet({ d, onClose, onChanged }: { d: IssueDetail; onClose(): void; onChanged(): void }) {
  const { run } = useDo();
  const [sale, setSale] = useState<{ allottedLots: number | null; soldPrice: number | null } | null>(null);
  const h = d.hold;
  const over = d.status === 'closed' || d.status === 'listed';
  if (sale)
    return (
      <MySaleSheet
        issueId={d.id}
        issueName={d.name}
        lotSize={d.lotSize}
        start={sale}
        onClose={() => setSale(null)}
        onSaved={onChanged}
      />
    );
  return (
    <Sheet open onClose={onClose} title="My application" subtitle={d.name}>
      <div className="flex flex-col gap-4">
        {h ? (
          <Line
            lead={
              <IconTile tone="accent">
                <Check size={17} />
              </IconTile>
            }
            title={`${inr(h.amountMinor)} ${h.state === 'used' ? 'taken for the shares' : h.state}`}
            sub={`${h.accountName ?? (h.last4 ? `••${h.last4}` : 'Your bank')}${h.source === 'sms' ? ', from its SMS' : ''}`}
          >
            {h.source === 'sms' ? (
              <Act
                size={32}
                onClick={() =>
                  void run(
                    'not',
                    async () => {
                      await api(`/ipo/mine/holds/${h.id}/not-this`, { method: 'POST' });
                      onChanged();
                    },
                    'Taken off this IPO',
                  )
                }
              >
                Not this IPO
              </Act>
            ) : null}
          </Line>
        ) : null}
        <DecisionBar i={d} onChange={onChanged} big />
        {over && d.decision && ['applied', 'allotted', 'not_allotted'].includes(d.decision) ? (
          <Act
            onClick={() =>
              void run('mine', async () => {
                const b = await api<BookView>('/ipo/book?person=me');
                const r = b.rows.find((x) => x.issueId === d.id);
                setSale({ allottedLots: r?.allottedLots ?? null, soldPrice: r?.soldPrice ?? null });
              })
            }
          >
            What I got and sold at
          </Act>
        ) : null}
      </div>
    </Sheet>
  );
}

/** One person in a round: where they are, the next step, money, who it's for, the result, PAN and number. */
export function RoundPersonSheet({
  roundId,
  row,
  onClose,
  onChanged,
}: {
  roundId: string;
  row: Pick<IpoRoundRow, 'name'> & { partnerId: string };
  onClose(): void;
  onChanged(): void;
}) {
  const { busy, run } = useDo();
  const [a, setA] = useState<RoundApp | null | 'gone'>(null);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [statusPage, setStatusPage] = useState<string | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  const [sheet, setSheet] = useState<'sale' | 'settle' | 'ids' | 'send' | null>(null);
  const [issue, setIssue] = useState('');
  const load = useCallback(async () => {
    const [r, p, c] = await Promise.all([
      api<{
        issue: { name: string; listingPrice: number | null; priceMax: number | null; gmp: number | null };
        applications: RoundApp[];
      }>(`/ipo/pool/rounds/${roundId}`),
      api<Partner[]>('/ipo/pool/partners'),
      api<{ statusPage: string | null }>(`/ipo/pool/rounds/${roundId}/checks`).catch(() => null),
    ]);
    setA(r.applications.find((x) => x.partner.id === row.partnerId) ?? 'gone');
    setPartners(p);
    setStatusPage(c?.statusPage ?? null);
    setIssue(r.issue.name);
    setGuess(
      r.issue.listingPrice ??
        (r.issue.priceMax && r.issue.gmp !== null ? r.issue.priceMax + r.issue.gmp : null),
    );
  }, [roundId, row.partnerId]);
  useEffect(() => void load().catch(() => setA('gone')), [load]);
  const changed = async () => {
    await load();
    onChanged();
  };
  const go = (key: string, path: string, method: 'PUT' | 'POST' | 'DELETE', body?: unknown) =>
    run(key, async () => {
      await api(path, { method, ...(body ? { body } : {}) });
      await changed();
    });
  const move = (status: string) =>
    go(status, `/ipo/pool/rounds/${roundId}/partners`, 'PUT', { partnerIds: [row.partnerId], status });
  const chat = (kind: MessageKind) =>
    openChat(async () => {
      const [x] = await api<{ url: string }[]>(`/ipo/pool/rounds/${roundId}/messages`, {
        method: 'POST',
        body: { partnerIds: [row.partnerId], kind },
      });
      void changed();
      return x!.url;
    });

  if (a && a !== 'gone') {
    if (sheet === 'sale')
      return (
        <SaleSheet
          app={a}
          suggested={guess}
          onClose={() => setSheet(null)}
          onSave={async (soldPrice, saleCosts) => {
            if (await go('sale', `/ipo/pool/applications/${a.id}`, 'PUT', { soldPrice, saleCosts }))
              setSheet(null);
          }}
        />
      );
    if (sheet === 'settle')
      return (
        <SettleSheet
          app={a}
          onClose={() => setSheet(null)}
          onDone={async () => {
            setSheet(null);
            await changed();
          }}
        />
      );
    if (sheet === 'ids')
      return (
        <IdsSheet
          a={a}
          partner={partners.find((p) => p.id === a.partner.id) ?? null}
          mine={null}
          onClose={() => setSheet(null)}
          onSaved={() => void changed()}
        />
      );
    if (sheet === 'send')
      return (
        <SendSheet
          partnerId={a.partner.id}
          name={a.partner.name}
          upi={a.partner.upi}
          amountMinor={a.needMinor}
          round={{ id: roundId, name: issue }}
          onClose={() => setSheet(null)}
          onDone={() => void changed()}
        />
      );
  }
  const said = a && a !== 'gone' ? checkWords(a.check) : null;
  const backers = partners.filter((p) => p.role === 'backer' && p.id !== row.partnerId);
  const forId =
    a && a !== 'gone' ? ((a as RoundApp & { forPartner?: { id: string } | null }).forPartner?.id ?? '') : '';
  return (
    <Sheet open onClose={onClose} title={row.name} subtitle={issue || undefined}>
      {a === null ? (
        <div className="skeleton h-40 !rounded-[14px]" />
      ) : a === 'gone' ? (
        <Nothing>They aren’t in this round any more.</Nothing>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <PersonTile name={a.partner.name} size={36} />
            <span className="flex-1 text-[13px] text-orv-text2">
              {a.lots} lot{a.lots === 1 ? '' : 's'} · {inr(a.amountMinor)}
              {a.reportedBy === 'partner' ? ' · said so themselves' : ''}
            </span>
            <Chip tone={a.status === 'applied' || a.status === 'allotted' ? 'good' : 'accent'}>
              {STATUS_WORD[a.status] ?? a.status}
            </Chip>
          </div>
          <div className="flex flex-wrap gap-2">
            {nextActions(a.status, !!a.partner.phone).map((x) => (
              <Act
                key={x.label}
                look={x.primary ? 'pri' : 'out'}
                busy={!!x.status && busy === x.status}
                onClick={() =>
                  x.message
                    ? chat(x.message)
                    : x.status === 'allotted'
                      ? void go('allotted', `/ipo/pool/applications/${a.id}`, 'PUT', { allottedLots: a.lots })
                      : void move(x.status!)
                }
              >
                {x.message ? <MessageCircle size={15} aria-hidden /> : null}
                {x.label.replace('🎉 ', '')}
              </Act>
            ))}
            {a.needMinor > 0 ? (
              <Act look="soft" onClick={() => setSheet('send')}>
                Send {inr(a.needMinor)}
              </Act>
            ) : null}
            {a.status === 'allotted' ? (
              <Act look="pri" onClick={() => setSheet('sale')}>
                Record the sale
              </Act>
            ) : null}
            {a.status === 'sold' ? (
              <Act look="pri" onClick={() => setSheet('settle')}>
                Settle
              </Act>
            ) : null}
            {a.canUndo ? (
              <Act
                look="ghost"
                onClick={() => void go('undo', `/ipo/pool/applications/${a.id}/undo`, 'POST')}
              >
                <RotateCcw size={15} aria-hidden /> Undo
              </Act>
            ) : null}
          </div>
          <div>
            {a.gainMinor !== null ? (
              <Line
                title="Gain"
                sub={`Sold at ₹${a.soldPrice} · their share ${inr(a.shareMinor ?? 0)}`}
                value={inr(a.gainMinor, true)}
                tone={a.gainMinor >= 0 ? 'good' : 'warn'}
                note={a.backMinor === null ? undefined : `${inr(a.backMinor)} to come back`}
              />
            ) : null}
            <Line
              title="Allotment check"
              sub={
                said?.text ??
                (a.applicationNo ? `Application ${a.applicationNo}` : 'By PAN, from the allotment evening')
              }
            >
              {a.check?.state === 'needs_you' && statusPage ? (
                <a href={statusPage} target="_blank" rel="noreferrer" className={act('out', 30)}>
                  Their page <ExternalLink size={13} aria-hidden />
                </a>
              ) : null}
              <Act size={30} onClick={() => setSheet('ids')}>
                PAN and number
              </Act>
            </Line>
          </div>
          {backers.length || forId ? (
            <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
              Whose money and profit
              <select
                value={forId}
                onChange={(e) =>
                  void go('for', `/ipo/pool/applications/${a.id}/for`, 'PUT', {
                    forPartnerId: e.target.value || null,
                  })
                }
                className="field-ring h-10 rounded-orv-md px-3 text-[14px]"
              >
                <option value="">Mine</option>
                {backers.map((b) => (
                  <option key={b.id} value={b.id}>
                    For {b.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {!['sold', 'settled'].includes(a.status) ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-[180px] flex-1 flex-col gap-1.5 text-[13px] text-orv-text2">
                Where they are
                <select
                  value={a.status}
                  onChange={(e) => void move(e.target.value)}
                  className="field-ring h-10 rounded-orv-md px-3 text-[14px]"
                >
                  {MENU_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_WORD[s]}
                    </option>
                  ))}
                </select>
              </label>
              <Act
                look="ghost"
                size={40}
                onClick={() =>
                  void run('out', async () => {
                    await api(`/ipo/pool/rounds/${roundId}/partners/${row.partnerId}`, { method: 'DELETE' });
                    onChanged();
                    onClose();
                  })
                }
              >
                Take out
              </Act>
            </div>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}
