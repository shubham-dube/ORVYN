import type { Page } from '@playwright/test';
import { API } from './helpers';

/**
 * A Money with something in every corner, in the shape the Money v3 design shows (spec 0034): banks with checked
 * balances, cards on a shared limit and a borrowed one, stable debt, money to come, a waiting payment, a cash charge
 * to ask about, the same bank three times, and a few months of spending. Invented people and amounts throughout.
 */
export async function seedMoney(page: Page, token: string) {
  const now = new Date();
  const ago = (days: number, hour = 12, minute = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() - days);
    d.setHours(hour, minute, 0, 0);
    // today's moments that haven't come yet are moved to earlier today
    if (d > now) d.setTime(now.getTime() - (24 - hour) * 60_000 - minute * 1000);
    return d.toISOString();
  };
  const ymd = (days: number) => ago(days).slice(0, 10);
  const id = () => crypto.randomUUID();
  const rows: { entity: string; entityId: string; fields: Record<string, unknown> }[] = [];
  const put = (entity: string, fields: Record<string, unknown>, entityId = id()) => {
    rows.push({ entity, entityId, fields });
    return entityId;
  };

  const cat: Record<string, string> = {};
  for (const [i, [slug, name, colour, kind, icon]] of (
    [
      ['food', 'Food & dining', 'amber', 'expense', 'utensils'],
      ['groceries', 'Groceries', 'emerald', 'expense', 'shopping-basket'],
      ['transport', 'Transport', 'sky', 'expense', 'car'],
      ['shopping', 'Shopping', 'violet', 'expense', 'shopping-bag'],
      ['bills', 'Bills & utilities', 'cyan', 'expense', 'receipt'],
      ['rent', 'Rent', 'coral', 'expense', 'house'],
      ['subscriptions', 'Subscriptions', 'gold', 'expense', 'repeat'],
      ['fees', 'Fees & charges', 'slate', 'expense', 'badge-percent'],
      ['refunds', 'Refunds', 'emerald', 'income', 'undo-2'],
      ['salary', 'Salary', 'emerald', 'income', 'briefcase'],
    ] as const
  ).entries())
    cat[slug] = put('money.category', { name, kind, colour, order: i, slug, icon });

  const bank = (name: string, institution: string, last4: string, extra: Record<string, unknown> = {}) =>
    put('money.account', {
      name,
      kind: 'bank',
      institution,
      last4,
      identities: [{ t: 'digits', v: last4, by: 'you' }],
      ...extra,
    });
  const hdfc = bank('HDFC Bank', 'HDFC', '4417');
  const kotak = bank('Kotak Savings', 'Kotak', '0902');
  const sbi = bank('SBI Salary', 'SBI', '3371');
  const cash = put('money.account', { name: 'Cash', kind: 'cash' });
  // the same bank, made twice more by messages: Join suggests itself
  bank('HDFC', 'HDFC', '4417');
  bank('HDFC ··4417', 'HDFC', '4417');

  const pool = put('money.pool', { name: 'ICICI', institution: 'ICICI', limitMinor: 200_000_00 });
  const card = (name: string, institution: string, last4: string, extra: Record<string, unknown> = {}) =>
    put('money.account', {
      name,
      kind: 'card',
      institution,
      last4,
      network: 'visa',
      identities: [{ t: 'digits', v: last4, by: 'you' }],
      statementDay: 5,
      dueDay: 25,
      cashChargeBp: 200,
      ...extra,
    });
  const coral = card('ICICI Coral', 'ICICI', '8810', { poolId: pool, network: 'rupay' });
  card('ICICI Amazon Pay', 'ICICI', '1204', { poolId: pool });
  const regalia = card('HDFC Regalia', 'HDFC', '5582', {
    creditLimitMinor: 150_000_00,
    network: 'mastercard',
  });
  const sbiCard = card('SBI Card', 'SBI', '2290', { creditLimitMinor: 100_000_00, dueDay: 9 });
  const axis = card('Dad’s Axis card', 'Axis', '6031', { holder: 'Dad', creditLimitMinor: 50_000_00 });

  const point = (
    where: { accountId?: string; poolId?: string },
    amount: number,
    at: string,
    source: string,
  ) =>
    put('money.point', {
      accountId: null,
      poolId: null,
      ...where,
      at,
      kind: 'balance',
      amountMinor: amount,
      source,
    });
  point({ accountId: hdfc }, 38_240_00, ago(0, 14, 2), 'sms');
  point({ accountId: kotak }, 12_610_00, ago(0, 9, 42), 'sms');
  point({ accountId: sbi }, 6_150_00, ago(4, 19), 'person');
  point({ accountId: cash }, 4_000_00, ago(1, 21), 'person');
  point({ poolId: pool }, 164_000_00, ago(1, 10), 'statement');
  point({ accountId: regalia }, 96_500_00, ago(2, 10), 'statement');
  point({ accountId: sbiCard }, 12_400_00, ago(3, 10), 'statement');
  point({ accountId: axis }, 24_000_00, ago(3, 10), 'person');

  const from = ymd(60);
  // stable debt since January, paid down twice since
  const jan = `${new Date().getFullYear()}-01-01`;
  for (const [name, first, now] of [
    ['My own', 160_000_00, 130_000_00],
    ['With Rohan', 70_000_00, 60_000_00],
    ['With Meera', 30_000_00, 30_000_00],
  ] as const) {
    const key = id();
    put('money.stable', { key, name, amountMinor: first, from: jan });
    if (now !== first) put('money.stable', { key, name, amountMinor: now, from });
  }
  put('money.expected', { name: 'IPO refund', amountMinor: 15_000_00, by: ymd(-2) });

  // six months of ordinary spending, so Spending and How it changed have something to say
  const tx = (fields: Record<string, unknown>) =>
    put('money.transaction', { direction: 'debit', source: 'sms', reviewed: true, ...fields });
  const spend: [string, string, number, string][] = [
    ['Swiggy', 'food', 420, hdfc],
    ['Blue Tokai', 'food', 310, regalia],
    ['BigBasket', 'groceries', 2_180, hdfc],
    ['Uber', 'transport', 260, sbiCard],
    ['Airtel', 'bills', 999, hdfc],
    ['Netflix', 'subscriptions', 649, regalia],
    ['Myntra', 'shopping', 1_850, coral],
  ];
  for (let m = 0; m < 6; m++)
    for (const [i, [merchant, slug, rupees, accountId]] of spend.entries()) {
      const day = m * 30 + 2 + i * 3;
      if (day < 1) continue;
      tx({
        merchant,
        amountMinor: Math.round(rupees * (1 + ((m * 7 + i) % 5) / 10)) * 100,
        categoryId: cat[slug],
        accountId,
        occurredAt: ago(day, 13),
      });
    }
  tx({
    merchant: 'House rent',
    amountMinor: 18_000_00,
    categoryId: cat.rent,
    accountId: hdfc,
    occurredAt: ago(9, 9),
  });
  tx({
    merchant: 'Acme Corp',
    direction: 'credit',
    amountMinor: 52_000_00,
    categoryId: cat.salary,
    accountId: sbi,
    occurredAt: ago(8, 10),
  });
  tx({
    merchant: 'Myntra',
    direction: 'credit',
    amountMinor: 1_200_00,
    categoryId: cat.refunds,
    accountId: coral,
    occurredAt: ago(2, 18),
  });
  // the interest a card charged: cost of debt, kept apart from spending
  tx({
    merchant: 'Finance charges',
    amountMinor: 1_480_00,
    categoryId: cat.fees,
    accountId: coral,
    occurredAt: ago(4, 6),
  });
  // budgets, so Where it went says what's left
  const month = new Date().toISOString().slice(0, 7);
  for (const [slug, rupees] of [
    ['rent', 18_000],
    ['food', 600],
    ['groceries', 4_000],
  ] as const)
    put('money.budget', { categoryId: cat[slug], amountMinor: rupees * 100, from: month });
  // a payment from digits ORVYN hasn't seen: it waits for one answer
  tx({
    merchant: 'Blinkit',
    amountMinor: 540_00,
    rawMerchant: 'BLINKIT',
    accountId: null,
    accountHint: { institution: 'Kotak', last4: '7734', kind: 'bank' },
    reviewed: false,
    note: '',
    dedupeKey: `seed-waiting-${id()}`,
    occurredAt: ago(0, 11, 5),
  });
  // a big charge on a card to a wallet: ORVYN asks if it was cash
  tx({
    merchant: 'PayZapp wallet load',
    amountMinor: 30_000_00,
    accountId: coral,
    occurredAt: ago(0, 11, 20),
  });
  tx({
    merchant: 'PayZapp',
    direction: 'credit',
    amountMinor: 29_400_00,
    accountId: kotak,
    occurredAt: ago(0, 11, 40),
    counted: false,
  });

  const hlc = (i: number) => `${String(Date.now()).padStart(15, '0')}:${String(i).padStart(5, '0')}:seed`;
  for (let i = 0; i < rows.length; i += 200) {
    const r = await page.request.post(`${API}/sync/push`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        mutations: rows.slice(i, i + 200).map((m, j) => ({
          mutationId: id(),
          entity: m.entity,
          entityId: m.entityId,
          op: 'upsert',
          fields: m.fields,
          hlc: hlc(i + j),
        })),
      },
    });
    const body = (await r.json()) as { applied?: unknown[]; rejected?: { reason?: string }[] };
    if (!r.ok() || (body.rejected?.length ?? 0) > 0)
      throw new Error(`seed rejected: ${JSON.stringify(body.rejected ?? body).slice(0, 600)}`);
  }
  // a year of month-end figures, as the old spreadsheet had them: History draws from these (spec 0034 §8)
  const year = new Date().getFullYear();
  const months = Array.from({ length: new Date().getMonth() }, (_, i) => i);
  const end = (m: number) => new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10);
  const wave = (m: number, base: number, slope: number) =>
    Math.round((base - slope * m + ((m * 37) % 11) * 900) * 100);
  const points = months.flatMap((m) => [
    { accountId: hdfc, poolId: null, day: end(m), kind: 'balance', amountMinor: wave(m, 30_000, -600) },
    { accountId: kotak, poolId: null, day: end(m), kind: 'balance', amountMinor: wave(m, 9_000, -300) },
    { accountId: sbi, poolId: null, day: end(m), kind: 'balance', amountMinor: wave(m, 5_000, -100) },
    { accountId: null, poolId: pool, day: end(m), kind: 'balance', amountMinor: wave(m, 1_90_000, 2_000) },
    { accountId: regalia, poolId: null, day: end(m), kind: 'balance', amountMinor: wave(m, 1_10_000, 1_500) },
    { accountId: sbiCard, poolId: null, day: end(m), kind: 'balance', amountMinor: wave(m, 30_000, 1_600) },
  ]);
  const sheet = await page.request.post(`${API}/money/sheet`, {
    headers: { authorization: `Bearer ${token}` },
    data: { points, stable: [] },
  });
  if (!sheet.ok()) throw new Error(`seed sheet: ${await sheet.text()}`);
  return { hdfc, kotak, sbi, cash, pool, coral, regalia, sbiCard, axis };
}
