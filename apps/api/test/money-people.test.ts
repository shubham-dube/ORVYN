import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

let h: Harness;
let me: SessionResponse;
let other: SessionResponse;
const clock = new Hlc('dev');

const api = <T = any>(who: SessionResponse, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who.accessToken, body });
const push = (
  who: SessionResponse,
  entity: string,
  id: string,
  fields: Record<string, unknown>,
  op = 'upsert',
) =>
  api(who, 'POST', '/sync/push', {
    mutations: [{ mutationId: v7(), entity, entityId: id, op, fields, hlc: clock.tick() }],
  });
const rows = async (who: SessionResponse, entity: string) => {
  const changes = (await api(who, 'GET', '/sync/pull?cursor=0')).body.changes as any[];
  const last = new Map<string, any>();
  for (const c of changes) if (c.entity === entity) last.set(c.entityId, c);
  return [...last.values()].filter((c) => c.op !== 'delete').map((c) => ({ id: c.entityId, ...c.data }));
};
const people = async (who = me) => (await api(who, 'GET', '/money/people')).body as any[];
const balanceOf = async (name: string) => (await people()).find((p) => p.name === name)?.balanceMinor;
const inbox = async () =>
  ((await api(me, 'GET', '/notifications')).body.items as any[]).filter(
    (n) => n.module === 'money' && !n.dismissedAt,
  );
const act = (n: any, action: string) => api(me, 'POST', `/notifications/${n.id}/actions/${action}`, {});
const person = async (name: string, f: Record<string, unknown> = {}) => {
  const id = v7();
  await push(me, 'money.person', id, { name, ...f });
  return id;
};
const sms = async (direction: 'debit' | 'credit', amountMinor: number, merchant: string, raw = merchant) => {
  const id = v7();
  await push(me, 'money.transaction', id, {
    amountMinor,
    direction,
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    merchant,
    rawMerchant: raw,
    source: 'sms',
    reviewed: false,
  });
  return id;
};
const tx = async (id: string) => (await rows(me, 'money.transaction')).find((t) => t.id === id);

