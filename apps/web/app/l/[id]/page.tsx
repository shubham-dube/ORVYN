'use client';

/**
 * Their page (spec 0034 §4, ADR-0025; boards RPass, RAsk, RShown): someone without ORVYN opens a secure link to card
 * details. The link key sits in the #fragment (never sent to a server); with the password this browser works out the
 * check value and opens the card names. Anything more is asked for, and shows only after the owner says yes on their
 * phone, only here, only for the minutes they chose. Then it is wiped from the page.
 */
import { groupNumber } from '@orvyn/money';
import { LINK_ASK_SECONDS, type LinkAskStatus, type LinkMeta, type LinkOpened } from '@orvyn/contracts';
import { linkMaster, openPart } from '@orvyn/vault-crypto';
import { Check, Copy, CreditCard, EyeOff, Link2Off, Lock, Smartphone, Timer } from 'lucide-react';
import { use, useEffect, useRef, useState } from 'react';
import { Btn, CardFace, faceColour, Panel, Tile } from '@/components/money-kit';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

const FIELD: Record<string, string> = {
  name: 'Name',
  number: 'Number',
  expiry: 'Valid till',
  cvv: 'CVV',
};

type Shown = { card: string; field: string; value: string }[];

/** "ICICI Coral ··7719" → the name, the last digits and a colour from the bank's first word. */
const cardOf = (label: string | undefined) => {
  const m = /^(.*?)\s*··\s*(\d{2,4})$/.exec(label ?? '');
  const name = (m ? m[1] : label) || 'A card';
  const bank = name.split(/\s+/)[0]?.toLowerCase();
  return { name, last4: m?.[2] ?? null, colour: faceColour(bank) };
};
const networkOf = (n: string) => {
  const d = n.replace(/\D/g, '');
  return d.startsWith('4')
    ? 'visa'
    : /^(5[1-5]|2[2-7])/.test(d)
      ? 'mastercard'
      : /^3[47]/.test(d)
        ? 'amex'
        : /^(60|65|81|82|508)/.test(d)
          ? 'rupay'
          : null;
};
const clock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
    .toLowerCase();
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const both = (names: string[]) =>
  names.length <= 1
    ? (names[0] ?? 'a card')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The small card in a row: the bank's colour, credit-card proportions. */
function Mini({ colour, size = 68 }: { colour: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="flex-none rounded-[8px]"
      style={{
        width: size,
        height: size / 1.55,
        background: colour,
        boxShadow: '0 4px 10px rgba(23,23,26,.14)',
      }}
    />
  );
}

