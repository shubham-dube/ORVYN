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
import {
  AlarmClockPlus,
  AlertTriangle,
  BellRing,
  CalendarDays,
  Check,
  CircleStop,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Hash,
  ImageIcon,
  KeyRound,
  Link2,
  Lock,
  MessageCircle,
  Share2,
  ShieldAlert,
  User,
  X,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { CardFace, faceColour, SubHeader } from './money-kit';

const OPEN_SECONDS = 30;
/** a link's address, kept on the device that made it */
export const LINK_URL_KEY = 'orvyn.link.';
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
function SecureLink({
  cards,
  pick,
  onMade,
}: {
  cards: { a: Account; payload: VaultPayload }[];
  pick: SharePick;
  onMade?(id: string): void;
}) {
  const toast = useToast();
  const [who, setWho] = useState('');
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
              label: who.trim(),
              parts: sealed.parts.filter((p) => !photos.includes(p)),
            },
          });
          for (const p of photos)
            await api(`/vault/links/${id}/parts`, { method: 'POST', body: { parts: [p] } });
          const url = `${location.origin}/l/${id}#${sealed.linkKey}`;
          // the link stays on this device only, so Shared links can copy it again; it goes when the link ends
          try {
            localStorage.setItem(`${LINK_URL_KEY}${id}`, url);
          } catch {
            /* fine */
          }
          setMade({ url, password: words.trim() });
          onMade?.(id);
        } catch (err) {
          toast({ title: 'The link wasn’t made', body: (err as Error).message, tone: 'danger' });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Who it’s for" hint="Only you see this, on Shared links.">
        {(id) => (
          <Input
            id={id}
            value={who}
            maxLength={40}
            placeholder="Rohan"
            onChange={(e) => setWho(e.target.value)}
          />
        )}
      </Field>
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

/**
 * Card details on the card's own page (the Money redesign, "CardPage"): masked rows always, the Vault password and
 * Unlock beside them; open, the details show for 30 seconds with copy, then hide again. Added or changed here too.
 */
export function CardDetailsPanel({ account }: { account: Account }) {
  const vault = useVaultMaybe();
  const { saveAccount } = useMoney();
  const toast = useToast();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [left, setLeft] = useState(OPEN_SECONDS);
  const item = vault?.items.find((i) => i.id === account.vaultItemId);
  useEffect(() => {
    if (!open || editing) return;
    setLeft(OPEN_SECONDS);
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [open, editing]);
  useEffect(() => {
    if (left <= 0) setOpen(false);
  }, [left]);
  const f = open ? (item?.payload.fields ?? {}) : {};
  const masked: Record<string, string> = {
    number: `•••• •••• •••• ${account.last4 ?? '····'}`,
    expiry: '••/••',
    cvv: '•••',
    pin: '••••',
  };
  const rows: [string, string][] = [
    ['number', 'Number'],
    ['expiry', 'Valid till'],
    ['cvv', 'CVV'],
    ['pin', 'PIN'],
  ];
  const unlock = async () => {
    if (!vault || !pass) return;
    setBusy(true);
    setErr(null);
    try {
      await vault.unlock(pass);
      setPass('');
      setOpen(true);
      if (!item) setEditing(true);
    } catch {
      setErr('That isn’t your Vault password.');
    } finally {
      setBusy(false);
    }
  };
  const btn =
    'inline-flex h-8 items-center gap-[7px] rounded-[10px] border border-orv-line-strong bg-orv-surface px-[13px] text-[13px] font-medium transition-transform active:scale-[.97]';
  return (
    <section aria-label="Card details" className="rounded-[20px] border border-orv-line bg-orv-surface p-5">
      <div className="mb-3 flex items-center gap-2.5">
        <h2 className="m-0 flex-1 text-[16px] font-semibold">Card details</h2>
        {open ? (
          <>
            <span className="tabular text-[12px] text-orv-text3" aria-live="polite">
              {editing ? '' : `hides in ${left} s`}
            </span>
            <button type="button" className={btn} onClick={() => (setOpen(false), setEditing(false))}>
              <Lock size={14} aria-hidden /> Lock
            </button>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-orv-text3">
            <Lock size={13} aria-hidden /> Locked
          </span>
        )}
      </div>
      {!vault || vault.status === 'none' ? (
        <p className="text-[13px] text-orv-text2">
          Card details live in the Vault.{' '}
          <Link href="/vault" className="font-medium text-orv-accent-ink hover:underline">
            Set up your Vault
          </Link>{' '}
          first.
        </p>
      ) : !open ? (
        <form
          className="mb-1"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <label htmlFor={`vp-${account.id}`} className="mb-1.5 block text-[13px] text-orv-text2">
            Vault password
          </label>
          <div className="flex gap-2">
            <input
              id={`vp-${account.id}`}
              type="password"
              autoComplete="current-password"
              value={pass}
              onChange={(e) => (setPass(e.target.value), setErr(null))}
              className="h-10 min-w-0 flex-1 rounded-[12px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill"
            />
            <button
              type="submit"
              disabled={!pass || busy}
              className="h-10 rounded-[10px] bg-orv-accent-fill px-[15px] text-[14px] font-semibold text-orv-on-accent transition-transform active:scale-[.97] disabled:opacity-50"
            >
              {busy ? 'Opening…' : 'Unlock'}
            </button>
          </div>
          {err ? (
            <p role="alert" className="mt-1.5 text-[12px] text-orv-danger">
              {err}
            </p>
          ) : null}
        </form>
      ) : null}
      {open && editing ? (
        <CardDetailsForm
          account={account}
          payload={item?.payload}
          onSaved={async (payload) => {
            const id = await vault!.saveItem(item?.id ?? null, payload);
            if (id !== account.vaultItemId) await saveAccount(account.id, { vaultItemId: id });
            toast({ title: 'Kept in your Vault', tone: 'success' });
            setEditing(false);
          }}
          onCancel={() => (item ? setEditing(false) : setOpen(false))}
        />
      ) : (
        <>
          <ul className="mt-2">
            {rows.map(([k, label]) => (
              <li
                key={k}
                className="flex min-h-10 items-center gap-3 border-t border-orv-line py-2 first:border-t-0"
              >
                <span className="w-[86px] flex-none text-[13px] text-orv-text2">{label}</span>
                <span className="tabular min-w-0 flex-1 truncate text-[14px] font-medium tracking-[.02em]">
                  {open && f[k] ? f[k] : open ? '—' : masked[k]}
                </span>
                {open && f[k] ? (
                  <button
                    type="button"
                    aria-label={`Copy ${label}`}
                    className="grid size-7 place-items-center rounded-[8px] text-orv-text2 hover:bg-orv-sunken"
                    onClick={async () => {
                      await vault?.copySecret(f[k]!);
                      toast({ title: `${label} copied`, body: 'The clipboard clears itself.' });
                    }}
                  >
                    <Copy size={14} />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            {(['front', 'back'] as const).map((side) => {
              const p = open ? photoOf(item?.payload, side) : undefined;
              return p ? (
                <img
                  key={side}
                  alt={`${side === 'front' ? 'Front' : 'Back'} of ${account.name}`}
                  src={`data:${p.mime};base64,${p.data}`}
                  className="aspect-[1.586] w-full rounded-[12px] border border-orv-line object-cover"
                />
              ) : (
                <span
                  key={side}
                  className="grid aspect-[1.586] place-items-center rounded-[12px] border border-dashed border-orv-line-strong bg-orv-sunken text-[13px] text-orv-text2"
                >
                  {side === 'front' ? 'Front photo' : 'Back photo'}
                </span>
              );
            })}
          </div>
          {open ? (
            <button type="button" className={btn + ' mt-3'} onClick={() => setEditing(true)}>
              {item ? 'Change details' : 'Add details'}
            </button>
          ) : null}
          <p className="mt-3 text-[12px] leading-[1.5] text-orv-text2">
            Kept in your Vault. Only your devices can read it. Locks again after {OPEN_SECONDS} seconds.
          </p>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ the pages (the Money redesign, "CardsShare", "ShareLinks")

const PART_ICON: Record<SharePart, typeof User> = {
  name: User,
  number: Hash,
  expiry: CalendarDays,
  cvv: ShieldAlert,
  front: ImageIcon,
  back: ImageIcon,
};
const PART_SUB: Partial<Record<SharePart, string>> = {
  cvv: 'Only if they must pay online',
  back: 'Shows the CVV too',
};

/** The order the picker shows them in: the card's own details first, then the risky one, then photos. */
const PICK_ORDER = [
  'name',
  'number',
  'expiry',
  'cvv',
  'front',
  'back',
] as const satisfies readonly (typeof SHARE_PARTS)[number][];
const PICK_LABEL: Partial<Record<(typeof SHARE_PARTS)[number], string>> = { number: 'Number' };

/** Choose cards (only those with details in the Vault), what goes, and how; the Vault password before anything. */
export function ShareCardsPage() {
  const { accounts, ready } = useMoney();
  const vault = useVaultMaybe();
  const toast = useToast();
  const params = useSearchParams();
  // own cards before borrowed ones, cards of one bank side by side
  const cards = useMemo(() => {
    const own = accounts.filter((a) => a.kind === 'card' && !a.archived);
    const banks = [...new Set(own.map((a) => (a.holder ? '~' : (a.institution ?? ''))))];
    return own.sort(
      (a, b) =>
        banks.indexOf(a.holder ? '~' : (a.institution ?? '')) -
          banks.indexOf(b.holder ? '~' : (b.institution ?? '')) || (a.holder ? 1 : 0) - (b.holder ? 1 : 0),
    );
  }, [accounts]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [pick, setPick] = useState<SharePick>(SHARE_DEFAULT);
  const [how, setHow] = useState<'link' | 'whatsapp'>('link');
  const [step, setStep] = useState<null | 'gate' | 'link'>(null);
  useEffect(() => {
    if (!ready) return;
    const asked = [...(params.get('cards')?.split(',') ?? []), params.get('card') ?? ''].filter(Boolean);
    setChosen(
      cards
        .filter((c) => c.vaultItemId && (asked.length ? asked.includes(c.id) : true))
        .map((c) => c.id)
        .slice(0, asked.length ? 20 : 0),
    );
  }, [ready]);
  const n = chosen.length;
  const parts = SHARE_PARTS.filter((p) => pick[p]).length;
  const risky = SHARE_RISKY.filter((p) => pick[p]);
  const ready2 = () =>
    chosen
      .map((id) => accounts.find((a) => a.id === id))
      .filter((a): a is Account => !!a)
      .map((a) => ({ a, item: vault?.items.find((i) => i.id === a.vaultItemId) }))
      .filter((x) => x.item);
  const whatsapp = () => {
    const list = ready2();
    const text = cardMessage(
      list.map(({ a, item }) => ({
        title: a.name,
        network: a.network,
        holder: item!.payload.fields.holder,
        number: item!.payload.fields.number,
        expiry: item!.payload.fields.expiry,
        cvv: item!.payload.fields.cvv,
      })),
      pick,
    );
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    toast({ title: 'WhatsApp opened', body: 'Photos don’t go from a computer: send them by secure link.' });
    setStep(null);
  };
  return (
    <>
      <SubHeader title="Share cards" back="/money?view=cards" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section
          aria-label="Choose cards to share"
          className="min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-5"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="min-w-0 flex-1">
              <h2 className="m-0 text-[16px] font-semibold">Choose cards to share</h2>
              <span className="text-[13px] text-orv-text2">
                Only cards with details in your Vault. Click to pick.
              </span>
            </span>
            <Link
              href="/money?view=cards"
              className="inline-flex h-9 items-center rounded-[10px] border border-orv-line-strong px-[13px] text-[14px] font-medium"
            >
              Done
            </Link>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(236px,236px))] gap-4">
            {cards.map((a, i) => {
              const on = chosen.includes(a.id);
              const can = !!a.vaultItemId;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`${a.name}${can ? '' : ', no details kept'}`}
                  disabled={!can}
                  onClick={() => setChosen((c) => (on ? c.filter((x) => x !== a.id) : [...c, a.id]))}
                  className={cn(
                    'rounded-[19px] p-[3px] text-left transition-[box-shadow,transform,opacity] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50',
                    on
                      ? 'shadow-[0_0_0_2px_var(--orv-accent-fill)]'
                      : 'hover:shadow-[0_0_0_2px_var(--color-orv-line-strong)]',
                  )}
                >
                  <CardFace
                    name={a.name}
                    sub={a.holder ? 'Borrowed' : can ? null : 'No details kept'}
                    last4={a.last4}
                    network={a.network}
                    bank={a.institution}
                    colour={faceColour(
                      a.institution,
                      cards.slice(0, i).filter((c) => c.institution === a.institution && !c.holder).length,
                      !!a.holder,
                    )}
                    width={236}
                    corner={
                      <span
                        className={cn(
                          'grid size-[26px] place-items-center rounded-[7px]',
                          on ? 'bg-orv-accent-fill' : 'bg-white',
                        )}
                      >
                        {on ? <Check size={16} strokeWidth={3} className="text-white" aria-hidden /> : null}
                      </span>
                    }
                  />
                </button>
              );
            })}
          </div>
          {!cards.length && ready ? <p className="text-[13px] text-orv-text2">No cards yet.</p> : null}
          {cards.some((c) => !c.vaultItemId) ? (
            <p className="mt-4 text-[13px] text-orv-text2">
              A card without details: open it and add them under Card details.
            </p>
          ) : null}
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <section
            aria-label="What goes"
            className="rounded-[20px] border border-orv-line bg-orv-surface p-5"
          >
            <div className="mb-2 flex items-center gap-2.5">
              <h2 className="m-0 flex-1 text-[16px] font-semibold">
                {n > 1 ? `Share ${n} cards` : n === 1 ? 'Share 1 card' : 'Share cards'}
              </h2>
              <span className="text-[13px] text-orv-text2">{parts} details of each</span>
            </div>
            <ul>
              {PICK_ORDER.map((p) => {
                const Icon = PART_ICON[p];
                return (
                  <li key={p} className="flex min-h-[52px] items-center gap-3 border-t border-orv-line py-2">
                    <span className="grid size-[34px] place-items-center rounded-[10px] bg-orv-sunken text-orv-text2">
                      <Icon size={16} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{PICK_LABEL[p] ?? SHARE_LABEL[p]}</span>
                      {PART_SUB[p] ? (
                        <span className="block text-[12px] text-orv-text2">{PART_SUB[p]}</span>
                      ) : null}
                    </span>
                    <Switch
                      label={SHARE_LABEL[p]}
                      checked={pick[p]}
                      onChange={(v) => setPick({ ...pick, [p]: v })}
                    />
                  </li>
                );
              })}
              <li className="flex items-center gap-3 border-t border-orv-line py-3 text-[13px] text-orv-text2">
                <span className="grid size-[34px] place-items-center rounded-[10px] bg-orv-sunken">
                  <Lock size={16} aria-hidden />
                </span>
                PIN is never shared. Not even by link.
              </li>
            </ul>
            {risky.length ? (
              <p
                role="alert"
                className="mt-2 flex items-start gap-2 rounded-[14px] bg-orv-warning-soft p-3 text-[13px] text-orv-warning"
              >
                <AlertTriangle size={15} className="mt-0.5 flex-none" aria-hidden />
                With the {risky.map((p) => SHARE_LABEL[p]).join(' and ')}, anyone who sees this can pay online
                with the card. Share it only with someone you trust.
              </p>
            ) : null}
          </section>

          <section aria-label="How" className="rounded-[20px] border border-orv-line bg-orv-surface p-5">
            <h2 className="m-0 mb-3 text-[16px] font-semibold">How</h2>
            <div role="radiogroup" aria-label="How" className="flex flex-col gap-2.5">
              {(
                [
                  [
                    'link',
                    Link2,
                    'Secure link',
                    'Opens only with a password and your OK on your phone. Ends by itself. Nothing stays in their chat.',
                  ],
                  [
                    'whatsapp',
                    MessageCircle,
                    'WhatsApp message',
                    'Text and photos go straight into the chat. They stay there and in its backups, even after you delete them.',
                  ],
                ] as const
              ).map(([v, Icon, title, text]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={how === v}
                  onClick={() => setHow(v)}
                  className={cn(
                    'flex gap-3 rounded-[14px] border p-3.5 text-left transition-[background,border-color]',
                    how === v
                      ? 'border-orv-accent-fill bg-orv-accent-soft'
                      : 'border-orv-line hover:bg-orv-sunken',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-[34px] flex-none place-items-center rounded-[10px]',
                      how === v ? 'bg-orv-surface text-orv-accent-ink' : 'bg-orv-sunken text-orv-text2',
                    )}
                  >
                    <Icon size={16} aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 font-semibold">
                      {title}
                      {v === 'link' ? (
                        <span className="rounded-full bg-orv-success-soft px-2 py-0.5 text-[12px] font-medium text-orv-success">
                          Safer
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-[13px] text-orv-text2">{text}</span>
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!n || !parts || !vault}
              onClick={() => setStep('gate')}
              className="mt-4 h-[52px] w-full rounded-[14px] bg-orv-accent-fill text-[15px] font-semibold text-orv-on-accent transition-transform active:scale-[.98] disabled:opacity-50"
            >
              {how === 'link'
                ? `Make a secure link${n > 1 ? ` for ${n} cards` : ''}`
                : `Send ${n > 1 ? `${n} cards` : 'it'} on WhatsApp`}
            </button>
            <p className="mt-2.5 text-[12px] text-orv-text2">
              On a computer WhatsApp takes only the text. Photos go by secure link, or share from your phone.
            </p>
          </section>
        </div>
      </div>
      {step ? (
        <Sheet
          open
          onClose={() => setStep(null)}
          title={
            step === 'gate' ? 'Your Vault password' : n > 1 ? `A secure link for ${n} cards` : 'A secure link'
          }
          subtitle={step === 'gate' ? 'Sharing asks for it every time.' : 'Sealed here. ORVYN can’t read it.'}
        >
          {step === 'gate' ? (
            <VaultGate
              why="Card details open with your Vault password."
              onOpen={() => (how === 'link' ? setStep('link') : whatsapp())}
            />
          ) : (
            <SecureLink cards={ready2().map((x) => ({ a: x.a, payload: x.item!.payload }))} pick={pick} />
          )}
        </Sheet>
      ) : null}
    </>
  );
}

const minutesLeft = (iso: string) => {
  const m = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();

/** Shared links: who's waiting, the open links with what happened, and the ended ones. */
export function SharedLinksPage() {
  const { accounts } = useMoney();
  const toast = useToast();
  const router = useRouter();
  const [links, setLinks] = useState<LinkView[] | null>(null);
  const [answering, setAnswering] = useState<{ link: LinkView; ask: LinkAskView } | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [, tick] = useState(0);
  const load = useCallback(async () => {
    try {
      setLinks(await api<LinkView[]>('/vault/links'));
    } catch {
      setLinks([]);
    }
  }, []);
  const waiting = links?.some((l) => l.asks.some((a) => a.state === 'asking'));
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), waiting ? 3000 : 10000);
    const s = setInterval(() => tick((n) => n + 1), 1000);
    const focus = () => void load();
    window.addEventListener('focus', focus);
    return () => {
      clearInterval(t);
      clearInterval(s);
      window.removeEventListener('focus', focus);
    };
  }, [load, waiting]);
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'A card';
  const card = (id: string) => accounts.find((a) => a.id === id);
  const open = (links ?? []).filter((l) => l.state === 'open');
  const ended = (links ?? []).filter((l) => l.state !== 'open');
  const asking = open.flatMap((l) =>
    l.asks.filter((a) => a.state === 'asking' && !hidden.includes(a.id)).map((a) => ({ l, a })),
  );
  const focus = open.find((l) => l.id === picked) ?? open[0] ?? null;
  const who = (l: LinkView) => l.label || 'Someone';
  const fieldWords = (fs: { field: LinkField }[]) =>
    [...new Set(fs.map((f) => FIELD_LABEL[f.field].toLowerCase()))].join(', ');
  const urlOf = (id: string) => {
    try {
      return localStorage.getItem(`${LINK_URL_KEY}${id}`);
    } catch {
      return null;
    }
  };
  const act = async (path: string, done: string) => {
    try {
      await api(path, { method: 'POST' });
      toast({ title: done, tone: 'success' });
      void load();
    } catch (e) {
      toast({ title: (e as Error).message, tone: 'danger' });
    }
  };
  const story = (l: LinkView) => {
    const ev: { icon: typeof Link2; title: string; sub: string; at: string; tone?: 'success' }[] = [
      {
        icon: Link2,
        title: 'You made the link',
        sub: `${l.cardIds.length} card${l.cardIds.length === 1 ? '' : 's'}, ends ${clock(l.endsAt)}`,
        at: l.createdAt,
      },
    ];
    for (const a of [...l.asks].reverse()) {
      const cards = (a.cards ?? l.cardIds).map(nameOf).join(', ');
      const asked = l.fields.filter((f) => (a.cards ?? l.cardIds).includes(f.card));
      ev.push({
        icon: KeyRound,
        title: `${who(l)} asked for ${cards}`,
        sub: `${fieldWords(asked) || 'All details'}. ${a.browser}${a.place ? `, near ${a.place}` : ''}`,
        at: a.createdAt,
      });
      if (a.state === 'allowed' || a.state === 'over') {
        const left = asked.filter((f) => !a.allowed.some((x) => x.card === f.card && x.field === f.field));
        ev.push({
          icon: Check,
          title: `You allowed it for ${l.viewMinutes} min`,
          sub: left.length ? `Without the ${fieldWords(left)}` : 'All they asked for',
          at: a.createdAt,
          tone: 'success',
        });
      }
      if (a.state === 'over')
        ev.push({ icon: EyeOff, title: 'It hid again', sub: 'Seen once', at: a.shownUntil ?? a.createdAt });
      if (a.state === 'denied')
        ev.push({ icon: X, title: 'You said no', sub: 'Nothing was shown', at: a.createdAt });
      if (a.state === 'lapsed')
        ev.push({ icon: Clock, title: 'Not answered in time', sub: 'Nothing was shown', at: a.createdAt });
    }
    return ev;
  };
  const endedWords = (l: LinkView) => {
    if (l.endedBy === 'tries') return 'Closed after 5 wrong passwords';
    const seen = l.asks.filter((a) => a.state === 'over' || a.state === 'allowed').length;
    const no = l.asks.filter((a) => a.state === 'denied').length;
    if (seen) return seen === 1 ? 'Seen once' : `Seen ${seen} times`;
    if (no) return no === 1 ? 'You said no' : `You said no ${no === 2 ? 'twice' : `${no} times`}`;
    return l.asks.length ? 'Asked, never shown' : 'Never opened';
  };

  return (
    <>
      <SubHeader
        title="Shared links"
        back="/money?view=cards"
        actions={
          <Link
            href="/money/cards/share"
            className="inline-flex h-9 items-center gap-[7px] rounded-[10px] bg-orv-accent-fill px-[13px] text-[14px] font-semibold text-orv-on-accent"
          >
            <Share2 size={16} aria-hidden />
            Share cards
          </Link>
        }
      />
      {asking.map(({ l, a }) => {
        const left = Math.max(0, Math.round((Date.parse(a.createdAt) + 120_000 - Date.now()) / 1000));
        const asked = l.fields.filter((f) => (a.cards ?? l.cardIds).includes(f.card));
        return (
          <section
            key={a.id}
            aria-label={`${who(l)} is waiting`}
            className="mb-4 flex flex-wrap items-start gap-4 rounded-[20px] border-[1.5px] border-orv-accent-fill bg-orv-surface p-5 [animation:orv-in_.24s_ease-out]"
          >
            <span className="grid size-10 flex-none place-items-center rounded-[12px] bg-orv-accent-soft text-orv-accent-ink">
              <BellRing size={20} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold">{who(l)} is waiting for you</span>
              <span className="block text-[13px] text-orv-text2">
                Asked for {(a.cards ?? l.cardIds).map(nameOf).join(', ')}
                {fieldWords(asked) ? `: ${fieldWords(asked)}` : ''}. {a.browser}
                {a.place ? `, near ${a.place}` : ''}.{' '}
                <span className="tabular">
                  {Math.floor(left / 60)} min {left % 60} s
                </span>{' '}
                left to answer.
              </span>
              <span className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setAnswering({ link: l, ask: a })}
                  className="inline-flex h-9 items-center gap-[7px] rounded-[10px] bg-orv-accent-fill px-[13px] text-[14px] font-semibold text-orv-on-accent active:scale-[.97]"
                >
                  <KeyRound size={16} aria-hidden />
                  Answer here
                </button>
                <span className="inline-flex h-9 items-center px-1 text-[13px] text-orv-text2">
                  or on your phone
                </span>
                <button
                  type="button"
                  onClick={() => setHidden((h) => [...h, a.id])}
                  className="inline-flex h-9 items-center px-[13px] text-[14px] font-medium text-orv-text2 hover:text-orv-text"
                >
                  Don’t show
                </button>
              </span>
            </span>
          </section>
        );
      })}

      {open.length ? (
        <div className="mb-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {open.map((l) => {
              const url = urlOf(l.id);
              return (
                <section
                  key={l.id}
                  aria-label={`For ${who(l)}`}
                  onClick={() => setPicked(l.id)}
                  className={cn(
                    'min-w-0 cursor-default rounded-[20px] border bg-orv-surface p-5',
                    focus?.id === l.id && open.length > 1 ? 'border-orv-accent-fill' : 'border-orv-line',
                  )}
                >
                  <div className="mb-4 flex items-start gap-3">
                    <span className="grid size-10 flex-none place-items-center rounded-[12px] bg-[#5F5E5A] text-[16px] font-semibold text-white">
                      {(l.label[0] ?? '·').toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[16px] font-semibold">
                        {l.label ? `For ${l.label}` : 'A secure link'}
                      </span>
                      <span className="block text-[13px] text-orv-text2">
                        {l.cardIds.length} card{l.cardIds.length === 1 ? '' : 's'}. Each view lasts{' '}
                        {l.viewMinutes} minute{l.viewMinutes === 1 ? '' : 's'}
                      </span>
                    </span>
                    <span className="rounded-full bg-orv-success-soft px-2.5 py-1 text-[12px] font-medium text-orv-success">
                      Live, {minutesLeft(l.endsAt)} left
                    </span>
                  </div>
                  <div className="mb-3.5 flex gap-2">
                    {l.cardIds.map((id, i) => (
                      <span
                        key={id}
                        title={nameOf(id)}
                        className="h-[44px] w-[72px] rounded-[8px]"
                        style={{
                          background: faceColour(
                            card(id)?.institution,
                            i > 0 && card(l.cardIds[i - 1]!)?.institution === card(id)?.institution ? 1 : 0,
                            !!card(id)?.holder,
                          ),
                        }}
                      />
                    ))}
                  </div>
                  {url ? (
                    <div className="mb-3.5 flex items-center gap-2 rounded-[14px] border border-orv-line bg-orv-raised p-2 pl-3">
                      <span className="min-w-0 flex-1 truncate text-[14px]">
                        {url.replace(/^https?:\/\//, '').slice(0, 42)}…
                      </span>
                      <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-orv-line-strong bg-orv-surface px-3 text-[13px] font-medium"
                        onClick={async () => {
                          await navigator.clipboard.writeText(url);
                          toast({ title: 'Link copied', body: 'Send the password another way.' });
                        }}
                      >
                        <Copy size={14} aria-hidden /> Copy
                      </button>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void act(`/vault/links/${l.id}/longer`, 'An hour longer')}
                      className="inline-flex h-9 items-center gap-[7px] rounded-[10px] border border-orv-line-strong px-[13px] text-[14px] font-medium active:scale-[.97]"
                    >
                      <AlarmClockPlus size={16} aria-hidden /> Add 1 hour
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api(`/vault/links/${l.id}/end`, { method: 'POST' }).catch(() => undefined);
                        router.push(`/money/cards/share?cards=${l.cardIds.join(',')}`);
                      }}
                      className="inline-flex h-9 items-center gap-[7px] rounded-[10px] border border-orv-line-strong px-[13px] text-[14px] font-medium active:scale-[.97]"
                    >
                      <KeyRound size={16} aria-hidden /> New password
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          localStorage.removeItem(`${LINK_URL_KEY}${l.id}`);
                        } catch {
                          /* fine */
                        }
                        void act(`/vault/links/${l.id}/end`, 'Link ended. Its sealed details are deleted.');
                      }}
                      className="inline-flex h-9 items-center gap-[7px] rounded-[10px] border border-orv-line-strong px-[13px] text-[14px] font-medium active:scale-[.97]"
                    >
                      <CircleStop size={16} aria-hidden /> End now
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
          {focus ? (
            <section
              aria-label="What happened"
              className="min-w-0 rounded-[20px] border border-orv-line bg-orv-surface p-5"
            >
              <h2 className="m-0 mb-3 text-[16px] font-semibold">What happened</h2>
              <ol className="relative">
                {story(focus).map((e, i, all) => (
                  <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < all.length - 1 ? (
                      <span aria-hidden className="absolute top-8 bottom-0 left-[15px] w-px bg-orv-line" />
                    ) : null}
                    <span
                      className={cn(
                        'relative grid size-[30px] flex-none place-items-center rounded-full',
                        e.tone === 'success'
                          ? 'bg-orv-success-soft text-orv-success'
                          : 'bg-orv-sunken text-orv-text2',
                      )}
                    >
                      <e.icon size={15} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{e.title}</span>
                      <span className="block text-[13px] text-orv-text2">{e.sub}</span>
                    </span>
                    <span className="text-[12px] whitespace-nowrap text-orv-text2">{clock(e.at)}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </div>
      ) : links && !asking.length ? (
        <section className="mb-4 rounded-[20px] border border-orv-line bg-orv-surface p-5">
          <p className="text-[13px] text-orv-text2">
            No link is open. Share cards makes one, for 15 minutes, an hour or a day.
          </p>
        </section>
      ) : null}

      <section aria-label="Ended" className="rounded-[20px] border border-orv-line bg-orv-surface p-5">
        <h2 className="m-0 text-[16px] font-semibold">Ended</h2>
        <p className="mb-3.5 text-[13px] text-orv-text2">
          The encrypted copy is deleted when a link ends. This list is kept 90 days.
        </p>
        {ended.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-separate border-spacing-0 text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-orv-text2">
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    For
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Cards
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Ended
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    What happened
                  </th>
                </tr>
              </thead>
              <tbody className="[&_td]:border-t [&_td]:border-orv-line [&_td]:px-2.5 [&_td]:py-3 [&_th]:border-t [&_th]:border-orv-line">
                {ended.map((l) => (
                  <tr key={l.id}>
                    <th scope="row" className="px-2.5 py-3 text-left font-medium">
                      {l.label || '—'}
                    </th>
                    <td>{l.cardIds.map(nameOf).join(', ')}</td>
                    <td className="text-orv-text2">
                      {new Date(l.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </td>
                    <td>{endedWords(l)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[13px] text-orv-text2">None yet.</p>
        )}
      </section>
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
    </>
  );
}
