import { Hlc, type SessionResponse } from '@orvyn/contracts';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiService } from '../src/modules/ai/ai.service';
import { type FakeModel } from '../src/modules/ai/fake.model';
import { DropService } from '../src/modules/drop/drop.service';
import { LibraryService } from '../src/modules/library/library.service';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/** Capture v2 (spec 0028 §C, S1): hints, files read in place, notes into Library, and the drop.proposed nudge. */
let h: Harness;
let me: SessionResponse;
let friend: SessionResponse;
let drop: DropService;
let lib: LibraryService;
let fake: FakeModel;
const clock = new Hlc('phone');

const push = (s: SessionResponse, id: string, fields: Record<string, unknown>) =>
  call<any>(h, 'POST', '/sync/push', {
    token: s.accessToken,
    body: {
      mutations: [
        { mutationId: v7(), entity: 'drop.item', entityId: id, op: 'upsert', fields, hlc: clock.tick() },
      ],
    },
  });
const changes = async (s: SessionResponse) =>
  (await call<any>(h, 'GET', '/sync/pull?cursor=0', { token: s.accessToken })).body.changes as any[];
const latest = async (s: SessionResponse, entity: string, id: string) =>
  (await changes(s)).filter((c) => c.entity === entity && c.entityId === id).at(-1)?.data;
const ofEntity = async (s: SessionResponse, entity: string) => {
  const byId = new Map<string, any>();
  for (const c of await changes(s)) if (c.entity === entity) byId.set(c.entityId, c.data);
  return [...byId.entries()].filter(([, d]) => d).map(([id, d]) => ({ id, ...d }));
};
const dropped = async (s: SessionResponse, fields: Record<string, unknown>) => {
  const id = v7();
  expect((await push(s, id, fields)).body.rejected).toEqual([]);
  await drop.drain();
  return { id, ...(await latest(s, 'drop.item', id)) };
};
const upload = async (s: SessionResponse, name: string, type: string, body: Buffer) => {
  const r = await fetch(`${h.url}/files`, {
    method: 'POST',
    headers: { authorization: `Bearer ${s.accessToken}`, 'content-type': type, 'x-file-name': name },
    body,
  });
  return (await r.json()) as { id: string };
};
const nudges = async (s: SessionResponse) =>
  ((await call<any>(h, 'GET', '/notifications', { token: s.accessToken })).body.items as any[]).filter(
    (n) => n.module === 'drop',
  );
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(64, 2)]);

