import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiService } from '../src/modules/ai/ai.service';
import type { FakeModel } from '../src/modules/ai/fake.model';
import { candidates, couldBe, looksLikePerson } from '../src/modules/money/payee-guess';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** The AI fallback for short or garbled payee names (spec 0035 §4). Every name here is invented. */

let h: Harness;
let me: SessionResponse;
let fake: FakeModel;
const clock = new Hlc('dev');

const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const push = (entity: string, id: string, fields: Record<string, unknown>) =>
  api(me, 'POST', '/sync/push', {
    mutations: [{ mutationId: v7(), entity, entityId: id, op: 'upsert', fields, hlc: clock.tick() }],
  });
const person = async (name: string, f: Record<string, unknown> = {}) => {
  const id = v7();
  await push('money.person', id, { name, ...f });
  return id;
};
const sms = async (merchant: string, amountMinor = 50_000, raw = merchant) => {
  const id = v7();
  await push('money.transaction', id, {
    amountMinor,
    direction: 'debit',
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    merchant,
    rawMerchant: raw,
    source: 'sms',
    reviewed: false,
  });
  return id;
};
const inbox = async () =>
  ((await api(me, 'GET', '/notifications')).body.items as any[]).filter(
    (n) => n.module === 'money' && !n.dismissedAt,
  );
const asked = (t: string) => inbox().then((all) => all.find((n) => n.title === t));
const guesses = () => fake.calls.filter((c) => c.task === 'money.payee');

beforeAll(async () => {
  h = await startApp([], { PROCESS_ROLE: 'api', AI_PROVIDER: 'fake' });
  fake = h.app.get(AiService).model as FakeModel;
  me = (await signIn(h, OWNER)).body;
  await api(me, 'POST', '/money/setup');
});
afterAll(() => h.close());

describe('who a garbled payee could be, before any AI', () => {
  it('a person’s name, not a shop', () => {
    expect(looksLikePerson('PRIYNKA S')).toBe(true);
    expect(looksLikePerson('RAVIKMR')).toBe(true);
    expect(looksLikePerson('Sharma Medical Stores')).toBe(false);
    expect(looksLikePerson('ACME TECHNOLOGIES PVT LTD')).toBe(false);
    expect(looksLikePerson('AB')).toBe(false);
  });

  it('loosely close: typos, cut-offs, run together; not just anyone', () => {
    expect(couldBe('PRIYNKA S', 'Priyanka Sharma')).toBe(true);
    expect(couldBe('RAVIKMR', 'Ravi Kumar')).toBe(true);
    expect(couldBe('RAVIKUMARS', 'Ravi Kumar')).toBe(true);
    expect(couldBe('PRIYNKA S', 'Ravi Kumar')).toBe(false);
    expect(couldBe('MEENA', 'Neha Iyer')).toBe(false);
    const people = [
      { id: '1', name: 'Priyanka Sharma' },
      { id: '2', name: 'Ravi Kumar' },
      { id: '3', name: 'Priya Nair', archived: true },
    ];
    expect(candidates('PRIYNKA S', people).map((c) => c.id)).toEqual(['1']);
  });
});

describe('the AI fallback for payee names (spec 0035 §4)', () => {
  let priyanka: string;

  it('a garbled name nobody matches is guessed, sending only the close people’s names, and still asked', async () => {
    priyanka = await person('Priyanka Sharma', { phone: '9800000001', upi: 'priyanka.s@okhdfc' });
    await person('Ravi Kumar');
    fake.handlers['money.payee'] = () => ({ pick: 1, sure: true });
    await sms('PRIYNKA S', 50_000, 'UPI/P2A/123/PRIYNKA S/p.s.12@ybl');
    const ask = await asked('Sent ₹500 to PRIYNKA S');
    expect(ask.body).toBe('Money with Priyanka Sharma? A guess from the name.');
    expect(ask.actions.map((a: any) => a.id)).toEqual([`p.${priyanka}`, `always.${priyanka}`, 'none']);
    const sent = guesses().at(-1)!.text;
    expect(sent).toContain('Priyanka Sharma');
    expect(sent).not.toMatch(/Ravi|9800000001|okhdfc|ybl|500/);

    // yes: the name is learnt, so next time no AI is needed
    await api(me, 'POST', `/notifications/${ask.id}/actions/p.${priyanka}`, {});
    const before = guesses().length;
    await sms('PRIYNKA S', 20_000);
    expect((await asked('Sent ₹200 to PRIYNKA S')).body).toBe('Money with Priyanka Sharma?');
    expect(guesses()).toHaveLength(before);
  });

  it('an unsure answer asks nothing about people; the usual question goes on', async () => {
    fake.handlers['money.payee'] = () => ({ pick: 2, sure: false });
    await sms('RAVIKMRR', 30_000);
    expect(await asked('Sent ₹300 to RAVIKMRR')).toBeUndefined();
    expect(await asked('₹300 at RAVIKMRR')).toBeTruthy();
  });

  it('a shop, or a name nobody is close to, never reaches the AI', async () => {
    const before = guesses().length;
    await sms('Sharma Medical Stores', 40_000);
    await sms('ZORAWAR', 40_100);
    expect(guesses()).toHaveLength(before);
    expect(await asked('Sent ₹400 to Sharma Medical Stores')).toBeUndefined();
  });

  it('a pick outside the list is ignored', async () => {
    fake.handlers['money.payee'] = () => ({ pick: 9, sure: true });
    await sms('RAVI KMRA', 31_000);
    expect(await asked('Sent ₹310 to RAVI KMRA')).toBeUndefined();
  });
});
