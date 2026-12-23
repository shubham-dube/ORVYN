import type { LinkAskStatus, LinkMeta, LinkOpened, LinkView, SessionResponse } from '@orvyn/contracts';
import { linkMaster, openPart, sealLink } from '@orvyn/vault-crypto';
import { and, eq } from 'drizzle-orm';
import { v7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/db.module';
import { notifications } from '../src/modules/notify/notify.schema';
import { VaultLinksService } from '../src/modules/vault/links.service';
import { vaultLinkParts } from '../src/modules/vault/vault.schema';
import { call, type Harness, OWNER, signIn, startApp } from './harness';

/**
 * Secure links to card details (ADR-0025, spec 0034 §4): the server keeps only ciphertext, a check value and times,
 * opens with the password (5 tries), and releases a piece only after the owner allows it, to that browser, for
 * minutes. Invented cards and numbers only.
 */

let h: Harness;
let db: Db;
let me: SessionResponse;
let friend: SessionResponse;
let links: VaultLinksService;
const kdf = { ops: 2, memKiB: 1024 };
const card = '0193b2f0-7c3a-7a11-9d6e-0a1b2c3d4e61';
const other = '0193b2f0-7c3a-7a11-9d6e-0a1b2c3d4e62';
const password = 'amber-otter-quill-tango';
const api = <T = any>(who: SessionResponse | null, method: string, path: string, body?: unknown) =>
  call<T>(h, method, path, { token: who?.accessToken, body });

/** A link made as the owner's device makes one: sealed on the device, the link key kept for the fragment. */
async function makeLink(over: Record<string, unknown> = {}) {
  const id = v7();
  const sealed = await sealLink(
    id,
    [
      { card, field: 'label', value: 'Yarra card ··1111' },
      { card, field: 'number', value: '4111 1111 1111 1111' },
      { card, field: 'cvv', value: '123' },
      { card: other, field: 'label', value: 'Kestrel ··0005' },
      { card: other, field: 'number', value: '3782 822463 10005' },
    ],
    password,
    { kdf },
  );
  const r = await api(me, 'POST', '/vault/links', {
    id,
    salt: sealed.salt,
    kdf,
    check: sealed.check,
    ends: '1h',
    viewMinutes: 2,
    cardIds: [card, other],
    parts: sealed.parts,
    ...over,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { id, sealed };
}

beforeAll(async () => {
  h = await startApp();
  db = h.app.get<Db>(DB);
  links = h.app.get(VaultLinksService);
  me = (await signIn(h, OWNER)).body;
  const inv = await api(me, 'POST', '/admin/invites', {
    email: 'friend6@example.test',
    entitlements: ['vault'],
  });
  friend = (await signIn(h, 'friend6@example.test', { invite: inv.body.link.split('/join/')[1] })).body;
});
afterAll(async () => {
  links.now = () => Date.now();
  await h?.close();
});

describe('a secure link (ADR-0025)', () => {
  it('opens with the right password only; names come sealed; nothing else before an OK', async () => {
    const { id, sealed } = await makeLink();
    const m0 = await api<LinkMeta>(null, 'GET', `/l/${id}`);
    expect(m0.body.triesLeft).toBe(5);
    expect(typeof m0.body.from).toBe('string');
    expect(m0.body.from).not.toContain(' '); // a first name only
    expect(Object.keys(m0.body).sort()).toEqual(['endsAt', 'from', 'kdf', 'salt', 'triesLeft']); // nothing about the cards
    const wrong = await linkMaster(sealed.linkKey, 'amber-otter-quill-tangO', sealed.salt, kdf);
    const w = await api(null, 'POST', `/l/${id}/open`, { check: wrong.check });
    expect(w.status).toBe(401);
    expect(w.body.error.message).toBe('Wrong password. 4 tries left.');
    expect((await api<LinkMeta>(null, 'GET', `/l/${id}`)).body.triesLeft).toBe(4);

    const { master, check } = await linkMaster(sealed.linkKey, password, sealed.salt, kdf);
    const o = await api<LinkOpened>(null, 'POST', `/l/${id}/open`, { check });
    expect(o.status).toBe(200);
    expect(o.body.labels).toHaveLength(2);
    const names = await Promise.all(o.body.labels.map((p) => openPart(master, id, p)));
    expect(names.sort()).toEqual(['Kestrel ··0005', 'Yarra card ··1111']);
    expect(o.body.fields).toEqual(
      expect.arrayContaining([
        { card, field: 'number' },
        { card, field: 'cvv' },
      ]),
    );
    expect(JSON.stringify(o.body)).not.toContain(sealed.parts[1]!.blob);

    // ask: the owner is told, with ids only
    const a = await api(null, 'POST', `/l/${id}/ask`, { session: o.body.session, cards: [card] });
    expect(a.status).toBe(200);
    const [n] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.ownerId, me.user.id), eq(notifications.ref, `vault.ask:${a.body.askId}`)));
    // who, how many cards and which fields, never a card's name or a detail; Allow is never on the notification
    expect(n).toMatchObject({ title: 'Someone wants to see a card', priority: 'urgent' });
    expect(n!.body).toMatch(/^Number, CVV\. .*Answer in 2 minutes\.$/);
    expect(n!.actions.map((x) => x.id)).toEqual(['review', 'deny']);
    expect(`${n!.title} ${n!.body}`).not.toMatch(/Yarra|Kestrel|4111|123/);
    // and that it was opened, quietly
    const [opened] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.ownerId, me.user.id), eq(notifications.ref, `vault.link:${id}`)));
    expect(opened).toMatchObject({ title: 'Someone opened your link', priority: 'normal' });

    let s = await api<LinkAskStatus>(null, 'GET', `/l/${id}/asks/${a.body.askId}?session=${o.body.session}`);
    expect(s.body).toEqual({ state: 'asking', shownUntil: null, parts: [] });

    // the owner allows the number only (not the CVV, not the other card)
    const ans = await api(me, 'POST', `/vault/links/asks/${a.body.askId}/answer`, {
      allow: [
        { card, field: 'number' },
        { card: other, field: 'number' },
      ],
      minutes: 2,
    });
    expect(ans.status).toBe(200);
    expect(ans.body.allowed).toEqual([{ card, field: 'number' }]);
    s = await api<LinkAskStatus>(null, 'GET', `/l/${id}/asks/${a.body.askId}?session=${o.body.session}`);
    expect(s.body.state).toBe('allowed');
    expect(s.body.parts.map((p) => p.field)).toEqual(['number']);
    expect(await openPart(master, id, s.body.parts[0]!)).toBe('4111 1111 1111 1111');

    // answered once; another browser's session sees nothing of it
    expect(
      (await api(me, 'POST', `/vault/links/asks/${a.body.askId}/answer`, { allow: [] })).body.error.code,
    ).toBe('answered');
    const o2 = await api<LinkOpened>(null, 'POST', `/l/${id}/open`, { check });
    expect((await api(null, 'GET', `/l/${id}/asks/${a.body.askId}?session=${o2.body.session}`)).status).toBe(
      404,
    );

    // Deny, straight from the notification: that browser is told no
    const d = await api(null, 'POST', `/l/${id}/ask`, { session: o2.body.session, cards: null });
    const [dn] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.ownerId, me.user.id), eq(notifications.ref, `vault.ask:${d.body.askId}`)));
    expect(dn!.title).toBe('Someone wants to see 2 cards');
    expect((await api(me, 'POST', `/notifications/${dn!.id}/actions/deny`)).status).toBeLessThan(300);
    const ds = await api<LinkAskStatus>(
      null,
      'GET',
      `/l/${id}/asks/${d.body.askId}?session=${o2.body.session}`,
    );
    expect(ds.body).toEqual({ state: 'denied', shownUntil: null, parts: [] });

    // after the minutes the page is refused
    const t0 = Date.now();
    links.now = () => t0 + 3 * 60_000;
    s = await api<LinkAskStatus>(null, 'GET', `/l/${id}/asks/${a.body.askId}?session=${o.body.session}`);
    expect(s.body).toEqual({ state: 'over', shownUntil: null, parts: [] });

    // an ask not answered within 2 minutes lapses
    const late = await api(null, 'POST', `/l/${id}/ask`, { session: o.body.session, cards: null });
    links.now = () => t0 + 6 * 60_000;
    expect(
      (
        await api(me, 'POST', `/vault/links/asks/${late.body.askId}/answer`, {
          allow: [{ card, field: 'cvv' }],
        })
      ).body.error.code,
    ).toBe('answered');

    // Shared links: what happened, no contents
    const list = await api<LinkView[]>(me, 'GET', '/vault/links');
    const mine = list.body.find((l) => l.id === id)!;
    expect(mine.state).toBe('open');
    expect(mine.tries).toBe(1);
    expect(mine.asks.map((x) => x.state)).toEqual(['lapsed', 'denied', 'over']);
    expect(JSON.stringify(mine)).not.toContain('v1.');
    links.now = () => Date.now();

    // End now: the ciphertext goes and the page is told
    expect((await api(me, 'POST', `/vault/links/${id}/end`)).status).toBe(204);
    expect(await db.select().from(vaultLinkParts).where(eq(vaultLinkParts.linkId, id))).toEqual([]);
    expect((await api(null, 'POST', `/l/${id}/open`, { check })).body.error.code).toBe('link_ended');
  });

  it('photos follow one request each; the PIN can’t be sent', async () => {
    const { id, sealed } = await makeLink();
    const photo = await sealLink(id, [{ card, field: 'front', value: 'aGVsbG8=' }], password, {
      kdf,
      fixed: {
        linkKey: Buffer.from(sealed.linkKey, 'base64url'),
        salt: Buffer.from(sealed.salt, 'base64url'),
        nonces: [new Uint8Array(24).fill(3)],
      },
    });
    expect((await api(me, 'POST', `/vault/links/${id}/parts`, { parts: photo.parts })).status).toBe(204);
    const pin = await api(me, 'POST', `/vault/links/${id}/parts`, {
      parts: [{ card, field: 'pin', blob: photo.parts[0]!.blob }],
    });
    expect(pin.status).toBe(400);
    const list = await api<LinkView[]>(me, 'GET', '/vault/links');
    expect(list.body.find((l) => l.id === id)!.fields).toContainEqual({ card, field: 'front' });
  });

  it('five wrong passwords close the link and tell the owner', async () => {
    const { id, sealed } = await makeLink();
    const wrong = await linkMaster(sealed.linkKey, 'nope', sealed.salt, kdf);
    for (let i = 0; i < 4; i++)
      expect((await api(null, 'POST', `/l/${id}/open`, { check: wrong.check })).status).toBe(401);
    expect((await api(null, 'POST', `/l/${id}/open`, { check: wrong.check })).body.error.code).toBe(
      'link_ended',
    );
    const { check } = await linkMaster(sealed.linkKey, password, sealed.salt, kdf);
    expect((await api(null, 'POST', `/l/${id}/open`, { check })).status).toBe(410);
    const list = await api<LinkView[]>(me, 'GET', '/vault/links');
    expect(list.body.find((l) => l.id === id)).toMatchObject({ state: 'closed', endedBy: 'tries', tries: 5 });
    const [n] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.ownerId, me.user.id), eq(notifications.ref, `vault.link:${id}`)));
    expect(n?.title).toBe('A card link closed after 5 wrong passwords');
  });

  it('a link past its time ends on its own', async () => {
    const { id, sealed } = await makeLink({ ends: '15m' });
    links.now = () => Date.now() + 16 * 60_000;
    const { check } = await linkMaster(sealed.linkKey, password, sealed.salt, kdf);
    expect((await api(null, 'POST', `/l/${id}/open`, { check })).status).toBe(410);
    links.now = () => Date.now();
    const list = await api<LinkView[]>(me, 'GET', '/vault/links');
    expect(list.body.find((l) => l.id === id)).toMatchObject({ state: 'ended', endedBy: 'time' });
  });
  it('who it is for, and an hour longer: never past a day from now, never once ended', async () => {
    const { id } = await makeLink({ label: 'Rohan', ends: '15m' });
    const before = (await api<LinkView[]>(me, 'GET', '/vault/links')).body.find((l) => l.id === id)!;
    expect(before.label).toBe('Rohan');
    const r = await api<{ endsAt: string }>(me, 'POST', `/vault/links/${id}/longer`);
    expect(r.status).toBe(200);
    expect(Date.parse(r.body.endsAt) - Date.parse(before.endsAt)).toBe(60 * 60_000);
    for (let i = 0; i < 30; i++) await api(me, 'POST', `/vault/links/${id}/longer`);
    const capped = (await api<LinkView[]>(me, 'GET', '/vault/links')).body.find((l) => l.id === id)!;
    expect(Date.parse(capped.endsAt) - Date.now()).toBeLessThanOrEqual(24 * 60 * 60_000 + 5_000);
    await api(me, 'POST', `/vault/links/${id}/end`);
    expect((await api(me, 'POST', `/vault/links/${id}/longer`)).status).toBe(400);
  });
});