beforeAll(async () => {
  h = await startApp([], { PROCESS_ROLE: 'api' });
  drop = h.app.get(DropService);
  lib = h.app.get(LibraryService);
  fake = h.app.get(AiService).model as FakeModel;
  me = (await signIn(h, OWNER)).body;
  const inv = await call<any>(h, 'POST', '/admin/invites', {
    token: me.accessToken,
    body: { email: 'friend@example.test', entitlements: ['drop'] },
  });
  friend = (await signIn(h, 'friend@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(() => h.close());

describe('the hint: what the person said it is', () => {
  it('is read first, without the usual cues, and says so', async () => {
    const pay = await dropped(me, { kind: 'text', text: 'call 500 plumber', hint: 'expense' });
    expect(pay.hint).toBe('expense');
    expect(pay.proposal).toMatchObject({ kind: 'expense', amount: 500 });
    expect(pay.proposal.why).toMatch(/You said/);
    const task = await dropped(me, { kind: 'text', text: 'netflix 649', hint: 'task' });
    expect(task.proposal.kind).toBe('task');
    const note = await dropped(me, {
      kind: 'text',
      text: 'the gate code is 4521\nand the wifi is on the fridge',
      hint: 'note',
    });
    expect(note.proposal).toMatchObject({ kind: 'note', title: 'the gate code is 4521' });
    expect((await push(me, v7(), { kind: 'text', text: 'x', hint: 'banana' })).body.rejected).toHaveLength(1);
  });

  it('scan bill: a photo with no receipt words is read as a payment, with the receipt kept', async () => {
    const f = await upload(me, 'IMG_2041.png', 'image/png', png());
    const r = await dropped(me, { kind: 'photo', fileId: f.id, fileName: 'IMG_2041.png', hint: 'expense' });
    expect(r.proposal).toMatchObject({ kind: 'expense', amount: 499, merchant: 'Cafe Aroma' });
    // without the hint the same photo is only a note
    const plain = await dropped(me, { kind: 'photo', fileId: f.id, fileName: 'IMG_2041.png' });
    expect(plain.proposal.kind).toBe('note');

    // a minute later, still unopened: one notification says what it read, with Add and Open
    await drop.nudge(OWNER_ID(), r.id);
    await drop.nudge(OWNER_ID(), r.id);
    const n = (await nudges(me)).filter((x) => x.url === `/drop?item=${r.id}`);
    expect(n).toHaveLength(1);
    expect(n[0].title).toMatch(/Read your bill: ₹499(\.00)? to Cafe Aroma/);
    expect(n[0].actions.map((a: any) => a.id)).toEqual(['add', 'open']);
    expect(n[0].actions[1].open).toBe(`/drop?item=${r.id}`);

    // Add = the person's confirmation: the payment is made with the receipt, the item is done
    const act = await call<any>(h, 'POST', `/notifications/${n[0].id}/actions/add`, {
      token: me.accessToken,
      body: {},
    });
    expect(act.status).toBe(200);
    const item = await latest(me, 'drop.item', r.id);
    expect(item.status).toBe('done');
    expect(item.resultRef).toMatch(/^money\.transaction:/);
    const txId = item.resultRef.split(':')[1];
    const tx = await latest(me, 'money.transaction', txId);
    expect(tx).toMatchObject({
      amountMinor: 49_900,
      source: 'receipt',
      receiptFileId: f.id,
      dropItemId: r.id,
    });
    // pressing again (another device) makes nothing new
    expect(await drop.add(OWNER_ID(), r.id)).toBe(item.resultRef);
    expect((await ofEntity(me, 'money.transaction')).filter((t) => t.dropItemId === r.id)).toHaveLength(1);
  });
});

describe('files are read in place', () => {
  it('a PDF is read by the model (the Library reader) and offered to keep in Library', async () => {
    const pdf = Buffer.from('%PDF-1.4\nPassport of A. Example\n%%EOF');
    const f = await upload(me, 'passport-copy.pdf', 'application/pdf', pdf);
    const before = fake.calls.length;
    const r = await dropped(me, { kind: 'file', fileId: f.id, fileName: 'passport-copy.pdf' });
    expect(fake.calls.length).toBe(before + 1);
    expect(r.proposal).toMatchObject({ kind: 'file', title: 'passport copy', category: 'Identity' });

    // Keep: filed in Library as a document, which Library then reads
    const ref = await drop.add(OWNER_ID(), r.id);
    expect(ref).toMatch(/^library\.doc:/);
    const docId = ref!.split(':')[1]!;
    expect(await latest(me, 'library.doc', docId)).toMatchObject({
      kind: 'file',
      fileId: f.id,
      category: 'Identity',
      source: 'drop',
      status: 'new',
    });
    await lib.drain();
    expect((await latest(me, 'library.doc', docId)).status).toBe('ready');
  });

  it('a text-like file is sent as words', async () => {
    const f = await upload(me, 'lunch.csv', 'text/csv', Buffer.from('spent 240 on lunch at swiggy'));
    const r = await dropped(me, { kind: 'file', fileId: f.id, fileName: 'lunch.csv' });
    expect(fake.calls.at(-1)!.text).toContain('spent 240 on lunch');
    expect(r.proposal).toMatchObject({ kind: 'expense', amount: 240 });
  });

  it('a file the model can’t read is offered to keep, without spending AI', async () => {
    const f = await upload(
      me,
      'tax_papers-2026.zip',
      'application/zip',
      Buffer.from('PK\x03\x04 not really'),
    );
    const before = fake.calls.length;
    const r = await dropped(me, { kind: 'file', fileId: f.id, fileName: 'tax_papers-2026.zip' });
    expect(fake.calls.length).toBe(before);
    expect(r.proposal).toMatchObject({ kind: 'file', title: 'tax papers 2026', category: 'Other' });
  });

  it('without Library, a file is never offered as one', async () => {
    const f = await upload(friend, 'scan.pdf', 'application/pdf', Buffer.from('%PDF-1.4 x'));
    const r = await dropped(friend, { kind: 'file', fileId: f.id, fileName: 'scan.pdf' });
    expect(r.proposal.kind).toBe('note');
  });
});

describe('a confirmed note becomes a Library note', () => {
  it('confirmed on a device: the server files it once and says where', async () => {
    const r = await dropped(me, { kind: 'text', text: 'ideas for the trip: hills, a lake, no long drives' });
    expect(r.proposal.kind).toBe('note');
    const edited = { ...r.proposal, title: 'Trip ideas' };
    await push(me, r.id, { status: 'done', correction: edited });
    const item = await latest(me, 'drop.item', r.id);
    expect(item.resultRef).toMatch(/^library\.doc:/);
    const docId = item.resultRef.split(':')[1];
    expect(await latest(me, 'library.doc', docId)).toMatchObject({
      kind: 'note',
      title: 'Trip ideas',
      status: 'ready',
      source: 'drop',
    });
    // the same confirmation arriving again (another device, a retry) adds nothing
    await push(me, r.id, { status: 'done', resultRef: null });
    const notes = (await ofEntity(me, 'library.doc')).filter((d) => d.title === 'Trip ideas');
    expect(notes).toHaveLength(1);
  });

  it('respects features and owners: no Library → a plain reason; nobody adds someone else’s item', async () => {
    const r = await dropped(friend, { kind: 'text', text: 'remember to water plants', hint: 'note' });
    expect(r.proposal.kind).toBe('note');
    expect(await drop.add(FRIEND_ID(), r.id)).toBeNull();
    expect((await latest(friend, 'drop.item', r.id)).problem).toMatch(/Library isn’t on/);
    expect(await drop.add(OWNER_ID(), r.id)).toBeNull(); // not mine
    expect(await latest(me, 'drop.item', r.id)).toBeUndefined();
  });

  it('looking at it on a device clears the notification', async () => {
    const f = await upload(me, 'bill.png', 'image/png', png());
    const r = await dropped(me, { kind: 'photo', fileId: f.id, fileName: 'bill.png' });
    await drop.nudge(OWNER_ID(), r.id);
    expect((await nudges(me)).find((x) => x.url === `/drop?item=${r.id}`)?.dismissedAt).toBeNull();
    await push(me, r.id, { status: 'dismissed' });
    const n = (
      (await call<any>(h, 'GET', '/notifications', { token: me.accessToken })).body.items as any[]
    ).find((x) => x.url === `/drop?item=${r.id}`);
    expect(n === undefined || n.dismissedAt !== null).toBe(true);
    // once looked at, no nudge goes out
    const later = await dropped(me, { kind: 'photo', fileId: f.id, fileName: 'bill.png' });
    await push(me, later.id, { status: 'kept' });
    await drop.nudge(OWNER_ID(), later.id);
    expect((await nudges(me)).some((x) => x.url === `/drop?item=${later.id}`)).toBe(false);
  });
});

const OWNER_ID = () => me.user.id;
const FRIEND_ID = () => friend.user.id;
