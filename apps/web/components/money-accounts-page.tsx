'use client';

/**
 * Accounts (spec 0034 §2, §3, §7; the Money redesign, "Accounts"): My money on the left (every bank, cash and what's on
 * the way, biggest first), and the one picked on the right: its figure and how it's known, the ways messages name it,
 * the statements brought in month by month, and its payments with the balance after each. Cards have their own page.
 * Every change shows at once and says so in a toast, with Undo where it can be undone.
 */
import {
  type Account,
  type AccountIdentity,
  formatMoney,
  MONEY_POINT,
  type Transaction,
} from '@orvyn/contracts';
import {
  ArrowLeftRight,
  AtSign,
  CreditCard,
  FileDown,
  GitMerge,
  Hash,
  Lock,
  Pencil,
  Plus,
  Search,
  Settings2,
  Smartphone,
  Star,
  Type,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Sheet, useToast } from '@/components/ui/bits';
import { cn } from '@/lib/cn';
import { useMoney } from '@/lib/money';
import { sourceMarks } from '@/lib/money-view';
import { accountLabel } from './money-accounts';
import { dayIn, txName, zone } from './money-bits';
import { toMinor } from './money-extras';
import { AccountForm } from './money-hand';
import { bankColour, Btn, BtnLink, money, Panel, Tile } from './money-kit';
import { howKnown, useStanding } from './money-now';
import { initial } from './money-now-page';

/** The account Accounts opens on, kept in this browser. */
const DEFAULT_KEY = 'orvyn.money.defaultAccount';
const readDefault = () => {
  try {
    return localStorage.getItem(DEFAULT_KEY);
  } catch {
    return null;
  }
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_WORDS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
const KIND_WORD: Record<string, string> = {
  bank: 'Bank account',
  cash: 'Cash in hand',
  wallet: 'Wallet',
  upi: 'UPI',
  loan: 'Loan',
  card: 'Card',
};
const seen = (t: Transaction) =>
  sourceMarks(t)
    .map((m, i) => (i === 0 || m === 'SMS' ? m : m.toLowerCase()))
    .join(', ');
const shortDay = (iso: string, tz: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: tz });

/** What one payment did to this account's money: + in, − out; 0 when it doesn't touch it. */
const effect = (t: Transaction, id: string) =>
  t.accountId === id
    ? t.direction === 'credit'
      ? t.amountMinor
      : -t.amountMinor
    : t.toAccountId === id
      ? t.amountMinor
      : 0;

