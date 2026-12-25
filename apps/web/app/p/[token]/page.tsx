'use client';

import { Check, ChevronRight, Percent, Wallet } from 'lucide-react';
import { type ReactNode, use, useCallback, useEffect, useState } from 'react';
import { Act, Chip, IconTile, Line, PersonTile } from '@/components/ipo/kit';
import { api, ApiError } from '@/lib/api';
import { clock, firstName, longDay, near, rupees } from '@/lib/ipo-look';

interface Item {
  id: string;
  ipo: string;
  closeDate: string | null;
  allotmentDate: string | null;
  listingDate: string | null;
  price: number | null;
  lots: number;
  shares: number;
  amount: number;
  status: string;
  /** Yes / Can't / Applying myself can be tapped (spec 0035 §11) */
  canAnswer?: boolean;
  allottedLots: number | null;
  soldPrice: number | null;
  /** what the owner sent for this IPO */
  sent: { amount: number; at: string; upi: string } | null;
  gain: number | null;
  yourShare: number | null;
  sendBack: number | null;
}
interface Page {
  partner: string;
  owner: string;
  holds: number;
  blocked: number;
  inShares: number;
  shareRule: { kind: string; value: number };
  items: Item[];
  expiresAt: string;
}

/** what they see for each status, in their words */
const WORD: Record<string, string> = {
  asked: 'Will you apply?',
  planned: 'You said yes',
  funded: 'Money sent',
  applied: 'Applied',
  mandate: 'Mandate done',
  allotted: 'Allotted',
  not_allotted: 'Not allotted',
  sold: 'Sold',
  declined: 'Can’t this time',
  on_own: 'Applying yourself',
};
/** what needs them first */
const FIRST = ['asked', 'planned', 'funded', 'applied', 'mandate', 'allotted', 'sold'];
const order = (i: Item) => {
  const n = FIRST.indexOf(i.status);
  return n < 0 ? FIRST.length : n;
};

function title(i: Item): string {
  switch (i.status) {
    case 'asked':
      return `Apply for ${i.ipo}?`;
    case 'planned':
    case 'funded':
      return `Apply for ${i.ipo}`;
    case 'applied':
    case 'mandate':
      return `You applied for ${i.ipo}`;
    case 'allotted':
      return `You got ${i.ipo}`;
    case 'sold':
      return `You sold ${i.ipo}`;
    case 'not_allotted':
      return `${i.ipo}: not allotted`;
    case 'on_own':
      return `Applying yourself for ${i.ipo}`;
    default:
      return `Not applying for ${i.ipo}`;
  }
}

