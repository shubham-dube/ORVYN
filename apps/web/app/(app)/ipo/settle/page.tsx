'use client';

import type { IpoSettle } from '@orvyn/contracts';
import { ArrowDownLeft, ArrowUpRight, Check, Wallet } from 'lucide-react';
import { useState } from 'react';
import {
  Act,
  ActLink,
  Card,
  Chip,
  Cols,
  IconTile,
  IpoFailed,
  IpoLoading,
  IpoPage,
  Nothing,
  PersonTile,
  Line,
  Stack,
  Stats,
  SubHead,
} from '@/components/ipo/kit';
import { RecordMoney } from '@/components/ipo/record';
import { WhoSheet } from '@/components/ipo/sheets';
import { api } from '@/lib/api';
import { useDo, useIpo } from '@/lib/ipo-data';
import { firstName, inr } from '@/lib/ipo-look';

type Ask = IpoSettle['asks'][number];

/** Money with people (spec 0035 §2, §12): payments from bank SMS, settling directly, and every balance. */
export default function SettlePage() {
  const { data: s, failed, load } = useIpo<IpoSettle>('/ipo/settle');
  const { busy, run } = useDo();
  const [who, setWho] = useState<Ask | null>(null);
  const [once, setOnce] = useState<Record<string, boolean>>({});
  const [start, setStart] = useState<{
    partnerId: string;
    way: 'sent' | 'back';
    amountMinor?: number;
  } | null>(null);
  const act = (key: string, path: string, body?: unknown, done?: string) =>
    run(
      key,
      async () => {
        await api(path, { method: 'POST', ...(body ? { body } : {}) });
        await load();
      },
      done,
    );
  const answer = (a: Ask, personId: string | null) =>
    act(a.txId, '/money/people/answer', { txId: a.txId, personId, always: !once[a.txId] });
  const net = s ? s.theyHoldMinor - s.iHoldMinor : 0;
  return (
    <IpoPage>
      <SubHead
        title="Money with people"
        sub="The same balances show in Money. + they hold yours · − you hold theirs"
      >
        <ActLink href="/money">
          <Wallet size={16} aria-hidden /> Open in Money
        </ActLink>
      </SubHead>
      {failed ? <IpoFailed onRetry={() => void load()} /> : null}
      {!s && !failed ? <IpoLoading of="minmax(0,1.2fr) minmax(0,1fr)" /> : null}
      {s ? (
        <>
          <Stats
            items={[
              {
                k: 'They hold of mine',
                v: inr(s.theyHoldMinor),
                sub: `${s.theyHold} ${s.theyHold === 1 ? 'person' : 'people'}, ${s.unsure ? `${s.unsure} to check` : 'all sure'}`,
              },
              {
                k: 'I hold for others',
                v: inr(s.iHoldMinor),
                tone: s.iHoldMinor ? 'warn' : undefined,
                sub: s.iHold.length ? s.iHold.join(', ') : 'nobody’s',
              },
              { k: 'Back this week', v: inr(s.backMinor), sub: 'refunds and sales due' },
              { k: 'Counted in Money', v: 'In hand', sub: 'as “With people”' },
            ]}
          />
          <Cols of="minmax(0,1.2fr) minmax(0,1fr)">
            <Stack>
              <Card
                title="From your bank SMS"
                sub="Matched by UPI ID and name. Nothing is filed until you say."
                aside={s.asks.length ? <Chip tone="accent">{s.asks.length} to answer</Chip> : null}
              >
                {[...s.asks.map((a) => ({ a, f: null })), ...s.filed.map((f) => ({ a: null, f }))].map(
                  ({ a, f }) => {
                    const x = (a ?? f)!;
                    return (
                      <div key={x.txId} className="ipo-row ipo-row-tight flex gap-3 py-3">
                        <IconTile tone={x.credit ? 'good' : 'accent'}>
                          {x.credit ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
                        </IconTile>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium leading-[1.35]">{x.title}</span>
                          <span className="block text-[13px] text-orv-text2">{x.sub}</span>
                          {a ? (
                            <>
                              <span className="mt-2 flex flex-wrap gap-1.5">
                                <Act
                                  look="soft"
                                  size={32}
                                  busy={busy === a.txId}
                                  onClick={() => void answer(a, a.personId)}
                                >
                                  {a.yes}
                                </Act>
                                <Act size={32} onClick={() => setWho(a)}>
                                  Someone else
                                </Act>
                                <Act size={32} onClick={() => void answer(a, null)}>
                                  Not IPO
                                </Act>
                              </span>
                              {a.payee ? (
                                <label className="mt-2 flex items-center gap-2 text-[12.5px] text-orv-text2">
                                  <input
                                    type="checkbox"
                                    className="size-4 accent-[var(--orv-accent-fill)]"
                                    checked={!once[a.txId]}
                                    onChange={(e) => setOnce({ ...once, [a.txId]: !e.target.checked })}
                                  />
                                  Always file {a.payee} as {firstName(a.personName)}
                                </label>
                              ) : null}
                            </>
                          ) : (
                            <span className="mt-1.5 flex items-center gap-1.5 text-[13px] text-orv-success">
                              <Check size={15} aria-hidden /> Filed: {f!.said}{' '}
                              <span className="text-orv-text2">
                                ·{' '}
                                <button
                                  type="button"
                                  className="underline hover:text-orv-text"
                                  onClick={() => void act(x.txId, `/money/people/undo/${x.txId}`)}
                                >
                                  Undo
                                </button>
                              </span>
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  },
                )}
                {!s.asks.length && !s.filed.length ? (
                  <Nothing>
                    Nothing to answer. Payments with your people show here from your bank SMS.
                  </Nothing>
                ) : null}
              </Card>
              {s.chains.length ? (
                <Card
                  title="Settle directly"
                  sub={
                    s.chains.length === 1
                      ? `${firstName(s.chains[0]!.to)} gave you ${inr(s.chains[0]!.amountMinor)}; it is with ${firstName(s.chains[0]!.from)}`
                      : 'One pays the other; both balances close'
                  }
                >
                  <div className="flex flex-col gap-3">
                    {s.chains.map((c) => {
                      const [payer, gets] = [firstName(c.from), firstName(c.to)];
                      return (
                        <div
                          key={`${c.fromPersonId}${c.toPersonId}`}
                          className="flex flex-wrap items-center gap-2.5"
                        >
                          <PersonTile name={c.to} size={36} />
                          <span className="text-[13px] text-orv-text2">→ you →</span>
                          <PersonTile name={c.from} size={36} />
                          <span className="min-w-0 flex-[1_1_200px]">
                            {payer} can pay {gets} {inr(c.amountMinor)} directly. One tap closes both.
                          </span>
                          <Act
                            look="soft"
                            busy={busy === c.fromPersonId}
                            onClick={() =>
                              void act(
                                c.fromPersonId,
                                '/money/people/settle',
                                { fromId: c.fromPersonId, toId: c.toPersonId, amountMinor: c.amountMinor },
                                'Both are closed',
                              )
                            }
                          >
                            {payer} pays {gets}
                          </Act>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ) : null}
              <div id="record">
                <Card title="Record money">
                  <RecordMoney record={s.record} start={start} onDone={() => void load()} />
                </Card>
              </div>
            </Stack>
            <Card title="Everyone" aside={<span className="tabular font-semibold">{inr(net, net > 0)}</span>}>
              {s.everyone.map((p) => (
                <Line
                  key={p.personId}
                  pad={10}
                  lead={<PersonTile name={p.name} />}
                  title={p.name}
                  sub={p.sub}
                  value={inr(p.balanceMinor)}
                  tone={p.balanceMinor < 0 ? 'warn' : undefined}
                  href={p.partnerId ? `/ipo/people?id=${p.partnerId}` : undefined}
                >
                  {p.partnerId ? (
                    <Act
                      size={32}
                      className="w-[34px] !px-0"
                      aria-label={
                        p.balanceMinor < 0
                          ? `Record sending ${firstName(p.name)} money`
                          : `Record money back from ${firstName(p.name)}`
                      }
                      onClick={() => {
                        setStart({
                          partnerId: p.partnerId!,
                          way: p.balanceMinor < 0 ? 'sent' : 'back',
                          amountMinor: Math.abs(p.balanceMinor),
                        });
                        document
                          .getElementById('record')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }}
                    >
                      {p.balanceMinor < 0 ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}
                    </Act>
                  ) : null}
                </Line>
              ))}
              {!s.everyone.length ? <Nothing>Everyone is square.</Nothing> : null}
            </Card>
          </Cols>
        </>
      ) : null}
      {who ? (
        <WhoSheet
          title={who.title}
          not={who.personId}
          onClose={() => setWho(null)}
          onPick={(id) => {
            const a = who;
            setWho(null);
            void answer(a, id);
          }}
        />
      ) : null}
    </IpoPage>
  );
}
