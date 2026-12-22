'use client';

/**
 * Card details and sharing them (spec 0034 §4, ADR-0025). Details live only in the Vault (a `card` item): opening asks
 * for the Vault password every time and closes after 30 seconds; a copied number is cleared. Sharing builds one
 * message (WhatsApp from the web is text only) or a secure link sealed here, opened only with its password and the
 * owner's OK each time. The PIN is never offered; CVV and the back photo are off at first and warn.
 */
import {
  type Account,
  LINK_ENDS,
  type LinkAskView,
  type LinkField,
  type LinkView,
  formatMoney,
} from '@orvyn/contracts';
import {
  cardMessage,
  SHARE_DEFAULT,
  SHARE_LABEL,
  SHARE_PARTS,
  SHARE_RISKY,
  type ShareCard,
  type SharePart,
  type SharePick,
} from '@orvyn/money';
import { linkWords, sealLink, type LinkPart } from '@orvyn/vault-crypto';
import { AlertTriangle, Copy, CreditCard, Eye, Link2, Lock, MessageCircle, Share2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Label, Segmented, Sheet, Switch, useToast } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { useVaultMaybe } from '@/lib/vault';
import type { VaultPayload } from '@/lib/vault-items';

const OPEN_SECONDS = 30;
const PHOTO_MAX = 1_000_000;
const COPY_CLEAR_MS = 60_000;
const ENDS_LABEL: Record<(typeof LINK_ENDS)[number], string> = {
  '15m': '15 minutes',
  '1h': '1 hour',
  '1d': '1 day',
};
const FIELD_LABEL: Record<LinkField, string> = {
  label: 'Name',
  name: 'Name on card',
  number: 'Card number',
  expiry: 'Valid till',
  cvv: 'CVV',
  front: 'Front photo',
  back: 'Back photo',
};
const PART_FIELD: Record<SharePart, LinkField> = {
  name: 'name',
  number: 'number',
  expiry: 'expiry',
  cvv: 'cvv',
  front: 'front',
  back: 'back',
};
const last4 = (n?: string) => (n ?? '').replace(/\D/g, '').slice(-4);
const photoOf = (p: VaultPayload | undefined, side: 'front' | 'back') =>
  p?.attachments?.find((a) => a.side === side);

/** The Vault password, asked again every time card details open (or a share or an OK is made). */
function VaultGate({ why, onOpen }: { why: string; onOpen(): void }) {
  const vault = useVaultMaybe();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!vault)
    return (
      <p className="text-body text-orv-text2">Card details live in the Vault, which isn’t on for you.</p>
    );
  if (vault.status === 'none')
    return (
      <p className="text-body text-orv-text2">
        Card details live in the Vault.{' '}
        <Link href="/vault" className="text-orv-accent">
          Set up your Vault
        </Link>{' '}
        first.
      </p>
    );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await vault.unlock(pass);
          setPass('');
          onOpen();
        } catch {
          setErr('That isn’t your Vault password.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="flex items-center gap-2 text-callout text-orv-text2">
        <Lock size={14} aria-hidden /> {why}
      </p>
      <Field label="Vault password" error={err}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={pass}
            onChange={(e) => setPass(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="primary" disabled={!pass || busy}>
        Unlock
      </Button>
    </form>
  );
}

/** "Your cards": each card, its details from the Vault, and choosing several to share at once. */
export function YourCards() {
  const { accounts } = useMoney();
  const vault = useVaultMaybe();
  const cards = accounts.filter((a) => a.kind === 'card' && !a.archived);
  const [open, setOpen] = useState<Account | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [sharing, setSharing] = useState<string[] | null>(null);
  const [bump, setBump] = useState(0);
  if (!cards.length) return null;
  return (
    <section aria-label="Your cards" className="card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CreditCard size={16} className="text-orv-text2" aria-hidden />
          <h2 className="text-title3">Your cards</h2>
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={!chosen.length || !vault}
          onClick={() => setSharing(chosen)}
        >
          <Share2 size={14} aria-hidden /> Share {chosen.length > 1 ? `${chosen.length} cards` : 'details'}
        </Button>
      </div>
      <ul className="flex flex-col">
        {cards.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-1.5">
            <input
              type="checkbox"
              className="size-4 accent-[var(--orv-accent)]"
              aria-label={`Choose ${a.name}`}
              checked={chosen.includes(a.id)}
              onChange={(e) =>
                setChosen((c) => (e.target.checked ? [...c, a.id] : c.filter((x) => x !== a.id)))
              }
            />
            <span className="min-w-0 flex-1">
              <span className="block text-body">
                {a.name}
                {a.last4 ? <span className="text-orv-text3"> ··{a.last4}</span> : null}
              </span>
              <span className="block text-caption text-orv-text3">
                {a.vaultItemId ? 'Details in the Vault' : 'No details kept'}
                {a.dueDay ? ` · pay by the ${a.dueDay}${a.remindDue ? ', reminded' : ''}` : ''}
                {a.cashChargeBp !== null && a.cashChargeBp !== undefined
                  ? ` · cash ${a.cashChargeBp / 100} %`
                  : ''}
                {a.yearlyFeeMinor ? ` · fee ${formatMoney(a.yearlyFeeMinor)} a year` : ''}
              </span>
            </span>
            <Button size="sm" variant="ghost" aria-label={`Details of ${a.name}`} onClick={() => setOpen(a)}>
              <Eye size={14} aria-hidden /> Details
            </Button>
          </li>
        ))}
      </ul>
      {open ? <CardDetailsSheet account={open} onClose={() => setOpen(null)} /> : null}
      {sharing ? (
        <ShareCardsSheet
          ids={sharing}
          onClose={() => {
            setSharing(null);
            setChosen([]);
            setBump((n) => n + 1);
          }}
        />
      ) : null}
      <SharedLinks bump={bump} />
    </section>
  );
}