/** A partner's private page (spec 0010, spec 0035 §11, ADR-0013): no sign-in, one IPO at a time, only their own. */
export default function PartnerPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [p, setP] = useState<Page | null | 'gone'>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<Page>(`/pool-links/${encodeURIComponent(token)}`, { auth: false }).then(setP, () => setP('gone')),
    [token],
  );
  useEffect(() => void load(), [load]);
  const items = p && p !== 'gone' ? [...p.items].sort((a, b) => order(a) - order(b)) : [];
  const i = items.find((x) => x.id === at) ?? items[0] ?? null;
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!i) return;
    setAt(i.id);
    setBusy(action);
    setWrong(null);
    try {
      setP(
        await api<Page>(`/pool-links/${encodeURIComponent(token)}/applications/${i.id}`, {
          method: 'POST',
          body: { action, ...extra },
          auth: false,
        }),
      );
    } catch (e) {
      setWrong(e instanceof ApiError ? e.message : 'That didn’t go through. Try again.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <main className="mx-auto min-h-dvh w-full max-w-[420px] px-3.5 pb-6 text-[14.5px] leading-[1.5]">
      <header className="flex h-14 items-center justify-center text-[13px] font-semibold tracking-[.08em] text-orv-text2">
        ORVYN
      </header>
      {p === null ? (
        <div role="status" aria-label="Loading" className="flex flex-col gap-3">
          <div className="skeleton h-40 !rounded-[20px]" />
          <div className="skeleton h-36 !rounded-[20px]" />
          <div className="skeleton h-[54px] !rounded-[14px]" />
        </div>
      ) : p === 'gone' ? (
        <Head title="This link is off">It expired or was turned off. Ask for a new one.</Head>
      ) : !i ? (
        <Head who={p.owner} title={`Hi ${firstName(p.partner)}`}>
          Nothing to do right now.
        </Head>
      ) : (
        <div className="flex flex-col gap-3">
          <Head
            who={p.owner}
            over={i.status === 'asked' ? `${p.owner} asks` : `For ${p.owner}`}
            title={title(i)}
          >
            {i.lots} lot{i.lots === 1 ? '' : 's'}, {rupees(i.amount)}
            {['asked', 'planned', 'funded', 'declined', 'on_own'].includes(i.status) && i.closeDate
              ? ` · closes ${near(i.closeDate)}, 5 pm`
              : ['applied', 'mandate'].includes(i.status) && i.allotmentDate
                ? ` · allotment ${near(i.allotmentDate)}`
                : i.status === 'allotted' && i.listingDate
                  ? ` · lists ${near(i.listingDate)}`
                  : ''}
          </Head>
          <Facts p={p} i={i} />
          <Steps key={`${i.id}:${i.status}`} p={p} i={i} busy={busy} act={act} />
          {wrong ? (
            <p role="alert" className="text-center text-[13px] text-orv-danger">
              {wrong}
            </p>
          ) : null}
          {items.length > 1 ? (
            <section
              aria-label="Your other IPOs"
              className="mt-2 rounded-[20px] border border-orv-line bg-orv-surface px-4 py-2"
            >
              {items
                .filter((x) => x.id !== i.id)
                .map((x) => (
                  <Line
                    key={x.id}
                    title={x.ipo}
                    sub={`${x.lots} lot${x.lots === 1 ? '' : 's'}, ${rupees(x.amount)}`}
                    onClick={() => {
                      setAt(x.id);
                      setWrong(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <Chip tone={x.status === 'asked' ? 'accent' : 'plain'}>{WORD[x.status] ?? x.status}</Chip>
                    <ChevronRight size={16} aria-hidden className="flex-none text-orv-text3" />
                  </Line>
                ))}
            </section>
          ) : null}
          <p className="mt-1 text-center text-[12.5px] text-orv-text3">
            No app or sign-in needed. {p.owner} sees your answer. This link works until {longDay(p.expiresAt)}
            , {clock(p.expiresAt)}.
          </p>
        </div>
      )}
    </main>
  );
}

function Head({
  who,
  over,
  title,
  children,
}: {
  who?: string;
  over?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="pb-1 pt-3 text-center">
      {who ? (
        <div className="flex justify-center">
          <PersonTile name={who} me size={56} />
        </div>
      ) : null}
      {over ? <p className="mt-3 text-[15px]">{over}</p> : null}
      <h1 className="mt-1 text-[24px] font-semibold leading-[1.3] tracking-[-0.02em]">{title}</h1>
      <p className="tabular mt-1.5 text-[14px] text-orv-text2">{children}</p>
    </div>
  );
}

function Facts({ p, i }: { p: Page; i: Item }) {
  const s = p.shareRule;
  const rows: ReactNode[] = [];
  if (i.status === 'sold' && i.gain !== null) {
    rows.push(
      <Line
        key="g"
        title="Profit"
        sub={i.soldPrice ? `sold at ₹${i.soldPrice}` : undefined}
        value={rupees(i.gain)}
      />,
      <Line key="s" title="You keep" value={rupees(i.yourShare ?? 0)} tone="good" />,
      <Line key="b" title={`Send back to ${p.owner}`} value={rupees(i.sendBack ?? 0)} />,
    );
  } else {
    if (i.sent)
      rows.push(
        <Line
          key="sent"
          lead={
            <IconTile tone="good">
              <Wallet size={17} />
            </IconTile>
          }
          title={`${p.owner} sent you ${rupees(i.sent.amount)}`}
          sub={`${longDay(i.sent.at)}${i.sent.upi ? `, to ${i.sent.upi}` : ''}`}
        >
          <Check size={17} aria-hidden className="text-orv-success" />
        </Line>,
      );
    if (s.kind !== 'none' && i.status !== 'not_allotted')
      rows.push(
        <Line
          key="share"
          lead={
            <IconTile>
              <Percent size={17} />
            </IconTile>
          }
          title={s.kind === 'fixed' ? `You keep ${rupees(s.value)}` : `You keep ${s.value}% of the profit`}
          sub="If it is allotted"
        />,
      );
  }
  return rows.length ? (
    <section aria-label={i.ipo} className="rounded-[20px] border border-orv-line bg-orv-surface p-4">
      {rows}
    </section>
  ) : null;
}

const BIG = '!h-[54px] w-full !text-[14.5px]';
const HALF = '!h-[50px] !px-2 !text-[14px]';
const Say = ({ children }: { children: ReactNode }) => (
  <p className="px-2 text-center text-[14px] text-orv-text2">{children}</p>
);

function Steps({
  p,
  i,
  busy,
  act,
}: {
  p: Page;
  i: Item;
  busy: string | null;
  act(action: string, extra?: Record<string, unknown>): Promise<void>;
}) {
  const [price, setPrice] = useState('');
  const btn = (
    action: string,
    text: ReactNode,
    pri = false,
    extra?: Record<string, unknown>,
    half = false,
  ) => (
    <Act
      look={pri ? 'pri' : 'out'}
      size={48}
      className={half ? HALF : BIG}
      busy={busy === action}
      disabled={busy !== null}
      onClick={() => void act(action, extra)}
    >
      {text}
    </Act>
  );
  const applied = (
    <>
      <Check size={17} aria-hidden /> I’ve applied
    </>
  );
  const box = 'flex flex-col gap-2.5';
  switch (i.status) {
    case 'asked':
      return (
        <div role="group" aria-label="Your answer" className={box}>
          {i.canAnswer ? btn('yes', 'Yes, I’ll apply', true) : null}
          {btn('applied', applied)}
          {i.canAnswer ? (
            <div className="grid grid-cols-2 gap-2.5">
              {btn('cant', 'I can’t this time', false, undefined, true)}
              {btn('own', 'Applying myself', false, undefined, true)}
            </div>
          ) : null}
        </div>
      );
    case 'planned':
    case 'funded':
      return (
        <div role="group" aria-label="Your answer" className={box}>
          <Say>Apply in your broker app at the cut-off price, then accept the mandate in your UPI app.</Say>
          {btn('applied', applied, true)}
          {i.canAnswer ? (
            <div className="grid grid-cols-2 gap-2.5">
              {btn('cant', 'I can’t this time', false, undefined, true)}
              {btn('own', 'Applying myself', false, undefined, true)}
            </div>
          ) : null}
        </div>
      );
    case 'declined':
    case 'on_own':
      return (
        <div role="group" aria-label="Change your answer" className={box}>
          <Say>Thanks for saying. {p.owner} won’t count on you for this one.</Say>
          {i.canAnswer ? btn('yes', 'I’ll apply after all') : null}
        </div>
      );
    case 'applied':
    case 'mandate':
      return (
        <div role="group" aria-label="What happened" className={box}>
          {i.status === 'applied' ? btn('mandate', 'I accepted the UPI mandate', true) : null}
          <div className="grid grid-cols-2 gap-2.5">
            {btn('allotted', 'I got it', false, { lots: i.lots }, true)}
            {btn('not_allotted', 'Not allotted', false, undefined, true)}
          </div>
        </div>
      );
    case 'allotted':
      return (
        <form
          className={box}
          onSubmit={(e) => {
            e.preventDefault();
            if (Number(price)) void act('sold', { price: Number(price) });
          }}
        >
          <label className="flex flex-col gap-1.5 text-[13px] text-orv-text2">
            Sold at (₹ a share)
            <input
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
              className="field-ring tabular h-[50px] rounded-[14px] px-4 text-[16px] font-semibold text-orv-text outline-none"
            />
          </label>
          <Act
            type="submit"
            look="pri"
            size={48}
            className={BIG}
            busy={busy === 'sold'}
            disabled={!Number(price)}
          >
            I’ve sold
          </Act>
        </form>
      );
    case 'not_allotted':
      return <Say>The money is free in your account again. Keep it for the next one.</Say>;
    default:
      return null;
  }
}
