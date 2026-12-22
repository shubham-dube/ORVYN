'use client';

/**
 * Their page (spec 0034 §4, ADR-0025): someone without ORVYN opens a secure link to card details. The link key sits in
 * the #fragment (never sent to a server); with the password this browser works out the check value and opens the card
 * names. Anything more is asked for, and shows only after the owner says yes on their phone, only here, only for the
 * minutes they chose. Then it is wiped from the page.
 */
import { groupNumber } from '@orvyn/money';
import { LINK_ASK_SECONDS, type LinkAskStatus, type LinkOpened } from '@orvyn/contracts';
import { linkMaster, openPart } from '@orvyn/vault-crypto';
import { Lock } from 'lucide-react';
import { use, useEffect, useRef, useState } from 'react';
import { Logo } from '@/components/logo';
import { Glass } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';

const FIELD: Record<string, string> = {
  name: 'Name on card',
  number: 'Card number',
  expiry: 'Valid till',
  cvv: 'CVV',
  front: 'Front',
  back: 'Back',
};

type Shown = { card: string; field: string; value: string }[];

export default function CardLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [meta, setMeta] = useState<
    { salt: string; kdf: { ops: number; memKiB: number }; endsAt: string } | 'gone' | null
  >(null);
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const master = useRef<Uint8Array | null>(null);
  const [opened, setOpened] = useState<(LinkOpened & { names: Record<string, string> }) | null>(null);
  const [ask, setAsk] = useState<{ id: string; at: number } | null>(null);
  const [status, setStatus] = useState<LinkAskStatus['state'] | null>(null);
  const [shown, setShown] = useState<Shown>([]);
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setKey(window.location.hash.slice(1) || null);
    api<{ salt: string; kdf: { ops: number; memKiB: number }; endsAt: string }>(`/l/${id}`, {
      auth: false,
    }).then(setMeta, () => setMeta('gone'));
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
          setShown(out);
          setUntil(Date.parse(s.shownUntil!));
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

  useEffect(() => {
    if (until && now >= until) {
      setShown([]);
      setUntil(null);
      setStatus('over');
    }
  }, [now, until]);

  const askFor = async (cards: string[] | null) => {
    if (!opened) return;
    setShown([]);
    setUntil(null);
    setStatus('asking');
    try {
      const r = await api<{ askId: string }>(`/l/${id}/ask`, {
        method: 'POST',
        auth: false,
        body: { session: opened.session, cards },
      });
      setAsk({ id: r.askId, at: Date.now() });
    } catch (e) {
      setStatus(null);
      setErr((e as Error).message);
    }
  };

  const shell = (children: React.ReactNode) => (
    <main className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col gap-4 p-4">
      <div className="flex items-center gap-2 pt-2">
        <Logo size={24} />
        <span className="text-[13px] text-orv-text2">Card details, shared for a short while</span>
      </div>
      {children}
      <p className="text-caption text-orv-text3">
        Opened only with the password and the owner’s OK each time. What you see can still be copied or
        photographed: please don’t keep it.
      </p>
    </main>
  );

  if (meta === 'gone')
    return shell(
      <Glass level="halo" className="p-6 text-center">
        <h1 className="text-title font-semibold">This link has ended</h1>
        <p className="mt-2 text-small text-orv-text2">Ask the person who sent it for a new one.</p>
      </Glass>,
    );
  if (key === null)
    return shell(
      <Glass level="halo" className="p-6 text-center">
        <h1 className="text-title font-semibold">Part of the link is missing</h1>
        <p className="mt-2 text-small text-orv-text2">
          Open the whole link, as it was sent, including the part after #.
        </p>
      </Glass>,
    );
  if (!meta || key === undefined) return shell(<div className="skeleton h-48 w-full !rounded-orv-xl" />);

  if (!opened)
    return shell(
      <Glass level="pane" className="p-5">
        <form
          className="flex flex-col gap-3"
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
              else setErr((e2 as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h1 className="flex items-center gap-2 text-title3 font-semibold">
            <Lock size={16} aria-hidden /> Enter the password
          </h1>
          <Field label="Password" error={err} hint="You were given it separately from the link.">
            {(fid) => (
              <Input
                id={fid}
                autoComplete="off"
                autoFocus
                value={pass}
                onChange={(e) => setPass(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" disabled={!pass.trim() || busy}>
            {busy ? 'Opening…' : 'Open'}
          </Button>
        </form>
      </Glass>,
    );

  const cards = [...new Set([...Object.keys(opened.names), ...opened.fields.map((f) => f.card)])];
  const waitLeft = ask ? Math.max(0, Math.round((ask.at + LINK_ASK_SECONDS * 1000 - now) / 1000)) : 0;
  return shell(
    <>
      <Glass level="pane" className="flex flex-col gap-3 p-5">
        <h1 className="text-title3 font-semibold">Cards</h1>
        <ul aria-label="Cards" className="flex flex-col gap-2">
          {cards.map((c) => (
            <li key={c} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-body">{opened.names[c] ?? 'A card'}</span>
              <Button
                size="sm"
                variant="secondary"
                disabled={status === 'asking'}
                onClick={() => void askFor([c])}
              >
                Ask to see
              </Button>
            </li>
          ))}
        </ul>
        {cards.length > 1 ? (
          <Button variant="secondary" disabled={status === 'asking'} onClick={() => void askFor(null)}>
            Ask for all
          </Button>
        ) : null}
        {err ? <p className="text-callout text-orv-danger">{err}</p> : null}
      </Glass>
      {status === 'asking' ? (
        <Glass level="pane" className="p-5" role="status">
          <p className="text-body">Waiting for the owner’s OK on their phone… {waitLeft} s</p>
        </Glass>
      ) : status === 'denied' ? (
        <Glass level="pane" className="p-5" role="status">
          <p className="text-body">The owner said no.</p>
        </Glass>
      ) : status === 'lapsed' ? (
        <Glass level="pane" className="p-5" role="status">
          <p className="text-body">Not answered in time. You can ask again.</p>
        </Glass>
      ) : status === 'over' ? (
        <Glass level="pane" className="p-5" role="status">
          <p className="text-body">
            The time is up, and the details are gone from this page. Ask again if needed.
          </p>
        </Glass>
      ) : null}
      {shown.length && until ? (
        <Glass as="section" level="halo" className="flex flex-col gap-3 p-5" aria-label="Shown now">
          <p className="text-callout text-orv-text2">
            Shown for {Math.max(0, Math.round((until - now) / 1000))} s more
          </p>
          {cards
            .filter((c) => shown.some((s) => s.card === c))
            .map((c) => (
              <div key={c} className="flex flex-col gap-1">
                <h2 className="text-body font-semibold">{opened.names[c] ?? 'A card'}</h2>
                {shown
                  .filter((s) => s.card === c)
                  .map((s) =>
                    s.field === 'front' || s.field === 'back' ? (
                      <img
                        key={s.field}
                        alt={`${FIELD[s.field]} of the card`}
                        src={`data:${s.value.split(';')[0]};base64,${s.value.slice(s.value.indexOf(';') + 1)}`}
                        className="max-h-48 rounded-orv-md border border-orv-line object-contain"
                      />
                    ) : (
                      <p key={s.field} className="flex gap-3 text-body">
                        <span className="w-28 shrink-0 text-orv-text2">{FIELD[s.field] ?? s.field}</span>
                        <span className="tabular select-all">{s.field === 'number' ? groupNumber(s.value) : s.value}</span>
                      </p>
                    ),
                  )}
              </div>
            ))}
        </Glass>
      ) : null}
    </>,
  );
}
