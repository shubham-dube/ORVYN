import { wallIn } from '@orvyn/today-parse';
import { describe, expect, it } from 'vitest';
import cases from '../fixtures/route.json';
import { CAPTURE_SUGGESTIONS, type Candidate, GO_COMMANDS, routeCapture, splitCapture } from '../src/index';

type Expect = Record<string, unknown> & { kind: string };
interface Case {
  input: string;
  now: string;
  timeZone: string;
  features: string[];
  expect: Expect[];
}

const local = (iso: string, tz: string) => {
  const w = wallIn(new Date(iso), tz);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.y}-${p(w.m)}-${p(w.d)} ${p(w.h)}:${p(w.mi)}`;
};

/** The fields a fixture can name, for the router's first candidate. */
function fields(c: Candidate, tz: string): Record<string, unknown> {
  switch (c.kind) {
    case 'task':
      return {
        kind: c.kind,
        title: c.task.title,
        inbox: c.inbox,
        dueDate: c.task.dueDate,
        dueAt: c.task.dueAt ? local(c.task.dueAt, tz) : null,
      };
    case 'expense':
    case 'income':
      return { kind: c.kind, amount: c.spend.amountMinor / 100, category: c.spend.category };
    case 'event':
      return { kind: c.kind, title: c.title, start: local(c.start, tz), durationMin: c.durationMin };
    case 'link':
      return { kind: c.kind, suggested: c.suggested, url: c.url };
    case 'find':
      return { kind: c.kind, query: c.query };
    case 'go':
      return { kind: c.kind, route: c.route };
    default:
      return { kind: c.kind };
  }
}

describe('route fixtures (spec 0028 AC1)', () => {
  it('has at least 60 sentences', () => expect((cases as Case[]).length).toBeGreaterThanOrEqual(60));
  for (const k of cases as Case[]) {
    it(`${JSON.stringify(k.input)} [${k.features.join(',')}]`, () => {
      const r = routeCapture(k.input, { now: new Date(k.now), timeZone: k.timeZone, features: k.features });
      const got = r.items.map((i) => {
        const first = i.candidates[0];
        if (!first) return { kind: 'none' };
        const f = fields(first, k.timeZone);
        return Object.fromEntries(
          Object.entries(f).filter(([key]) => key in (k.expect[0] ?? {}) || key === 'kind'),
        );
      });
      const want = k.expect.map((e) => e);
      expect(
        r.items.map((i, n) => {
          const f = i.candidates[0] ? fields(i.candidates[0], k.timeZone) : { kind: 'none' };
          return Object.fromEntries(Object.keys(want[n] ?? { kind: 1 }).map((key) => [key, f[key]]));
        }),
        JSON.stringify(got),
      ).toEqual(want);
    });
  }
});

const ctx = (features = ['today', 'money', 'library', 'vault', 'assistant']) => ({
  now: new Date('2026-12-18T09:30:00+05:30'),
  timeZone: 'Asia/Kolkata',
  features,
});

describe('routeCapture', () => {
  it('offers alternatives the Becomes row can switch to', () => {
    const [item] = routeCapture('call mom at 5', ctx()).items;
    expect(item!.candidates.map((c) => c.kind)).toEqual(['task', 'note', 'event', 'ask']);
  });

  it('never offers what the person does not have', () => {
    const kinds = routeCapture('spent 240 on lunch', ctx(['today'])).items[0]!.candidates.map((c) => c.kind);
    expect(kinds).not.toContain('expense');
    expect(kinds).not.toContain('note');
    expect(kinds).not.toContain('ask');
    expect(routeCapture('spent 240 on lunch', ctx([])).items[0]!.candidates).toEqual([]);
  });

  it('matches the person’s category and account', () => {
    const c = routeCapture('paid 240 lunch from hdfc', {
      ...ctx(),
      categories: [
        { id: 'c1', name: 'Food & dining', slug: 'food' },
        { id: 'c2', name: 'Rent', slug: 'rent' },
      ],
      accounts: [
        { id: 'a1', name: 'Salary account', institution: 'HDFC', last4: '1234', kind: 'bank' },
        { id: 'a2', name: 'Wallet', kind: 'cash' },
      ],
    }).items[0]!.candidates[0]!;
    expect(c).toMatchObject({ kind: 'expense', categoryId: 'c1', accountId: 'a1' });
    const cash = routeCapture('spent 80 on auto cash', {
      ...ctx(),
      accounts: [{ id: 'a2', name: 'Wallet', kind: 'cash' }],
    }).items[0]!.candidates[0]!;
    expect(cash).toMatchObject({ kind: 'expense', accountId: 'a2' });
    const card = routeCapture('paid 999 on card 1234', {
      ...ctx(),
      accounts: [{ id: 'a1', name: 'Card', last4: '1234', kind: 'card' }],
    }).items[0]!.candidates[0]!;
    expect(card).toMatchObject({ accountId: 'a1' });
  });

  it('flags words that look like a date the rules did not read', () => {
    const c = routeCapture('meet the plumber sometime after diwali', ctx()).items[0]!.candidates[0]!;
    expect(c.kind).toBe('task');
    if (c.kind === 'task') expect(c.unread).toBe(true);
  });

  it('empty text has no items', () => expect(routeCapture('  \n ', ctx()).items).toEqual([]));
});

describe('splitCapture', () => {
  const s = (t: string) => splitCapture(t, ctx());
  it('keeps one-thing sentences whole', () => {
    expect(s('Dinner with Riya, Kabir at 8')).toEqual(['Dinner with Riya, Kabir at 8']);
    expect(s('paid 1,200 for groceries')).toEqual(['paid 1,200 for groceries']);
    expect(s('what did I buy, and where?')).toHaveLength(1);
  });
  it('keeps a long pasted paragraph as one item', () => {
    const para = 'line one is here\n' + 'x'.repeat(300);
    expect(s(para)).toHaveLength(1);
  });
  it('splits lines, semicolons and lists', () => {
    expect(s('a; b\n\n* c')).toEqual(['a', 'b', 'c']);
    expect(s('1. buy milk\n2. call mom')).toEqual(['buy milk', 'call mom']);
  });
});

describe('CAPTURE_SUGGESTIONS', () => {
  it('follows the time of day and the features', () => {
    const morning = CAPTURE_SUGGESTIONS(new Date('2026-12-18T08:00:00+05:30'));
    const evening = CAPTURE_SUGGESTIONS(new Date('2026-12-18T19:00:00+05:30'));
    expect(morning).not.toEqual(evening);
    const onlyToday = CAPTURE_SUGGESTIONS(new Date('2026-12-18T19:00:00+05:30'), 'Asia/Kolkata', ['today']);
    expect(onlyToday.every((x) => x.feature === 'today')).toBe(true);
  });
  it('every suggestion routes to its own kind', () => {
    for (const h of ['08:00', '13:00', '19:00', '23:30'])
      for (const x of CAPTURE_SUGGESTIONS(new Date(`2026-12-18T${h}:00+05:30`))) {
        const first = routeCapture(x.text, ctx()).items[0]!.candidates[0]!;
        expect(first.kind, x.text).toBe(x.kind);
      }
  });
});

describe('GO_COMMANDS', () => {
  it('has unique ids and words', () => {
    expect(new Set(GO_COMMANDS.map((g) => g.id)).size).toBe(GO_COMMANDS.length);
    const words = GO_COMMANDS.flatMap((g) => g.words);
    expect(new Set(words).size).toBe(words.length);
  });
});