export function AccountsPage({ initialId }: { initialId?: string | null }) {
  const s = useStanding();
  const { accounts } = useMoney();
  const now = Date.now();
  const mine = useMemo(
    () =>
      s.accounts
        .filter((a) => a.side === 'mine' && !a.borrowed)
        .map((a) => ({ st: a, acc: accounts.find((x) => x.id === a.id) }))
        .filter((x): x is { st: (typeof s.accounts)[number]; acc: Account } => !!x.acc && !x.acc.archived)
        .sort((a, b) => (b.st.nowMinor ?? -Infinity) - (a.st.nowMinor ?? -Infinity)),
    [s, accounts],
  );
  const [fav, setFav] = useState<string | null>(() => (typeof window === 'undefined' ? null : readDefault()));
  const [picked, setPicked] = useState<string | null>(initialId ?? fav);
  const [adding, setAdding] = useState(false);
  const current = mine.find((m) => m.acc.id === picked) ?? mine.find((m) => m.acc.id === fav) ?? mine[0];
  const toggleDefault = (id: string) => {
    const next = fav === id ? null : id;
    setFav(next);
    try {
      if (next) localStorage.setItem(DEFAULT_KEY, next);
      else localStorage.removeItem(DEFAULT_KEY);
    } catch {
      /* storage blocked: for this visit only */
    }
  };
  const pick = (id: string) => {
    setPicked(id);
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('view', 'accounts');
      u.searchParams.set('account', id);
      window.history.replaceState(null, '', u.toString());
    } catch {
      /* fine */
    }
  };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[330px_minmax(0,1fr)]">
      <section
        aria-label="My money"
        className="rounded-[20px] border border-orv-line bg-orv-surface p-3.5 [animation:orv-in_.24s_ease-out]"
      >
        <div className="flex items-center gap-2.5 px-2 pt-1 pb-1.5">
          <h2 className="m-0 flex-1 text-[16px] font-semibold">My money</h2>
          <span className="tabular font-semibold">{money(s.myMoneyMinor)}</span>
          <BtnLink
            size="sm"
            tone="ghost"
            href="/money/settings"
            className="-mr-1 h-7 px-1.5"
            aria-label="Money settings"
          >
            <Settings2 size={15} aria-hidden />
          </BtnLink>
        </div>
        <div role="listbox" aria-label="Accounts" className="flex flex-col">
          {mine.map(({ st, acc }) => {
            const on = current?.acc.id === acc.id;
            const cash = acc.kind === 'cash';
            return (
              <button
                key={acc.id}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => pick(acc.id)}
                className={
                  'flex items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors ' +
                  (on ? 'bg-orv-accent-soft' : 'hover:bg-orv-sunken active:bg-orv-sunken')
                }
              >
                <Tile
                  colour={cash ? '#0B6E49' : bankColour(acc.institution, acc.kind)}
                  bank={acc.institution}
                >
                  {cash ? '₹' : initial(acc.name, acc.institution)}
                </Tile>
                <span className="min-w-0 flex-1">
                  <span className={'flex items-center gap-1.5 ' + (on ? 'font-semibold' : 'font-medium')}>
                    <span className="truncate">{accountLabel(acc)}</span>
                    {fav === acc.id ? (
                      <Star
                        size={12}
                        aria-label="Opens first"
                        className="flex-none fill-orv-accent text-orv-accent"
                      />
                    ) : null}
                  </span>
                  <span
                    className={
                      'block truncate text-[12px] ' +
                      (st.stale && st.nowMinor !== null ? 'text-orv-warning' : 'text-orv-text2')
                    }
                  >
                    {st.nowMinor === null ? 'Not known yet' : howKnown(st.known, now)}
                  </span>
                </span>
                <span className="tabular font-semibold">
                  {st.nowMinor === null ? '—' : money(st.nowMinor)}
                </span>
              </button>
            );
          })}
          {s.onTheWayMinor > 0 ? (
            <Link
              href="/money?view=cards"
              className="flex items-center gap-3 rounded-[14px] px-3 py-2.5 hover:bg-orv-sunken active:bg-orv-sunken"
            >
              <Tile colour="var(--orv-accent-fill)">→</Tile>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">On the way</span>
                <span className="block text-[12px] text-orv-text2">
                  {s.onTheWay.length} transfer{s.onTheWay.length === 1 ? '' : 's'} not arrived yet
                </span>
              </span>
              <span className="tabular font-semibold">{money(s.onTheWayMinor)}</span>
            </Link>
          ) : null}
          {!mine.length ? (
            <p className="px-2 py-3 text-[13px] text-orv-text2">
              Add your bank accounts and cash, or import a statement, and ORVYN keeps them up to date.
            </p>
          ) : null}
        </div>
        <div className="mt-2 flex flex-wrap gap-2 border-t border-orv-line px-2 pt-3 pb-1">
          <Btn size="sm" onClick={() => setAdding(true)}>
            <Plus size={15} aria-hidden />
            Add account
          </Btn>
          <BtnLink size="sm" href="/money/same-bank">
            <GitMerge size={15} aria-hidden />
            Same bank?
          </BtnLink>
        </div>
      </section>

      {current ? (
        <AccountDetail
          key={current.acc.id}
          acc={current.acc}
          st={current.st}
          others={mine.map((m) => m.acc)}
          isDefault={fav === current.acc.id}
          onDefault={() => toggleDefault(current.acc.id)}
        />
      ) : (
        <Panel title="No account yet">
          <p className="text-[13px] text-orv-text2">
            Add one on the left, or import a statement and ORVYN makes it.
          </p>
        </Panel>
      )}

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add an account">
        {adding ? <AccountForm account={null} nowMinor={null} onDone={() => setAdding(false)} /> : null}
      </Sheet>
    </div>
  );
}

type St = ReturnType<typeof useStanding>['accounts'][number];

