import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linkMaster, linkWords, openPart, sealLink, WrongLinkPassword } from '../src/link';

const V = JSON.parse(readFileSync(new URL('../fixtures/link-vectors.json', import.meta.url), 'utf8'));

describe('secure links to card details (ADR-0025)', () => {
  it('the vectors open with the fragment and the password, and give the same check value', async () => {
    const { master, check } = await linkMaster(V.sealed.linkKey, V.password, V.sealed.salt, V.sealed.kdf);
    expect(check).toBe(V.sealed.check);
    for (const [i, p] of V.sealed.parts.entries())
      expect(await openPart(master, V.linkId, p)).toBe(V.parts[i].value);
  });

  it('a wrong password gives another check value and opens nothing', async () => {
    const { master, check } = await linkMaster(
      V.sealed.linkKey,
      'amber-otter-quill-tangO',
      V.sealed.salt,
      V.sealed.kdf,
    );
    expect(check).not.toBe(V.sealed.check);
    await expect(openPart(master, V.linkId, V.sealed.parts[0])).rejects.toBeInstanceOf(WrongLinkPassword);
  });

  it('a part moved to another card, field or link does not open', async () => {
    const { master } = await linkMaster(V.sealed.linkKey, V.password, V.sealed.salt, V.sealed.kdf);
    const p = V.sealed.parts[1];
    await expect(openPart(master, V.linkId, { ...p, field: 'cvv' })).rejects.toBeInstanceOf(
      WrongLinkPassword,
    );
    await expect(openPart(master, V.linkId, { ...p, card: 'c2' })).rejects.toBeInstanceOf(WrongLinkPassword);
    await expect(openPart(master, 'another-link', p)).rejects.toBeInstanceOf(WrongLinkPassword);
  });

  it('every link has its own key and salt; four words are made for the person', async () => {
    const a = await sealLink('l1', [{ card: 'c', field: 'number', value: '1' }], 'x', {
      kdf: { ops: 2, memKiB: 1024 },
    });
    const b = await sealLink('l1', [{ card: 'c', field: 'number', value: '1' }], 'x', {
      kdf: { ops: 2, memKiB: 1024 },
    });
    expect(a.linkKey).not.toBe(b.linkKey);
    expect(a.salt).not.toBe(b.salt);
    expect(a.check).not.toBe(b.check);
    expect(linkWords().split('-')).toHaveLength(4);
  });
});
