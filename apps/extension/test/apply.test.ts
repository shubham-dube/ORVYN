import { createVault, decryptItem, encryptItem, type VaultKeys } from '@orvyn/vault-crypto';
import { ApplyPageRequest } from '@orvyn/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { forServer } from '../src/apply/conductor';
import type { HandPage } from '../src/apply/hand.types';
import { Vault } from '../src/vault';

/** Apply's use of the Vault (ADR-0031) and what a page is allowed to tell the server. */
const PASS = 'correct horse battery staple';
let items: { id: string; blob: string }[];
let keys: VaultKeys;
let vaultKey: Uint8Array;
let vault: Vault;
const add = async (id: string, url: string, username: string, password: string) =>
  void items.push({
    id,
    blob: await encryptItem(vaultKey, id, {
      kind: 'login',
      title: url,
      fields: { url, username, password, totp: '' },
      notes: '',
      updatedAt: '',
    }),
  });

beforeEach(async () => {
  const v = await createVault(PASS, { ops: 1, memKiB: 8 * 1024 });
  keys = v.keys;
  vaultKey = v.vaultKey;
  items = [];
  const session = new Map<string, unknown>();
  vault = new Vault({
    box: async () => ({ keys, items: [...items] }),
    save: async (id, blob) => {
      items = [...items.filter((i) => i.id !== id), { id, blob }];
    },
    session: {
      get: async (k) => session.get(k),
      set: async (k, x) => void session.set(k, x),
      remove: async (k) => void session.delete(k),
    },
    autoLockMin: async () => 5,
    now: () => 1_000_000,
  });
});

describe('signing in for an application', () => {
  it('locked: nothing is given and nothing is saved', async () => {
    expect(await vault.isOpen()).toBe(false);
    await expect(vault.loginFor('https://acme.test/login', 'me@x.test')).rejects.toThrow('locked');
    await expect(vault.keepLogin('https://acme.test/', 'me@x.test', 'p')).rejects.toThrow('locked');
    expect(items).toEqual([]);
  });

  it('gives only the login of this very site, over https', async () => {
    await add('a', 'https://acme.test', 'me@x.test', 'pw-acme');
    await vault.unlock(PASS);
    expect(await vault.isOpen()).toBe(true);
    expect(await vault.loginFor('https://acme.test/login', 'me@x.test')).toEqual({
      username: 'me@x.test',
      password: 'pw-acme',
    });
    for (const bad of ['http://acme.test/', 'https://acme.test.evil.test/', 'https://other.test/'])
      expect(await vault.loginFor(bad, 'me@x.test'), bad).toBeNull();
  });

  it('two people’s logins on one site: mine by name, or none', async () => {
    await add('a', 'https://acme.test', 'me@x.test', 'mine');
    await add('b', 'https://acme.test', 'someone@x.test', 'theirs');
    await vault.unlock(PASS);
    expect((await vault.loginFor('https://acme.test/', 'ME@x.test'))?.password).toBe('mine');
    expect(await vault.loginFor('https://acme.test/', 'third@x.test')).toBeNull();
  });

  it('a new account is saved encrypted, and found again', async () => {
    await vault.unlock(PASS);
    await vault.keepLogin('https://www.acme.test/signup?x=1', 'me@x.test', 'fresh-password');
    expect(JSON.stringify(items)).not.toContain('fresh-password');
    const p = await decryptItem(vaultKey, items[0]!.id, items[0]!.blob);
    expect(p).toMatchObject({ title: 'acme.test', fields: { url: 'https://www.acme.test' } });
    expect((await vault.loginFor('https://www.acme.test/login', 'me@x.test'))?.password).toBe(
      'fresh-password',
    );
    await expect(vault.keepLogin('http://acme.test/', 'me@x.test', 'p')).rejects.toThrow('safe');
  });
});

it('a huge page is cut to what the server takes', () => {
  const long = 'x'.repeat(50_000);
  const page = {
    url: `https://acme.test/${long}`,
    title: long,
    kind: 'form',
    step: long,
    heads: Array(40).fill(long),
    text: long,
    fields: Array.from({ length: 300 }, (_, i) => ({
      id: `e${i}`,
      label: long,
      type: 'select',
      widget: 'native',
      options: Array(900).fill(long),
      required: true,
      invalid: false,
      max: 0,
      value: long,
    })),
    buttons: [{ text: long }],
    errors: Array(40).fill(long),
  } as unknown as HandPage;
  expect(ApplyPageRequest.safeParse({ page: forServer(page) }).success).toBe(true);
});