function AccountDetail({
  acc,
  st,
  others,
  isDefault,
  onDefault,
}: {
  acc: Account;
  st: St;
  others: Account[];
  isDefault: boolean;
  onDefault: () => void;
}) {
  const { put, drop } = useMoney();
  const toast = useToast();
  const now = Date.now();
  const [correcting, setCorrecting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const cash = acc.kind === 'cash';
  const said = howKnown(st.known, now);
  const known =
    st.nowMinor === null
      ? { text: 'Not known yet: tell ORVYN what it holds', tone: 'text-orv-text2' }
      : st.stale
        ? { text: `${said} · check it`, tone: 'text-orv-warning' }
        : st.known?.source === 'sms' || st.known?.source === 'mail'
          ? { text: said.replace(/^Bank /, 'Matches the bank’s '), tone: 'text-orv-success' }
          : st.known?.source === 'statement'
            ? { text: said.replace(/^Statement/, 'Matches the statement'), tone: 'text-orv-success' }
            : { text: said, tone: 'text-orv-text2' };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel label={acc.name}>
        <div className="flex flex-wrap items-start gap-4">
          <Tile
            size={48}
            colour={cash ? '#0B6E49' : bankColour(acc.institution, acc.kind)}
            bank={acc.institution}
          >
            <span className="text-[18px]">{cash ? '₹' : initial(acc.name, acc.institution)}</span>
          </Tile>
          <div className="min-w-0 flex-[1_1_220px]">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="m-0 truncate text-[20px] font-semibold tracking-[-0.015em]">{acc.name}</h2>
              <button
                type="button"
                aria-pressed={isDefault}
                onClick={onDefault}
                title="Accounts opens on this one in this browser"
                className={cn(
                  'inline-flex h-7 flex-none items-center gap-1 rounded-full px-2.5 text-[12.5px] font-medium transition-[background,color,transform] duration-150 active:scale-95',
                  isDefault
                    ? 'bg-orv-accent-soft text-orv-accent-ink'
                    : 'text-orv-text2 hover:bg-orv-sunken hover:text-orv-text',
                )}
              >
                <Star
                  size={13}
                  aria-hidden
                  className={cn('transition-transform duration-300', isDefault && 'scale-110 fill-current')}
                />
                {isDefault ? 'Opens first' : 'Open first'}
              </button>
            </div>
            <span className="text-orv-text2">
              {[KIND_WORD[acc.kind] ?? 'Account', acc.last4 ? `··${acc.last4}` : null]
                .filter(Boolean)
                .join(' ')}
              {acc.institution && !acc.name.toLowerCase().includes(acc.institution.toLowerCase())
                ? `, ${acc.institution}`
                : ''}
            </span>
          </div>
          <div className="text-right">
            <span
              aria-label={`${acc.name} holds`}
              className="tabular block text-[30px] leading-[1.2] font-semibold tracking-[-0.025em]"
            >
              {st.nowMinor === null ? '—' : money(st.nowMinor)}
            </span>
            <span className={'block text-[13px] ' + known.tone}>{known.text}</span>
          </div>
        </div>
        <div className="mt-[18px] flex flex-wrap gap-2">
          <Btn size="sm" onClick={() => setCorrecting(true)}>
            <Pencil size={15} aria-hidden />
            Correct balance
          </Btn>
          {cash ? null : (
            <BtnLink size="sm" href="/money/import">
              <FileDown size={15} aria-hidden />
              Import statement
            </BtnLink>
          )}
          <Btn size="sm" onClick={() => setMoving(true)} disabled={others.length < 2}>
            <ArrowLeftRight size={15} aria-hidden />
            Move money
          </Btn>
          {cash ? null : (
            <BtnLink size="sm" href={acc.vaultItemId ? `/vault?item=${acc.vaultItemId}` : '/vault'}>
              <Lock size={15} aria-hidden />
              Details in Vault
            </BtnLink>
          )}
          <Btn
            size="sm"
            tone="ghost"
            className="ml-auto px-2"
            aria-label="Edit account"
            onClick={() => setEditing(true)}
          >
            <Settings2 size={16} aria-hidden />
          </Btn>
        </div>
      </Panel>

      {cash ? null : <Identities acc={acc} />}
      {cash ? null : <Statements acc={acc} />}
      <AccountPayments acc={acc} nowMinor={st.nowMinor} />

      <CorrectSheet
        open={correcting}
        acc={acc}
        nowMinor={st.nowMinor}
        onClose={() => setCorrecting(false)}
        onSave={async (m) => {
          setCorrecting(false);
          const id = await put(MONEY_POINT, null, {
            accountId: acc.id,
            poolId: null,
            at: new Date().toISOString(),
            kind: 'balance',
            amountMinor: m,
            source: 'person',
          });
          toast({
            title: `${acc.name}: ${formatMoney(m)}`,
            body: 'ORVYN counts from here',
            tone: 'success',
            action: { label: 'Undo', run: () => void drop(MONEY_POINT, id) },
          });
        }}
      />
      <MoveSheet open={moving} from={acc} others={others} onClose={() => setMoving(false)} />
      <Sheet open={editing} onClose={() => setEditing(false)} title={acc.name}>
        {editing ? (
          <AccountForm account={acc} nowMinor={st.nowMinor} onDone={() => setEditing(false)} />
        ) : null}
      </Sheet>
    </div>
  );
}