beforeAll(async () => {
  h = await startApp([], { PROCESS_ROLE: 'api' });
  me = (await signIn(h, OWNER)).body;
  await api(me, 'POST', '/money/setup');
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'other@example.test',
    entitlements: ['money', 'ipo'],
  });
  other = (await signIn(h, 'other@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(() => h.close());

describe('money with people (spec 0035 §3, ADR-0026)', () => {
  it('IPO’s movements with a partner are Money’s entries; the balance is their sum, the same in both (AC1)', async () => {
    const ravi = (await api(me, 'POST', '/ipo/pool/partners', { name: 'Ravi Varma', upi: 'ravi.v@okaxis' }))
      .body.id;
    const self = (await api(me, 'GET', '/ipo/pool/sources')).body[0].id;
    await api(me, 'POST', '/ipo/pool/ledger', {
      kind: 'fund',
      amount: 15000,
      sourceId: self,
      partnerId: ravi,
    });
    const back = (
      await api(me, 'POST', '/ipo/pool/ledger', { kind: 'return', amount: 5000, partnerId: ravi })
    ).body[0].id;

    expect(await balanceOf('Ravi Varma')).toBe(1_000_000);
    const p = (await rows(me, 'money.person')).find((x) => x.name === 'Ravi Varma');
    expect(p).toMatchObject({ upi: 'ravi.v@okaxis', sure: true });
    const entries = (await rows(me, 'money.person_entry')).filter((e) => e.personId === p.id);
    expect(entries.map((e) => [e.kind, e.amountMinor, e.tag]).sort()).toEqual([
      ['received', -500_000, 'ipo'],
      ['sent', 1_500_000, 'ipo'],
    ]);
    const ipoCash = (await api(me, 'GET', '/ipo/pool/summary')).body.partners.find(
      (x: any) => x.partnerId === ravi,
    ).cash;
    expect(ipoCash).toBe(1_000_000);

    // a mistake taken back in IPO goes from Money too; a rename follows
    await api(me, 'DELETE', `/ipo/pool/ledger/${back}`);
    await api(me, 'PUT', `/ipo/pool/partners/${ravi}`, { name: 'Ravi V' });
    expect(await balanceOf('Ravi V')).toBe(1_500_000);

    // devices can neither change nor remove what IPO wrote
    const sent = (await rows(me, 'money.person_entry')).find((e) => e.personId === p.id);
    expect((await push(me, 'money.person_entry', sent.id, { amountMinor: 1 })).body.rejected).toHaveLength(1);
    expect((await push(me, 'money.person_entry', sent.id, {}, 'delete')).body.rejected).toHaveLength(1);
    const forged = { personId: p.id, amountMinor: 100, on: new Date().toISOString(), tag: 'ipo' };
    expect((await push(me, 'money.person_entry', v7(), forged)).body.rejected).toHaveLength(1);
  });

  it('money given on someone’s behalf settles directly to zero (AC1)', async () => {
    const neha = await person('Neha Iyer');
    const arun = await person('Arun Das');
    const on = new Date().toISOString();
    // Neha gives me ₹15,000 to apply for her; I send it to Arun, for Neha
    await push(me, 'money.person_entry', v7(), {
      personId: neha,
      amountMinor: -1_500_000,
      on,
      kind: 'received',
    });
    await push(me, 'money.person_entry', v7(), {
      personId: arun,
      amountMinor: 1_500_000,
      on,
      kind: 'sent',
      forPersonId: neha,
      paidBy: 'Bhai, from his account',
    });
    expect(await balanceOf('Neha Iyer')).toBe(-1_500_000);
    expect(await balanceOf('Arun Das')).toBe(1_500_000);
    const r = await api(me, 'POST', '/money/people/settle', {
      fromId: arun,
      toId: neha,
      amountMinor: 1_500_000,
    });
    expect(r.status).toBe(201);
    expect(await balanceOf('Neha Iyer')).toBe(0);
    expect(await balanceOf('Arun Das')).toBe(0);
  });

  it('a bank payment with someone is asked about, never filed silently; “always” files the next with an Undo (AC2)', async () => {
    const meera = await person('Meera Pillai');
    const first = await sms('debit', 1_500_000, 'MEERA P');
    const ask = (await inbox()).find((n) => n.title === 'Sent ₹15,000 to MEERA P');
    expect(ask.body).toBe('Money with Meera Pillai?');
    expect(ask.actions.map((a: any) => a.id)).toEqual([`p.${meera}`, `always.${meera}`, 'none']);
    // nothing happened before the answer
    expect(await balanceOf('Meera Pillai')).toBe(0);
    expect((await tx(first)).reviewed).toBe(false);

    await act(ask, `always.${meera}`);
    expect(await balanceOf('Meera Pillai')).toBe(1_500_000);
    expect(await tx(first)).toMatchObject({ counted: false, reviewed: true });
    // the bank's way of writing her name is remembered
    expect((await rows(me, 'money.person')).find((x) => x.id === meera).aliases).toEqual(['MEERA P']);

    // she pays back: filed by the rule, with an Undo
    const back = await sms('credit', 1_500_000, 'MEERA P');
    expect(await balanceOf('Meera Pillai')).toBe(0);
    const filed = (await inbox()).find((n) => n.title === 'Received ₹15,000 · Meera Pillai');
    expect(filed.kind).toBe('filed');
    await act(filed, filed.actions[0].id);
    expect(await balanceOf('Meera Pillai')).toBe(1_500_000);
    expect((await tx(back)).reviewed).toBe(false);
    // and it is asked about the usual way
    expect((await inbox()).some((n) => n.title === '₹15,000 came in from MEERA P')).toBe(true);
  });

  it('“not with a person” goes on to the usual question; nobody who fits means no person question', async () => {
    await person('Kiran Rao');
    const t = await sms('debit', 24_000, 'KIRAN R');
    const ask = (await inbox()).find((n) => n.title === 'Sent ₹240 to KIRAN R');
    await act(ask, 'none');
    expect((await inbox()).some((n) => n.title === '₹240 at KIRAN R')).toBe(true);
    expect(t).toBeTruthy();
    const shop = await sms('debit', 24_000, 'Blue Tokai');
    expect((await inbox()).some((n) => n.title === 'Sent ₹240 to Blue Tokai')).toBe(false);
    expect((await inbox()).some((n) => n.title === '₹240 at Blue Tokai')).toBe(true);
    expect(shop).toBeTruthy();
  });

  it('a person’s money is theirs alone (AC9)', async () => {
    expect(await people(other)).toEqual([]);
    const mine = (await rows(me, 'money.person'))[0].id;
    const r = await push(other, 'money.person_entry', v7(), {
      personId: mine,
      amountMinor: 100,
      on: new Date().toISOString(),
    });
    expect(r.body.rejected).toHaveLength(1);
    const theirs = v7();
    await push(other, 'money.person', theirs, { name: 'Their friend' });
    expect(
      (await api(me, 'POST', '/money/people/settle', { fromId: mine, toId: theirs, amountMinor: 100 }))
        .status,
    ).toBe(404);
  });
});
