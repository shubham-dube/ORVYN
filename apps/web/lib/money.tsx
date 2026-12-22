'use client';

import {
  type Account,
  type Bill,
  BillFields,
  type Budget,
  type Category,
  type Expected,
  type Iou,
  IouFields,
  type MoneyDay,
  type MoneyGroup,
  MONEY_ACCOUNT,
  MONEY_BILL,
  MONEY_BUDGET,
  MONEY_CATEGORY,
  MONEY_DAY,
  MONEY_GROUP,
  MONEY_IOU,
  MONEY_EXPECTED,
  MONEY_POINT,
  MONEY_POOL,
  MONEY_RECURRING,
  MONEY_STABLE,
  MONEY_TRANSACTION,
  type Point,
  type Pool,
  type Recurring,
  type StablePart,
  type Transaction,
  TransactionFields,
} from '@orvyn/contracts';
import { cleanMerchant, findDuplicate, narrationPayee, type StatementRow } from '@orvyn/money';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from './api';
import { useSync } from './sync';

interface MoneyCtx {
  ready: boolean;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  recurring: Recurring[];
  /** who owes whom (spec 0014) */
  ious: Iou[];
  /** bills with a due date (spec 0027 §C) */
  bills: Bill[];
  /** spec 0034 step 2: shared limits, balance points, stable debt parts, expected money */
  pools: Pool[];
  points: Point[];
  stable: StablePart[];
  expected: Expected[];
  /** spec 0034 step 3: one row a day, oldest first (written by the server) */
  days: MoneyDay[];
  /** spec 0034 step 5: cash taken from a card (written by the server) */
  groups: MoneyGroup[];
  /** write one of the step 2 lists */
  put(
    entity: typeof MONEY_POOL | typeof MONEY_POINT | typeof MONEY_STABLE | typeof MONEY_EXPECTED,
    id: string | null,
    f: Record<string, unknown>,
  ): Promise<string>;
  drop(entity: string, id: string): Promise<void>;
  saveBill(id: string | null, f: Partial<Bill>): Promise<string>;
  saveIou(id: string | null, f: Partial<Iou>): Promise<string>;
  removeIou(id: string): Promise<void>;
  addTransaction(f: Partial<Transaction> & { amountMinor: number }): Promise<string>;
  updateTransaction(id: string, f: Partial<Transaction>): Promise<void>;
  removeTransaction(id: string): Promise<void>;
  saveCategory(id: string | null, f: Partial<Category>): Promise<string>;
  saveAccount(id: string | null, f: Partial<Account>): Promise<string>;
  saveBudget(id: string | null, f: Partial<Budget>): Promise<string>;
  removeBudget(id: string): Promise<void>;
  saveRecurring(id: string | null, f: Partial<Recurring>): Promise<string>;
  removeRecurring(id: string): Promise<void>;
  /** ORVYN's own export brought back → transactions (rows already recorded are skipped); returns how many were added */
  importStatement(
    rows: StatementRow[],
    accountId: string | null,
  ): Promise<{ added: number; skipped: number }>;
  categoryBySlug(slug: string | null): Category | undefined;
}

const Ctx = createContext<MoneyCtx | null>(null);