// ------------------------------------------------------------------ how ORVYN knows it

type Chip = { key: string; icon: typeof Hash; value: string; what: string; identity: AccountIdentity | null };

function chipsOf(acc: Account): Chip[] {
  const out: Chip[] = [];
  if (acc.last4)
    out.push({ key: 'last4', icon: Hash, value: `··${acc.last4}`, what: 'account', identity: null });
  for (const i of acc.identities ?? []) {
    if (i.t === 'digits') {
      if (i.v === acc.last4) continue;
      const short = !!acc.last4 && i.v.length < acc.last4.length && acc.last4.endsWith(i.v);
      out.push({
        key: `d${i.v}`,
        icon: short ? Hash : CreditCard,
        value: `··${i.v}`,
        what: short ? 'short form' : acc.kind === 'bank' ? 'debit card' : 'digits',
        identity: i,
      });
    } else if (i.t === 'app')
      out.push({ key: `a${i.v}`, icon: Smartphone, value: i.v, what: 'pays from here', identity: i });
    else if (i.v.includes('@'))
      out.push({ key: `u${i.v}`, icon: AtSign, value: i.v, what: 'UPI', identity: i });
    else out.push({ key: `n${i.v}`, icon: Type, value: i.v, what: 'on statements', identity: i });
  }
  return out;
}

const ADD_KINDS = [
  { value: 'digits', label: 'Digits: a debit card, a short form' },
  { value: 'upi', label: 'A UPI id (name@bank)' },
  { value: 'app', label: 'A UPI app that pays from here' },
  { value: 'name', label: 'A name on statements' },
] as const;