/** One card's details: unlocked each time, shown for 30 seconds. Added or changed here too. */
function CardDetailsSheet({ account, onClose }: { account: Account; onClose(): void }) {
  const vault = useVaultMaybe();
  const { saveAccount } = useMoney();
  const toast = useToast();
  const [unlocked, setUnlocked] = useState(false);
  const [editing, setEditing] = useState(false);
  const [left, setLeft] = useState(OPEN_SECONDS);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [savedId, setSavedId] = useState<string | null>(null);
  const item = vault?.items.find((i) => i.id === (savedId ?? account.vaultItemId));
  useEffect(() => {
    if (!unlocked || editing) return;
    setLeft(OPEN_SECONDS);
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [unlocked, editing]);
  useEffect(() => {
    if (left <= 0) onClose();
  }, [left, onClose]);
  const f = item?.payload.fields ?? {};
  const row = (key: string, label: string, secret: boolean) =>
    f[key] ? (
      <li key={key} className="flex items-center gap-3 py-1.5">
        <span className="w-28 shrink-0 text-callout text-orv-text2">{label}</span>
        <span className="tabular min-w-0 flex-1 truncate text-body">
          {secret && !shown[key] ? '•'.repeat(Math.min(12, f[key]!.length)) : f[key]}
        </span>
        {secret ? (
          <Button size="sm" variant="ghost" onClick={() => setShown((s) => ({ ...s, [key]: !s[key] }))}>
            {shown[key] ? 'Hide' : 'Show'}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            await vault?.copySecret(f[key]!);
            toast({ title: `${label} copied`, body: 'The clipboard clears itself.' });
          }}
        >
          <Copy size={14} aria-hidden />
        </Button>
      </li>
    ) : null;
  return (
    <Sheet
      open
      onClose={onClose}
      title={account.name}
      subtitle={unlocked && !editing ? `Closes in ${left} s` : 'Card details, from your Vault'}
    >
      {!unlocked ? (
        <VaultGate
          why="Card details open with your Vault password, every time."
          onOpen={() => setUnlocked(true)}
        />
      ) : editing || !item ? (
        <CardDetailsForm
          account={account}
          payload={item?.payload}
          onSaved={async (payload) => {
            const id = await vault!.saveItem(item?.id ?? null, payload);
            if (id !== account.vaultItemId) await saveAccount(account.id, { vaultItemId: id });
            setSavedId(id);
            toast({ title: 'Kept in your Vault', tone: 'success' });
            setEditing(false);
          }}
          onCancel={() => (item ? setEditing(false) : onClose())}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ul className="flex flex-col">
            {row('holder', 'Name on card', false)}
            {row('number', 'Card number', true)}
            {row('expiry', 'Valid till', false)}
            {row('cvv', 'CVV', true)}
            {row('pin', 'PIN', true)}
          </ul>
          <div className="flex flex-wrap gap-3">
            {(['front', 'back'] as const).map((side) => {
              const p = photoOf(item.payload, side);
              return p ? (
                <img
                  key={side}
                  alt={`${side === 'front' ? 'Front' : 'Back'} of ${account.name}`}
                  src={`data:${p.mime};base64,${p.data}`}
                  className="h-32 rounded-orv-md border border-orv-line object-contain"
                />
              ) : null;
            })}
          </div>
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              Change details
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function CardDetailsForm({
  account,
  payload,
  onSaved,
  onCancel,
}: {
  account: Account;
  payload?: VaultPayload;
  onSaved(p: VaultPayload): Promise<void>;
  onCancel(): void;
}) {
  const toast = useToast();
  const f0 = payload?.fields ?? {};
  const [f, setF] = useState<Record<string, string>>({
    holder: f0.holder ?? '',
    number: f0.number ?? '',
    expiry: f0.expiry ?? '',
    cvv: f0.cvv ?? '',
    pin: f0.pin ?? '',
  });
  const [photos, setPhotos] = useState(payload?.attachments ?? []);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const pick = async (side: 'front' | 'back', file: File | undefined) => {
    if (!file) return;
    if (file.size > PHOTO_MAX) {
      toast({
        title: 'Photo too large',
        body: 'Up to 1 MB. A phone photo at lower quality fits.',
        tone: 'danger',
      });
      return;
    }
    const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
    setPhotos((ps) => [
      ...ps.filter((p) => p.side !== side),
      { name: `${side}.${file.type.split('/')[1] ?? 'jpg'}`, mime: file.type || 'image/jpeg', data, side },
    ]);
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        await onSaved({
          kind: 'card',
          title: payload?.title || account.name,
          fields: Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim())),
          notes: payload?.notes ?? '',
          attachments: photos,
          updatedAt: new Date().toISOString(),
        });
      }}
    >
      <Field label="Name on card">
        {(id) => <Input id={id} value={f.holder} onChange={set('holder')} />}
      </Field>
      <Field label="Card number">
        {(id) => (
          <Input id={id} inputMode="numeric" autoComplete="off" value={f.number} onChange={set('number')} />
        )}
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Valid till (MM/YY)">
          {(id) => <Input id={id} value={f.expiry} onChange={set('expiry')} />}
        </Field>
        <Field label="CVV">
          {(id) => <Input id={id} inputMode="numeric" type="password" value={f.cvv} onChange={set('cvv')} />}
        </Field>
        <Field label="PIN">
          {(id) => <Input id={id} inputMode="numeric" type="password" value={f.pin} onChange={set('pin')} />}
        </Field>
      </div>
      <div className="flex flex-wrap gap-3">
        {(['front', 'back'] as const).map((side) => (
          <label key={side} className="flex flex-col gap-1 text-callout">
            {side === 'front' ? 'Front photo' : 'Back photo'}
            {photos.some((p) => p.side === side) ? (
              <span className="text-caption text-orv-text2">Kept</span>
            ) : null}
            <input
              type="file"
              accept="image/*"
              aria-label={side === 'front' ? 'Front photo' : 'Back photo'}
              onChange={(e) => void pick(side, e.target.files?.[0])}
            />
          </label>
        ))}
      </div>
      <p className="text-caption text-orv-text2">
        Encrypted here before it leaves this browser. ORVYN can’t read it.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary">
          Keep in Vault
        </Button>
      </div>
    </form>
  );
}

type Method = 'whatsapp' | 'link' | 'copy';

/** Share one card or several: what goes, and how. */
function ShareCardsSheet({ ids, onClose }: { ids: string[]; onClose(): void }) {
  const { accounts } = useMoney();
  const vault = useVaultMaybe();
  const toast = useToast();
  const [unlocked, setUnlocked] = useState(false);
  const [pick, setPick] = useState<SharePick>(SHARE_DEFAULT);
  const [method, setMethod] = useState<Method>('whatsapp');
  const cards = ids.map((id) => accounts.find((a) => a.id === id)).filter((a): a is Account => !!a);
  const withItem = cards.map((a) => ({ a, item: vault?.items.find((i) => i.id === a.vaultItemId) }));
  const missing = withItem.filter((x) => !x.item).map((x) => x.a.name);
  const ready = withItem.filter((x) => x.item);
  const shareCards: ShareCard[] = ready.map(({ a, item }) => ({
    title: a.name,
    network: a.network,
    holder: item!.payload.fields.holder,
    number: item!.payload.fields.number,
    expiry: item!.payload.fields.expiry,
    cvv: item!.payload.fields.cvv,
  }));
  const text = cardMessage(shareCards, pick);
  const risky = SHARE_RISKY.filter((p) => pick[p]);
  return (
    <Sheet
      open
      onClose={onClose}
      title={cards.length > 1 ? `Share ${cards.length} cards` : `Share ${cards[0]?.name ?? 'card'}`}
      subtitle="Choose what goes. The PIN is never shared."
    >
      {!unlocked ? (
        <VaultGate why="Sharing needs your Vault password first." onOpen={() => setUnlocked(true)} />
      ) : (
        <div className="flex flex-col gap-4">
          {missing.length ? (
            <p className="text-callout text-orv-warning">
              No details kept for {missing.join(', ')}: left out.
            </p>
          ) : null}
          <ul aria-label="What goes" className="flex flex-col">
            {SHARE_PARTS.map((p) => (
              <li key={p} className="flex items-center justify-between gap-3 py-1">
                <span className="text-body">{SHARE_LABEL[p]}</span>
                <Switch
                  label={SHARE_LABEL[p]}
                  checked={pick[p]}
                  onChange={(v) => setPick({ ...pick, [p]: v })}
                />
              </li>
            ))}
          </ul>
          {risky.length ? (
            <p role="alert" className="flex items-start gap-2 text-callout text-orv-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              {risky.map((p) => SHARE_LABEL[p]).join(' and ')}: with {risky.length > 1 ? 'these' : 'this'},
              anyone who sees it can pay with the card.
            </p>
          ) : null}
          <Segmented<Method>
            label="How"
            value={method}
            onChange={setMethod}
            options={[
              { value: 'whatsapp', label: 'WhatsApp' },
              { value: 'link', label: 'Secure link' },
              { value: 'copy', label: 'Copy text' },
            ]}
          />
          {method === 'whatsapp' ? (
            <div className="flex flex-col gap-2">
              <pre className="whitespace-pre-wrap rounded-orv-md bg-orv-fill p-3 text-callout">{text}</pre>
              <p className="text-caption text-orv-text2">
                From the web WhatsApp takes text only: photos go by secure link. A message stays in the chat
                and its backups for good.
              </p>
              <Button
                variant="primary"
                disabled={!ready.length}
                onClick={() =>
                  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
                }
              >
                <MessageCircle size={14} aria-hidden /> Open WhatsApp
              </Button>
            </div>
          ) : method === 'copy' ? (
            <div className="flex flex-col gap-2">
              <pre className="whitespace-pre-wrap rounded-orv-md bg-orv-fill p-3 text-callout">{text}</pre>
              <Button
                variant="primary"
                disabled={!ready.length}
                onClick={async () => {
                  await navigator.clipboard.writeText(text);
                  setTimeout(() => navigator.clipboard.writeText('').catch(() => undefined), COPY_CLEAR_MS);
                  toast({ title: 'Copied', body: 'The clipboard clears itself in a minute.' });
                }}
              >
                <Copy size={14} aria-hidden /> Copy the text
              </Button>
            </div>
          ) : (
            <SecureLink cards={ready.map((x) => ({ a: x.a, payload: x.item!.payload }))} pick={pick} />
          )}
        </div>
      )}
    </Sheet>
  );
}

/** A link for someone without ORVYN: sealed here, opened with its password and your OK each time. */
function SecureLink({ cards, pick }: { cards: { a: Account; payload: VaultPayload }[]; pick: SharePick }) {
  const toast = useToast();
  const [ends, setEnds] = useState<(typeof LINK_ENDS)[number]>('1h');
  const [view, setView] = useState<'2' | '5' | '15'>('2');
  const [words, setWords] = useState(() => linkWords());
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ url: string; password: string } | null>(null);
  if (made)
    return (
      <div className="flex flex-col gap-3">
        <Field label="Link">
          {(id) => <Input id={id} readOnly value={made.url} onFocus={(e) => e.target.select()} />}
        </Field>
        <Field label="Password" hint="Send it another way than the link: a call, or another app.">
          {(id) => <Input id={id} readOnly value={made.password} />}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(made.url);
              toast({ title: 'Link copied' });
            }}
          >
            <Copy size={14} aria-hidden /> Copy link
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              window.open(
                `https://wa.me/?text=${encodeURIComponent(`Card details, for a short while: ${made.url}`)}`,
                '_blank',
                'noopener',
              )
            }
          >
            <MessageCircle size={14} aria-hidden /> Send the link by WhatsApp
          </Button>
        </div>
        <p className="text-caption text-orv-text2">
          Each time they ask, your phone asks you. What they see can still be copied or photographed;
          screenshots can’t be blocked in someone else’s browser.
        </p>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!cards.length || !words.trim()) return;
        setBusy(true);
        try {
          const id = crypto.randomUUID();
          const parts: LinkPart[] = [];
          for (const { a, payload } of cards) {
            const f = payload.fields;
            parts.push({ card: a.id, field: 'label', value: `${a.name} ··${a.last4 || last4(f.number)}` });
            if (pick.name && f.holder) parts.push({ card: a.id, field: 'name', value: f.holder });
            if (pick.number && f.number) parts.push({ card: a.id, field: 'number', value: f.number });
            if (pick.expiry && f.expiry) parts.push({ card: a.id, field: 'expiry', value: f.expiry });
            if (pick.cvv && f.cvv) parts.push({ card: a.id, field: 'cvv', value: f.cvv });
            for (const side of ['front', 'back'] as const) {
              const p = photoOf(payload, side);
              if (pick[side] && p)
                parts.push({ card: a.id, field: PART_FIELD[side], value: `${p.mime};${p.data}` });
            }
          }
          const sealed = await sealLink(id, parts, words.trim());
          const photos = sealed.parts.filter((p) => p.field === 'front' || p.field === 'back');
          await api('/vault/links', {
            method: 'POST',
            body: {
              id,
              salt: sealed.salt,
              kdf: sealed.kdf,
              check: sealed.check,
              ends,
              viewMinutes: Number(view),
              cardIds: cards.map((c) => c.a.id),
              parts: sealed.parts.filter((p) => !photos.includes(p)),
            },
          });
          for (const p of photos)
            await api(`/vault/links/${id}/parts`, { method: 'POST', body: { parts: [p] } });
          setMade({ url: `${location.origin}/l/${id}#${sealed.linkKey}`, password: words.trim() });
        } catch (err) {
          toast({ title: 'The link wasn’t made', body: (err as Error).message, tone: 'danger' });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ends after">
          {(id) => (
            <select
              id={id}
              className="h-10 rounded-orv-md border border-orv-line bg-orv-surface px-3 text-body"
              value={ends}
              onChange={(e) => setEnds(e.target.value as typeof ends)}
            >
              {LINK_ENDS.map((x) => (
                <option key={x} value={x}>
                  {ENDS_LABEL[x]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Each OK shows for">
          {(id) => (
            <select
              id={id}
              className="h-10 rounded-orv-md border border-orv-line bg-orv-surface px-3 text-body"
              value={view}
              onChange={(e) => setView(e.target.value as typeof view)}
            >
              <option value="2">2 minutes</option>
              <option value="5">5 minutes</option>
              <option value="15">15 minutes</option>
            </select>
          )}
        </Field>
      </div>
      <Field label="Password" hint="Four words made for them, or your own.">
        {(id) => (
          <div className="flex gap-2">
            <Input id={id} value={words} onChange={(e) => setWords(e.target.value)} />
            <Button type="button" variant="ghost" onClick={() => setWords(linkWords())}>
              New words
            </Button>
          </div>
        )}
      </Field>
      <Button type="submit" variant="primary" disabled={busy || !cards.length}>
        <Link2 size={14} aria-hidden /> {busy ? 'Sealing…' : 'Make the link'}
      </Button>
    </form>
  );
}

/** Shared links: each link and what happened; an ask is answered here with the Vault password. */
function SharedLinks({ bump }: { bump: number }) {
  const { accounts } = useMoney();
  const toast = useToast();
  const [links, setLinks] = useState<LinkView[] | null>(null);
  const [answering, setAnswering] = useState<{ link: LinkView; ask: LinkAskView } | null>(null);
  const load = useCallback(async () => {
    try {
      setLinks(await api<LinkView[]>('/vault/links'));
    } catch {
      setLinks([]);
    }
  }, []);
  const waiting = links?.some((l) => l.asks.some((a) => a.state === 'asking'));
  const anyOpen = links?.some((l) => l.state === 'open');
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), waiting ? 3000 : anyOpen ? 5000 : 30000);
    const focus = () => void load();
    window.addEventListener('focus', focus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', focus);
    };
  }, [load, waiting, anyOpen, bump]);
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'A card';
  if (!links?.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <Label>Shared links</Label>
      <ul aria-label="Shared links" className="flex flex-col gap-2">
        {links.map((l) => (
          <li key={l.id} className="rounded-orv-md border border-orv-line p-3">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-body">{l.cardIds.map(nameOf).join(', ')}</span>
                <span className="block text-caption text-orv-text3">
                  {l.state === 'open'
                    ? `Open till ${new Date(l.endsAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`
                    : l.endedBy === 'tries'
                      ? 'Closed after 5 wrong passwords'
                      : l.endedBy === 'owner'
                        ? 'Ended by you'
                        : 'Ended at its time'}
                  {l.tries ? ` · ${l.tries} wrong password${l.tries > 1 ? 's' : ''}` : ''}
                </span>
              </span>
              {l.state === 'open' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api(`/vault/links/${l.id}/end`, { method: 'POST' });
                    toast({ title: 'Link ended', body: 'Its sealed details are deleted.' });
                    void load();
                  }}
                >
                  End now
                </Button>
              ) : null}
            </div>
            {l.asks.length ? (
              <ul className="mt-2 flex flex-col gap-1">
                {l.asks.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-callout">
                    <span className={cn('min-w-0 flex-1', a.state === 'asking' && 'font-semibold')}>
                      {a.browser}
                      {a.place ? `, ${a.place}` : ''} asked for{' '}
                      {a.cards ? a.cards.map(nameOf).join(', ') : 'all'}{' '}
                      <span className="text-orv-text3">· {ASK_WORD[a.state]}</span>
                    </span>
                    {a.state === 'asking' ? (
                      <Button size="sm" variant="primary" onClick={() => setAnswering({ link: l, ask: a })}>
                        Review
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {answering ? (
        <AnswerSheet
          link={answering.link}
          ask={answering.ask}
          nameOf={nameOf}
          onClose={() => {
            setAnswering(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

const ASK_WORD: Record<LinkAskView['state'], string> = {
  asking: 'waiting for you',
  allowed: 'showing now',
  denied: 'you said no',
  lapsed: 'not answered in time',
  over: 'was shown',
};

/** Allow some of what was asked (untick any card or field), for some minutes; or say no. */
function AnswerSheet({
  link,
  ask,
  nameOf,
  onClose,
}: {
  link: LinkView;
  ask: LinkAskView;
  nameOf(id: string): string;
  onClose(): void;
}) {
  const toast = useToast();
  const [unlocked, setUnlocked] = useState(false);
  const asked = useMemo(
    () => link.fields.filter((f) => (ask.cards ?? link.cardIds).includes(f.card)),
    [link, ask],
  );
  const [allow, setAllow] = useState<string[]>(() =>
    asked.filter((f) => f.field !== 'cvv' && f.field !== 'back').map((f) => `${f.card}|${f.field}`),
  );
  const [minutes, setMinutes] = useState<'2' | '5' | '15'>(String(link.viewMinutes) as '2');
  const left = Math.max(0, Math.round((Date.parse(ask.createdAt) + 120_000 - Date.now()) / 1000));
  const send = async (yes: boolean) => {
    try {
      await api(`/vault/links/asks/${ask.id}/answer`, {
        method: 'POST',
        body: {
          allow: yes
            ? allow.map((k) => {
                const [card, field] = k.split('|');
                return { card, field };
              })
            : [],
          minutes: Number(minutes),
        },
      });
      toast({ title: yes ? `Shown for ${minutes} minutes` : 'Said no', tone: yes ? 'success' : 'neutral' });
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    }
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Someone asks to see card details"
      subtitle={`${ask.browser}${ask.place ? `, ${ask.place}` : ''} · ${left} s left to answer`}
    >
      {!unlocked ? (
        <VaultGate why="Allowing needs your Vault password." onOpen={() => setUnlocked(true)} />
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col">
            {asked.map((f) => {
              const k = `${f.card}|${f.field}`;
              return (
                <li key={k} className="flex items-center justify-between gap-3 py-1">
                  <span className="text-body">
                    {nameOf(f.card)}: {FIELD_LABEL[f.field]}
                  </span>
                  <Switch
                    label={`${nameOf(f.card)}: ${FIELD_LABEL[f.field]}`}
                    checked={allow.includes(k)}
                    onChange={(v) => setAllow((a) => (v ? [...a, k] : a.filter((x) => x !== k)))}
                  />
                </li>
              );
            })}
          </ul>
          <Segmented<'2' | '5' | '15'>
            label="Show for"
            value={minutes}
            onChange={setMinutes}
            options={[
              { value: '2', label: '2 min' },
              { value: '5', label: '5 min' },
              { value: '15', label: '15 min' },
            ]}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => void send(false)}>
              Don’t allow
            </Button>
            <Button variant="primary" disabled={!allow.length} onClick={() => void send(true)}>
              Allow {allow.length}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