/** Money's data from the shared offline mirror; the starting categories are made once on first open. */
export function MoneyProvider({ children }: { children: ReactNode }) {
  const { client, version, write } = useSync();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [recurring, setRecurring] = useState<Recurring[]>([]);
  const [ious, setIous] = useState<Iou[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [pools, setPools] = useState<Pool[]>([]);
  const [points, setPoints] = useState<Point[]>([]);
  const [stable, setStable] = useState<StablePart[]>([]);
  const [expected, setExpected] = useState<Expected[]>([]);
  const [days, setDays] = useState<MoneyDay[]>([]);
  const [groups, setGroups] = useState<MoneyGroup[]>([]);
  const [ready, setReady] = useState(false);
  const setupAsked = useRef(false);

  const reload = useCallback(async () => {
    const [a, c, t, b, r, d, bl, po, pt, st, ex, dy, gr] = await Promise.all([
      client.list<Account>(MONEY_ACCOUNT),
      client.list<Category>(MONEY_CATEGORY),
      client.list<Transaction>(MONEY_TRANSACTION),
      client.list<Budget>(MONEY_BUDGET),
      client.list<Recurring>(MONEY_RECURRING),
      client.list<Iou>(MONEY_IOU),
      client.list<Bill>(MONEY_BILL),
      client.list<Pool>(MONEY_POOL),
      client.list<Point>(MONEY_POINT),
      client.list<StablePart>(MONEY_STABLE),
      client.list<Expected>(MONEY_EXPECTED),
      client.list<MoneyDay>(MONEY_DAY),
      client.list<MoneyGroup>(MONEY_GROUP),
    ]);
    setGroups(gr.map((g) => ({ ...g, arrivalIds: g.arrivalIds ?? [], state: g.state ?? 'on_the_way' })));
    setDays([...dy].sort((x, y) => x.day.localeCompare(y.day)));
    setPools(po);
    setPoints(
      pt.map((x) => ({
        ...x,
        kind: x.kind ?? 'balance',
        accountId: x.accountId ?? null,
        poolId: x.poolId ?? null,
      })),
    );
    setStable(st);
    setExpected(ex.map((x) => ({ ...x, by: x.by ?? null, doneAt: x.doneAt ?? null, txId: x.txId ?? null })));
    setAccounts(a);
    setCategories([...c].sort((x, y) => (x.order ?? 0) - (y.order ?? 0)));
    setTransactions(
      t.map((x) => ({ ...TX_DEFAULTS, ...x })).sort((x, y) => y.occurredAt.localeCompare(x.occurredAt)),
    );
    setBudgets(b);
    setRecurring(r);
    setIous(d.map((x) => ({ ...IOU_DEFAULTS, ...x })));
    setBills(bl.map((x) => ({ ...BILL_DEFAULTS, ...x })).sort((x, y) => x.dueDate.localeCompare(y.dueDate)));
    setReady(true);
    if (!c.length && !setupAsked.current) {
      setupAsked.current = true;
      await api('/money/setup', { method: 'POST' }).catch(() => undefined);
      void client.sync().catch(() => undefined);
    }
  }, [client]);

  useEffect(() => {
    void reload();
  }, [reload, version]);

  const value = useMemo<MoneyCtx>(() => {
    const bySlug = (slug: string | null) => (slug ? categories.find((c) => c.slug === slug) : undefined);
    return {
      ready,
      accounts,
      categories,
      transactions,
      budgets,
      recurring,
      ious,
      bills,
      pools,
      points,
      stable,
      expected,
      days,
      groups,
      put: (entity, id, f) =>
        write(async (c) => (id ? (await c.upsert(entity, f, id), id) : c.upsert(entity, f))),
      drop: (entity, id) => write((c) => c.remove(entity, id)),
      saveBill: (id, f) =>
        write(async (c) => (id ? (await c.upsert(MONEY_BILL, f, id), id) : c.upsert(MONEY_BILL, f))),
      saveIou: (id, f) =>
        write(async (c) => (id ? (await c.upsert(MONEY_IOU, f, id), id) : c.upsert(MONEY_IOU, f))),
      removeIou: (id) => write((c) => c.remove(MONEY_IOU, id)),
      categoryBySlug: bySlug,
      addTransaction: (f) => write((c) => c.upsert(MONEY_TRANSACTION, { source: 'manual', ...f })),
      updateTransaction: (id, f) => write(async (c) => void (await c.upsert(MONEY_TRANSACTION, f, id))),
      removeTransaction: (id) => write((c) => c.remove(MONEY_TRANSACTION, id)),
      saveCategory: (id, f) =>
        write(async (c) => (id ? (await c.upsert(MONEY_CATEGORY, f, id), id) : c.upsert(MONEY_CATEGORY, f))),
      saveAccount: (id, f) =>
        write(async (c) => (id ? (await c.upsert(MONEY_ACCOUNT, f, id), id) : c.upsert(MONEY_ACCOUNT, f))),
      saveBudget: (id, f) =>
        write(async (c) => (id ? (await c.upsert(MONEY_BUDGET, f, id), id) : c.upsert(MONEY_BUDGET, f))),
      removeBudget: (id) => write((c) => c.remove(MONEY_BUDGET, id)),
      saveRecurring: (id, f) =>
        write(async (c) =>
          id ? (await c.upsert(MONEY_RECURRING, f, id), id) : c.upsert(MONEY_RECURRING, f),
        ),
      removeRecurring: (id) => write((c) => c.remove(MONEY_RECURRING, id)),
      importStatement: async (rows, accountId) =>
        write(async (c) => {
          const seen = [...transactions];
          let added = 0;
          const lower = (s: string | undefined) => (s ?? '').trim().toLowerCase();
          for (const r of rows) {
            const occurredAt = new Date(`${r.date}T${r.time ?? '12:00'}:00`).toISOString();
            const key = r.refNo
              ? `ref:${r.refNo}`
              : r.merchant !== undefined
                ? `orvyn:${r.date}:${r.time ?? ''}:${r.amountMinor}:${r.direction}:${r.merchant.slice(0, 40)}`
                : `stmt:${r.date}:${r.amountMinor}:${r.direction}:${r.description.slice(0, 40)}`;
            const candidate = {
              amountMinor: r.amountMinor,
              direction: r.direction,
              occurredAt,
              dedupeKey: key,
              source: 'statement',
            };
            if (findDuplicate(candidate, seen)) continue;
            // an ORVYN export re-imported: the same amount, day and merchant is the row already here, whatever its source
            if (
              r.merchant !== undefined &&
              seen.some(
                (e) =>
                  e.amountMinor === r.amountMinor &&
                  e.direction === r.direction &&
                  lower(e.merchant) === lower(r.merchant) &&
                  Math.abs(Date.parse(e.occurredAt) - Date.parse(occurredAt)) <= 36 * 3_600_000,
              )
            )
              continue;
            const m =
              r.merchant !== undefined
                ? { merchant: r.merchant, category: null }
                : cleanMerchant(narrationPayee(r.description));
            const named = r.category
              ? categories.find((c) => lower(c.name) === lower(r.category))
              : undefined;
            const fields = {
              amountMinor: r.amountMinor,
              direction: r.direction,
              occurredAt,
              merchant: m.merchant,
              rawMerchant: r.description.slice(0, 160),
              categoryId:
                named?.id ??
                (r.direction === 'debit' || m.category === 'salary' ? bySlug(m.category)?.id : null) ??
                null,
              accountId:
                (r.account && accounts.find((a) => lower(a.name) === lower(r.account))?.id) || accountId,
              source: 'statement' as const,
              dedupeKey: key,
              refNo: r.refNo,
              note: r.note ?? '',
              transfer: r.transfer ?? false,
              reviewed: false,
            };
            const id = await c.upsert(MONEY_TRANSACTION, fields);
            seen.push({ ...TX_DEFAULTS, ...fields, id } as Transaction);
            added++;
          }
          return { added, skipped: rows.length - added };
        }),
    };
  }, [
    ready,
    accounts,
    categories,
    transactions,
    budgets,
    recurring,
    ious,
    bills,
    pools,
    points,
    stable,
    expected,
    days,
    groups,
    write,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Defaults for fields a record written offline doesn't carry yet. */
const TX_DEFAULTS = TransactionFields.omit({ amountMinor: true, occurredAt: true }).parse({});
const BILL_DEFAULTS = BillFields.omit({ title: true, amountMinor: true, dueDate: true }).parse({});
const IOU_DEFAULTS = IouFields.omit({
  person: true,
  direction: true,
  amountMinor: true,
  startedAt: true,
}).parse({});

export function useMoney(): MoneyCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useMoney outside MoneyProvider');
  return c;
}

export const useMoneyMaybe = () => useContext(Ctx);