function Identities({ acc }: { acc: Account }) {
  const { saveAccount } = useMoney();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<(typeof ADD_KINDS)[number]['value']>('digits');
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const chips = chipsOf(acc);
  const remove = (c: Chip) => {
    const before = acc.identities ?? [];
    void saveAccount(acc.id, { identities: before.filter((i) => i !== c.identity) });
    toast({
      title: `${c.value} removed`,
      action: { label: 'Undo', run: () => void saveAccount(acc.id, { identities: before }) },
    });
  };
  const add = () => {
    const v = value.trim().replace(/^[·.x*X]+/, '');
    let identity: AccountIdentity | null = null;
    if (kind === 'digits') {
      if (!/^\d{3,6}$/.test(v)) return setProblem('3 to 6 digits, as messages print them');
      identity = { t: 'digits', v, by: 'you' };
    } else if (kind === 'upi') {
      if (!/^[\w.-]+@[\w.-]+$/.test(v)) return setProblem('Like name@okhdfcbank');
      identity = { t: 'name', v, by: 'you' };
    } else if (!v) return setProblem('Type it as messages say it');
    else identity = { t: kind, v, by: 'you' };
    const before = acc.identities ?? [];
    if (before.some((i) => i.t === identity!.t && i.v.toLowerCase() === identity!.v.toLowerCase()))
      return setProblem('It knows that one already');
    void saveAccount(acc.id, { identities: [...before, identity] });
    toast({ title: `Messages with ${v} go to ${acc.name}`, tone: 'success' });
    setValue('');
    setProblem(null);
    setAdding(false);
  };
  return (
    <Panel
      title="How ORVYN knows this account"
      sub="Any message with one of these goes here"
      aside={
        <Btn size="sm" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
          {adding ? <X size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
          {adding ? 'Close' : 'Add'}
        </Btn>
      }
    >
      {adding ? (
        <form
          className="mb-3 flex flex-wrap items-start gap-2 [animation:orv-in_.18s_ease-out]"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <select
            aria-label="What it is"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
            className="h-9 rounded-[10px] border border-orv-line-strong bg-orv-field px-2 text-[14px]"
          >
            {ADD_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <div className="min-w-0 flex-[1_1_180px]">
            <input
              autoFocus
              aria-label="As messages say it"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setProblem(null);
              }}
              placeholder={
                kind === 'digits'
                  ? '3308'
                  : kind === 'upi'
                    ? 'name@okhdfcbank'
                    : kind === 'app'
                      ? 'Google Pay'
                      : ''
              }
              className="h-9 w-full rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill"
            />
            {problem ? <p className="mt-1 text-[12px] text-orv-danger">{problem}</p> : null}
          </div>
          <Btn size="sm" tone="primary" type="submit">
            Add
          </Btn>
        </form>
      ) : null}
      {chips.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Ways messages name it">
          {chips.map((c) => (
            <li
              key={c.key}
              className="group inline-flex h-9 items-center gap-2 rounded-[12px] border border-orv-line bg-orv-raised px-3 text-[13px] whitespace-nowrap"
            >
              <c.icon size={15} aria-hidden className="text-orv-text2" />
              <span className="font-medium">{c.value}</span>
              <span className="text-orv-text2">{c.what}</span>
              {c.identity ? (
                <button
                  type="button"
                  aria-label={`Remove ${c.value}`}
                  onClick={() => remove(c)}
                  className="-mr-1 grid size-5 place-items-center rounded-full text-orv-text3 opacity-0 group-hover:opacity-100 hover:bg-orv-sunken hover:text-orv-text focus-visible:opacity-100"
                >
                  <X size={12} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-orv-text2">
          Nothing yet. Add the last digits the bank prints in its messages.
        </p>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ statements

function Statements({ acc }: { acc: Account }) {
  const { imports } = useMoney();
  const tz = zone();
  const today = dayIn(new Date(), tz);
  const year = Number(today.slice(0, 4));
  const nowMonth = Number(today.slice(5, 7));
  const covered = useMemo(() => {
    // the days of this year the statements brought in cover
    const days = new Set<string>();
    for (const im of imports) {
      if (im.accountId !== acc.id || im.state !== 'in' || !im.from || !im.to) continue;
      const d = new Date(`${im.from}T12:00:00Z`);
      const end = new Date(`${im.to}T12:00:00Z`);
      for (let n = 0; d <= end && n < 800; n++, d.setUTCDate(d.getUTCDate() + 1))
        if (d.getUTCFullYear() === year) days.add(d.toISOString().slice(0, 10));
    }
    return MONTHS.map((_, m) => {
      const inMonth = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      let n = 0;
      let last = 0;
      for (let d = 1; d <= inMonth; d++)
        if (days.has(`${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`)) {
          n++;
          last = d;
        }
      return { share: n / inMonth, last };
    });
  }, [imports, acc.id, year]);
  const full = covered.map((c, i) => (c.share >= 0.999 ? i : -1)).filter((i) => i >= 0);
  const partial = covered.findIndex((c, i) => c.share > 0 && c.share < 0.999 && i >= (full[0] ?? 0));
  const words: string[] = [];
  if (full.length === 1) words.push(`${MONTH_WORDS[full[0]!]} is in.`);
  else if (full.length > 1)
    words.push(`${MONTH_WORDS[full[0]!]} to ${MONTH_WORDS[full[full.length - 1]!]} are in.`);
  if (partial >= 0) words.push(`${MONTH_WORDS[partial]} is in up to the ${ordinal(covered[partial]!.last)}.`);
  // the first month after what's in, up to this one; this month when nothing is
  const lastIn = Math.max(full[full.length - 1] ?? -1, partial);
  const wanted =
    MONTH_WORDS[lastIn >= 0 ? Math.min(nowMonth - 1, lastIn + (partial === lastIn ? 0 : 1)) : nowMonth - 1]!;
  return (
    <Panel
      title="Statements"
      sub={
        words.join(' ') ||
        'None yet. Import one and ORVYN checks every payment against it, and learns how this bank writes.'
      }
      aside={
        <BtnLink size="sm" href="/money/import">
          Import {wanted}
        </BtnLink>
      }
    >
      <div
        role="img"
        aria-label={words.join(' ') || 'No statements brought in this year'}
        className="grid grid-cols-12 gap-[3px]"
      >
        {covered.map((c, i) => (
          <span key={MONTHS[i]} className="block">
            <span
              className="block h-[22px] rounded-[5px] transition-[background] duration-300"
              style={{
                background:
                  c.share >= 0.999
                    ? 'var(--orv-chart-mine)'
                    : c.share > 0
                      ? `linear-gradient(90deg,var(--orv-chart-mine) ${Math.round(c.share * 100)}%,var(--color-orv-sunken) ${Math.round(c.share * 100)}%)`
                      : 'var(--color-orv-sunken)',
              }}
            />
            <span className="mt-1 block text-center text-[12px] text-orv-text2">{MONTHS[i]}</span>
          </span>
        ))}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ payments with the balance after each

function AccountPayments({ acc, nowMinor }: { acc: Account; nowMinor: number | null }) {
  const { transactions, categories, accounts } = useMoney();
  const tz = zone();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [more, setMore] = useState(1);
  useEffect(() => setMore(1), [query]);
  const rows = useMemo(() => {
    const mine = transactions.filter((t) => effect(t, acc.id) !== 0);
    // newest first; the balance after the newest is the figure now, and each older one is before the next
    let bal = nowMinor;
    return mine.map((t) => {
      const after = bal;
      if (bal !== null) bal -= effect(t, acc.id);
      return { t, after };
    });
  }, [transactions, acc.id, nowMinor]);
  const q = query.trim().toLowerCase();
  const shown = (
    q
      ? rows.filter(({ t }) => {
          const c = categories.find((x) => x.id === t.categoryId);
          return [t.merchant, t.title, t.note, c?.name].some((s) => s?.toLowerCase().includes(q));
        })
      : rows
  ).slice(0, 30 * more);
  const total = q ? shown.length : rows.length;
  const what = (t: Transaction) => {
    const to = accounts.find((a) => a.id === t.toAccountId);
    if (t.groupId) return 'Cash from a card';
    if (t.transfer && to?.kind === 'card') return 'Card bill, not spending';
    if (t.transfer || t.toAccountId) return 'My transfer';
    const c = categories.find((x) => x.id === t.categoryId);
    return c?.name ?? (t.reviewed ? 'Not filed' : 'To check');
  };
  const title = (t: Transaction) => {
    if (t.toAccountId === acc.id && t.accountId !== acc.id)
      return accounts.find((a) => a.id === t.accountId)?.name ?? txName(t, null);
    const to = accounts.find((a) => a.id === t.toAccountId);
    if (to && t.accountId === acc.id) return to.kind === 'card' ? `${to.name} bill` : to.name;
    return txName(
      t,
      categories.find((x) => x.id === t.categoryId),
    );
  };
  return (
    <Panel
      title="Payments"
      aside={
        <Btn
          size="sm"
          tone="ghost"
          className="px-[9px]"
          aria-label={searching ? 'Close search' : 'Search this account'}
          onClick={() => {
            setSearching((v) => !v);
            setQuery('');
          }}
        >
          {searching ? <X size={16} /> : <Search size={16} />}
        </Btn>
      }
    >
      {searching ? (
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (setSearching(false), setQuery(''))}
          placeholder="A payee, a category…"
          aria-label="Search this account"
          className="mb-2 h-9 w-full rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[14px] outline-none focus:border-orv-accent-fill"
        />
      ) : null}
      {shown.length ? (
        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[560px] border-separate border-spacing-0"
            aria-label={`${acc.name} payments`}
          >
            <thead>
              <tr className="text-left text-[12px] text-orv-text2">
                <th scope="col" className="w-[11%] px-2.5 py-2 font-medium">
                  Day
                </th>
                <th scope="col" className="w-[43%] px-2.5 py-2 font-medium">
                  Payment
                </th>
                <th scope="col" className="w-[18%] px-2.5 py-2 font-medium">
                  Seen in
                </th>
                <th scope="col" className="w-[14%] px-2.5 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="w-[14%] px-2.5 py-2 text-right font-medium">
                  Balance
                </th>
              </tr>
            </thead>
            <tbody className="[&_td]:border-t [&_td]:border-orv-line [&_td]:p-2.5 [&_th]:border-t [&_th]:border-orv-line [&_th]:p-2.5">
              {shown.map(({ t, after }) => {
                const e = effect(t, acc.id);
                return (
                  <tr key={t.id} className="text-[14px]">
                    <td className="whitespace-nowrap text-orv-text2">{shortDay(t.occurredAt, tz)}</td>
                    <th scope="row" className="text-left font-medium">
                      <span className="block">{title(t)}</span>
                      <span className="block text-[12px] font-normal text-orv-text2">{what(t)}</span>
                    </th>
                    <td className="text-[13px] text-orv-text2">{seen(t)}</td>
                    <td
                      className={
                        'tabular text-right font-semibold whitespace-nowrap ' +
                        (e > 0 ? 'text-orv-success' : '')
                      }
                    >
                      {e > 0 ? '+' : '−'}
                      {formatMoney(Math.abs(e))}
                    </td>
                    <td className="tabular text-right whitespace-nowrap text-orv-text2">
                      {after === null ? '—' : money(after)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[13px] text-orv-text2">
          {q ? 'Nothing matches.' : 'No payments yet. Messages from this bank and statements fill this in.'}
        </p>
      )}
      {total > shown.length ? (
        <Btn size="sm" className="mt-3 w-full" onClick={() => setMore((m) => m + 1)}>
          Show more
        </Btn>
      ) : null}
    </Panel>
  );
}

// ------------------------------------------------------------------ sheets

function CorrectSheet({
  open,
  acc,
  nowMinor,
  onClose,
  onSave,
}: {
  open: boolean;
  acc: Account;
  nowMinor: number | null;
  onClose(): void;
  onSave(m: number): void;
}) {
  const [v, setV] = useState('');
  useEffect(() => {
    if (open) setV(nowMinor === null ? '' : String(nowMinor / 100));
  }, [open, nowMinor]);
  const m = toMinor(v);
  const diff = m !== null && nowMinor !== null ? m - nowMinor : null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Correct balance"
      subtitle={`What ${acc.name} holds now, as the bank app shows it`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" disabled={m === null} onClick={() => m !== null && onSave(m)}>
            Save
          </Btn>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (m !== null) onSave(m);
        }}
      >
        <label className="block text-[13px] text-orv-text2" htmlFor="correct-balance">
          Balance now
        </label>
        <input
          id="correct-balance"
          autoFocus
          inputMode="decimal"
          value={v}
          onChange={(e) => setV(e.target.value)}
          className="tabular mt-1 h-12 w-full rounded-[12px] border border-orv-line-strong bg-orv-field px-3 text-[22px] font-semibold outline-none focus:border-orv-accent-fill"
        />
        <p className="mt-2 text-[13px] text-orv-text2" aria-live="polite">
          {diff === null || diff === 0
            ? 'ORVYN counts every payment from this figure on.'
            : `${diff > 0 ? '+' : '−'}${formatMoney(Math.abs(diff))} against what ORVYN had`}
        </p>
      </form>
    </Sheet>
  );
}

function MoveSheet({
  open,
  from,
  others,
  onClose,
}: {
  open: boolean;
  from: Account;
  others: Account[];
  onClose(): void;
}) {
  const { addTransaction, removeTransaction } = useMoney();
  const toast = useToast();
  const [to, setTo] = useState('');
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const targets = others.filter((a) => a.id !== from.id);
  useEffect(() => {
    if (open) {
      setTo(targets[0]?.id ?? '');
      setV('');
    }
  }, [open]);
  const m = toMinor(v);
  const target = targets.find((a) => a.id === to);
  const save = async () => {
    if (!m || !target) return;
    setBusy(true);
    try {
      const id = await addTransaction({
        amountMinor: m,
        direction: 'debit',
        accountId: from.id,
        toAccountId: target.id,
        transfer: true,
        merchant: target.name,
        occurredAt: new Date().toISOString(),
        reviewed: true,
        source: 'manual',
      });
      onClose();
      toast({
        title: `${formatMoney(m)} moved to ${target.name}`,
        tone: 'success',
        action: { label: 'Undo', run: () => void removeTransaction(id) },
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Move money"
      subtitle={`From ${from.name}. A move between your own accounts is never spending.`}
      footer={
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" busy={busy} disabled={!m || !target} onClick={() => void save()}>
            Move
          </Btn>
        </div>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="flex flex-col gap-1 text-[13px] text-orv-text2">
          To
          <select
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-10 rounded-[10px] border border-orv-line-strong bg-orv-field px-2 text-[14px] text-orv-text"
          >
            {targets.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-orv-text2">
          Amount
          <input
            autoFocus
            inputMode="decimal"
            value={v}
            onChange={(e) => setV(e.target.value)}
            placeholder="₹"
            className="tabular h-10 rounded-[10px] border border-orv-line-strong bg-orv-field px-3 text-[16px] text-orv-text outline-none focus:border-orv-accent-fill"
          />
        </label>
      </form>
    </Sheet>
  );
}