export default function CardLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [meta, setMeta] = useState<LinkMeta | 'gone' | null>(null);
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const master = useRef<Uint8Array | null>(null);
  const [opened, setOpened] = useState<(LinkOpened & { names: Record<string, string> }) | null>(null);
  const [ask, setAsk] = useState<{ id: string; at: number; cards: string[] } | null>(null);
  const [status, setStatus] = useState<LinkAskStatus['state'] | null>(null);
  const [shown, setShown] = useState<Shown>([]);
  const [until, setUntil] = useState<number | null>(null);
  const [total, setTotal] = useState(1);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    setKey(window.location.hash.slice(1) || null);
    api<LinkMeta>(`/l/${id}`, { auth: false }).then(setMeta, () => setMeta('gone'));
  }, [id]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // waiting for the owner, then showing until the minutes are up, then wiped
  useEffect(() => {
    if (!ask || !opened) return;
    let stop = false;
    const tick = async () => {
      try {
        const s = await api<LinkAskStatus>(`/l/${id}/asks/${ask.id}?session=${opened.session}`, {
          auth: false,
        });
        if (stop) return;
        setStatus(s.state);
        if (s.state === 'allowed' && master.current) {
          const out: Shown = [];
          for (const p of s.parts)
            out.push({ card: p.card, field: p.field, value: await openPart(master.current, id, p) });
          if (stop) return;
          setShown(out);
          const u = Date.parse(s.shownUntil!);
          setUntil((was) => {
            if (was !== u) setTotal(Math.max(1, Math.round((u - Date.now()) / 1000)));
            return u;
          });
        } else if (s.state !== 'asking') {
          setShown([]);
          setUntil(null);
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 410) setMeta('gone');
        setShown([]);
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [ask, opened, id]);

  const hide = () => {
    setShown([]);
    setUntil(null);
    setAsk(null);
    setStatus('over');
  };
  useEffect(() => {
    if (until && now >= until) hide();
  }, [now, until]);

  const askFor = async (cards: string[] | null, all: string[]) => {
    if (!opened) return;
    setShown([]);
    setUntil(null);
    setErr(null);
    setStatus('asking');
    try {
      const r = await api<{ askId: string }>(`/l/${id}/ask`, {
        method: 'POST',
        auth: false,
        body: { session: opened.session, cards },
      });
      setAsk({ id: r.askId, at: Date.now(), cards: cards ?? all });
    } catch (e) {
      setStatus(null);
      setErr((e as Error).message);
    }
  };

  const copy = async (k: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(k);
      setTimeout(() => setCopied((c) => (c === k ? null : c)), 1600);
      // the clipboard clears itself after a minute, where the browser lets a page write to it
      setTimeout(() => void navigator.clipboard.writeText('').catch(() => undefined), 60_000);
    } catch {
      setErr('This browser didn’t allow copying. Select the text instead.');
    }
  };

  const from = meta && meta !== 'gone' && meta.from ? meta.from : null;
  const who = from ?? 'The sender';
  const whoLow = from ?? 'the sender';

  const shell = (children: React.ReactNode, foot?: React.ReactNode) => (
    <div className="min-h-dvh bg-orv-bg">
      <header className="border-b border-orv-line">
        <div className="mx-auto flex h-14 w-full max-w-[520px] items-center px-4">
          <span className="flex-1 text-[15px] font-semibold tracking-[.12em]">ORVYN</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orv-sunken px-3 py-1 text-[13px] text-orv-text2">
            <Lock size={13} aria-hidden /> End-to-end encrypted
          </span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[520px] flex-col gap-3.5 px-4 pb-10 pt-4">
        {children}
        {foot}
      </main>
    </div>
  );

  const ended = (title: string, text: string) =>
    shell(
      <Panel className="flex flex-col items-center px-6 py-8 text-center">
        <Tile soft="neutral" size={56}>
          <Link2Off size={24} />
        </Tile>
        <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.01em]">{title}</h1>
        <p className="mt-2 text-[15px] leading-[1.5] text-orv-text2">{text}</p>
      </Panel>,
    );

  if (meta === 'gone') return ended('This link has ended', 'Ask the person who sent it for a new one.');
  if (key === null)
    return ended(
      'Part of the link is missing',
      'Open the whole link, as it was sent, including the part after #.',
    );
  if (!meta || key === undefined)
    return shell(
      <div className="skeleton h-[420px] w-full !rounded-[20px]" aria-busy aria-label="Opening the link" />,
    );

  if (!opened)
    return shell(
      <Panel className="px-5 pb-5 pt-7">
        <form
          className="flex flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr(null);
            try {
              const m = await linkMaster(key, pass.trim(), meta.salt, meta.kdf);
              const o = await api<LinkOpened>(`/l/${id}/open`, {
                method: 'POST',
                auth: false,
                body: { check: m.check },
              });
              master.current = m.master;
              const names: Record<string, string> = {};
              for (const l of o.labels) names[l.card] = await openPart(m.master, id, l);
              setPass('');
              setOpened({ ...o, names });
            } catch (e2) {
              if (e2 instanceof ApiError && e2.status === 410) setMeta('gone');
              else {
                setErr((e2 as Error).message);
                const left = /(\d+) tries? left/.exec((e2 as Error).message);
                if (left) setMeta({ ...meta, triesLeft: Number(left[1]) });
              }
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="flex justify-center">
            <Tile soft="accent" size={60}>
              <CreditCard size={26} />
            </Tile>
          </div>
          <h1 className="mt-4 text-balance text-center text-[24px] font-semibold leading-[1.3] tracking-[-0.01em]">
            {who} shared card details with you
          </h1>
          <p className="mt-2 text-center text-[15px] leading-[1.5] text-orv-text2">
            Type the password {from ?? 'you were given'}
            {from ? ' gave you' : ''}. This link ends at {clock(meta.endsAt)}.
          </p>
          <label htmlFor="link-pass" className="mb-2 mt-6 text-[15px] text-orv-text2">
            Password
          </label>
          <input
            id="link-pass"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            value={pass}
            aria-invalid={err ? true : undefined}
            aria-describedby="link-pass-note"
            placeholder="Three words and a number"
            onChange={(e) => {
              setPass(e.target.value);
              if (err) setErr(null);
            }}
            className={cn(
              'h-[56px] w-full rounded-[14px] border bg-orv-sunken px-4 text-[16px] outline-none transition-[border,box-shadow] placeholder:text-orv-text3 focus:border-orv-accent focus:bg-orv-surface focus:ring-4 focus:ring-orv-accent/15',
              err ? 'border-orv-danger' : 'border-orv-line-strong',
            )}
          />
          {err ? (
            <p role="alert" className="mt-2 text-[14px] text-orv-danger">
              {err}
            </p>
          ) : null}
          <Btn
            type="submit"
            tone="primary"
            size="lg"
            className="mt-3.5 w-full"
            busy={busy}
            disabled={!pass.trim()}
          >
            {busy ? 'Opening…' : 'Open'}
          </Btn>
          <p id="link-pass-note" className="mt-3 text-center text-[14px] text-orv-text2">
            {meta.triesLeft} {meta.triesLeft === 1 ? 'try' : 'tries'}. After that the link closes and {whoLow}{' '}
            is told.
          </p>
        </form>
      </Panel>,
      <ul className="mt-1 flex flex-col gap-2.5 px-1 text-[15px] text-orv-text2">
        {[
          [Smartphone, `${who} is asked on their phone before anything shows.`],
          [Timer, 'What you see hides again after a few minutes.'],
          [EyeOff, 'ORVYN can’t read these details. Only this page can, with the password.'],
        ].map(([Icon, text]) => {
          const I = Icon as typeof Lock;
          return (
            <li key={text as string} className="flex gap-3">
              <I size={18} aria-hidden className="mt-0.5 flex-none" />
              <span>{text as string}</span>
            </li>
          );
        })}
      </ul>,
    );

  const cards = [...new Set([...Object.keys(opened.names), ...opened.fields.map((f) => f.card)])];
  const fieldsOf = (c: string) => new Set(opened.fields.filter((f) => f.card === c).map((f) => f.field));
  const asking = status === 'asking';
  const waitLeft = ask ? Math.max(0, Math.round((ask.at + LINK_ASK_SECONDS * 1000 - now) / 1000)) : 0;
  const visible = shown.length && until ? cards.filter((c) => shown.some((s) => s.card === c)) : [];
  const others = cards.filter((c) => !visible.includes(c));
  const left = until ? Math.max(0, Math.round((until - now) / 1000)) : 0;

  const askRow = (c: string, small = false) => {
    const k = cardOf(opened.names[c]);
    return (
      <li key={c} className="flex items-center gap-3.5 border-t border-orv-line py-3 first:border-t-0">
        <Mini colour={k.colour} size={small ? 46 : 68} />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate font-semibold', small ? 'text-[15px]' : 'text-[17px]')}>
            {k.name}
          </span>
          {k.last4 ? <span className="tabular block text-[15px] text-orv-text2">··{k.last4}</span> : null}
        </span>
        <Btn
          size={small ? 'md' : 'lg'}
          className={small ? '' : '!h-11'}
          disabled={asking}
          onClick={() => void askFor([c], cards)}
        >
          Ask to see
        </Btn>
      </li>
    );
  };

  const note = (title: string, text: string) => (
    <Panel className="flex flex-col items-center px-6 py-7 text-center" label={title}>
      <h2 className="text-[20px] font-semibold">{title}</h2>
      <p className="mt-1.5 text-[15px] leading-[1.5] text-orv-text2">{text}</p>
    </Panel>
  );

  return shell(
    <>
      {visible.length ? (
        <Panel label="Shown now" className="flex flex-col gap-0 p-4">
          <div className="flex items-center text-[14px]">
            <span className="flex-1 text-orv-text2">Hides in</span>
            <span className="tabular font-semibold" aria-live="off">
              {mmss(left)}
            </span>
          </div>
          <div className="mt-2 h-[5px] overflow-hidden rounded-full bg-orv-sunken" aria-hidden>
            <div
              className="h-full rounded-full bg-orv-accent-fill transition-[width] duration-1000 ease-linear"
              style={{ width: `${Math.min(100, (left / total) * 100)}%` }}
            />
          </div>
          {visible.map((c, ci) => {
            const k = cardOf(opened.names[c]);
            const v = (f: string) => shown.find((s) => s.card === c && s.field === f)?.value;
            const had = fieldsOf(c);
            const number = v('number');
            const photo = (side: 'front' | 'back') => {
              const p = v(side);
              return p ? (
                <img
                  key={side}
                  alt={`${side === 'front' ? 'Front' : 'Back'} of ${k.name}`}
                  src={`data:${p.split(';')[0]};base64,${p.slice(p.indexOf(';') + 1)}`}
                  className="aspect-[1.586] w-full rounded-[12px] border border-orv-line object-cover"
                />
              ) : (
                <div
                  key={side}
                  className="flex aspect-[1.586] w-full items-center justify-center rounded-[12px] bg-orv-sunken px-3 text-center text-[13px] text-orv-text2"
                >
                  {side === 'front' ? 'Front' : 'Back'} photo {had.has(side) ? 'not asked for' : 'not shared'}
                </div>
              );
            };
            return (
              <section
                key={c}
                aria-label={k.name}
                className={cn(
                  'flex flex-col',
                  ci > 0 && 'mt-5 border-t border-orv-line pt-5',
                  ci === 0 && 'mt-4',
                )}
              >
                <CardFace
                  name={k.name}
                  sub={v('name')?.toUpperCase() ?? null}
                  colour={k.colour}
                  width="100%"
                  digits="long"
                  last4={k.last4}
                  number={number ? groupNumber(number) : null}
                  network={number ? networkOf(number) : null}
                  className="!rounded-[18px] [&_.tabular]:text-[19px]"
                />
                <dl className="mt-3 flex flex-col">
                  {(['name', 'number', 'expiry', 'cvv'] as const).map((f) => {
                    const val = v(f);
                    const shownVal = val ? (f === 'number' ? groupNumber(val) : val) : null;
                    return (
                      <div
                        key={f}
                        className="flex min-h-[50px] items-center gap-2.5 border-t border-orv-line py-1.5"
                      >
                        <dt className="w-[68px] flex-none text-[14px] text-orv-text2">{FIELD[f]}</dt>
                        {shownVal ? (
                          <>
                            <dd className="tabular min-w-0 flex-1 select-all whitespace-nowrap text-[14.5px] font-semibold">
                              {shownVal}
                            </dd>
                            <Btn
                              size="sm"
                              aria-label={`Copy ${FIELD[f].toLowerCase()} of ${k.name}`}
                              onClick={() => void copy(`${c}:${f}`, val!)}
                            >
                              {copied === `${c}:${f}` ? (
                                <Check size={15} aria-hidden />
                              ) : (
                                <Copy size={15} aria-hidden />
                              )}
                              {copied === `${c}:${f}` ? 'Copied' : 'Copy'}
                            </Btn>
                          </>
                        ) : (
                          <dd className="min-w-0 flex-1 text-[14px] text-orv-text2">
                            {had.has(f) ? 'Not asked for this time' : `${who} didn’t share this`}
                          </dd>
                        )}
                      </div>
                    );
                  })}
                </dl>
                <div className="mt-2 grid grid-cols-2 gap-2.5">
                  {photo('front')}
                  {photo('back')}
                </div>
              </section>
            );
          })}
          <Btn size="lg" className="mt-4 !h-12 w-full" onClick={hide}>
            <EyeOff size={17} aria-hidden /> Hide now
          </Btn>
        </Panel>
      ) : null}

      {visible.length && others.length ? (
        <Panel title={`The other ${others.length}`} className="pb-2">
          <ul aria-label="Other cards">{others.map((c) => askRow(c, true))}</ul>
        </Panel>
      ) : null}

      {!visible.length ? (
        <Panel
          title={
            <span className="text-[19px]">{cards.length === 1 ? '1 card' : `${cards.length} cards`}</span>
          }
          label="Cards"
          sub={
            <span className="text-[15px] leading-[1.5]">
              {cards.length > 1 ? 'Ask for one, or for all of them. ' : ''}
              {who} decides what you see.
            </span>
          }
          className="pb-4"
        >
          <ul aria-label="Cards">{cards.map((c) => askRow(c))}</ul>
          {cards.length > 1 ? (
            <Btn
              tone="primary"
              size="lg"
              className="mt-2 !h-14 w-full !text-[16px]"
              disabled={asking}
              onClick={() => void askFor(null, cards)}
            >
              Ask for all {cards.length}
            </Btn>
          ) : null}
          {err ? (
            <p role="alert" className="mt-3 text-[14px] text-orv-danger">
              {err}
            </p>
          ) : null}
        </Panel>
      ) : null}

      {asking && ask ? (
        <Panel className="flex flex-col items-center px-6 py-7 text-center" label="Waiting">
          <div role="status" className="flex flex-col items-center">
            <svg
              width="68"
              height="68"
              viewBox="0 0 68 68"
              aria-hidden
              className="animate-spin [animation-duration:1.4s]"
            >
              <circle cx="34" cy="34" r="30" fill="none" strokeWidth="4" className="stroke-orv-accent-soft" />
              <circle
                cx="34"
                cy="34"
                r="30"
                fill="none"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="60 200"
                className="stroke-orv-accent-fill"
              />
            </svg>
            <h2 className="mt-4 text-[22px] font-semibold">Waiting for {from ?? 'the sender'}</h2>
            <p className="mt-1.5 text-[15px] leading-[1.5] text-orv-text2">
              You asked for {both(ask.cards.map((c) => cardOf(opened.names[c]).name))}.{' '}
              {from ? `${from}’s` : 'Their'} phone is asking them now. If there’s no answer in{' '}
              {mmss(waitLeft)}, you can ask again.
            </p>
          </div>
          <Btn
            size="lg"
            className="mt-5 !h-12 px-6"
            onClick={() => {
              setAsk(null);
              setStatus(null);
            }}
          >
            Cancel
          </Btn>
        </Panel>
      ) : status === 'denied' ? (
        note(`${who} said no`, 'Nothing was shown. You can ask again, or ask them directly.')
      ) : status === 'lapsed' ? (
        note('No answer in time', 'You can ask again.')
      ) : status === 'over' ? (
        note('Hidden again', 'The details are gone from this page. Ask again if you still need them.')
      ) : null}
    </>,
    visible.length ? (
      <p className="px-2 text-center text-[13px] text-orv-text2">
        Copy clears your clipboard after 60 seconds where the browser allows it.
      </p>
    ) : (
      <p className="px-2 text-center text-[13px] text-orv-text3">
        What you see can still be copied or photographed: please don’t keep it.
      </p>
    ),
  );
}