describe('owner scope', () => {
  it('nobody else sees, answers or ends my links', async () => {
    const { id, sealed } = await makeLink();
    const { check } = await linkMaster(sealed.linkKey, password, sealed.salt, kdf);
    const o = await api<LinkOpened>(null, 'POST', `/l/${id}/open`, { check });
    const a = await api(null, 'POST', `/l/${id}/ask`, { session: o.body.session, cards: null });
    expect((await api<LinkView[]>(friend, 'GET', '/vault/links')).body).toEqual([]);
    expect(
      (
        await api(friend, 'POST', `/vault/links/asks/${a.body.askId}/answer`, {
          allow: [{ card, field: 'cvv' }],
        })
      ).status,
    ).toBe(404);
    expect((await api(friend, 'POST', `/vault/links/${id}/end`)).status).toBe(404);
    expect((await api(friend, 'POST', `/vault/links/${id}/longer`)).status).toBe(404);
    expect(
      (await api(friend, 'POST', `/vault/links/${id}/parts`, { parts: sealed.parts.slice(0, 1) })).status,
    ).toBe(404);
    const s = await api<LinkAskStatus>(
      null,
      'GET',
      `/l/${id}/asks/${a.body.askId}?session=${o.body.session}`,
    );
    expect(s.body.state).toBe('asking');
  });
});
