// Regenerates fixtures/link-vectors.json:  pnpm exec tsx test/gen-link-vectors.ts   (only when the format changes)
import { writeFileSync } from 'node:fs';
import { sealLink } from '../src/link';

const bytes = (n: number, start: number) => Uint8Array.from({ length: n }, (_, i) => (start + i * 11) & 255);
const kdf = { ops: 2, memKiB: 1024 };
const linkId = '0193b2f0-7c3a-7a11-9d6e-0a1b2c3d4e60';
const parts = [
  { card: 'c1', field: 'label', value: 'Yarra card ··1111' },
  { card: 'c1', field: 'number', value: '4111 1111 1111 1111' },
  { card: 'c1', field: 'expiry', value: '08/29 ✓' },
];
const sealed = await sealLink(linkId, parts, 'amber-otter-quill-tango', {
  kdf,
  fixed: { linkKey: bytes(32, 5), salt: bytes(16, 60), nonces: parts.map((_, i) => bytes(24, 90 + i)) },
});
const out = {
  $comment:
    'Shared by TypeScript (test/link.test.ts) and Dart (apps/mobile/test/link_crypto_test.dart). Argon2id is light here.',
  linkId,
  password: 'amber-otter-quill-tango',
  parts,
  nonces: parts.map((_, i) => Buffer.from(bytes(24, 90 + i)).toString('base64url')),
  sealed,
};
writeFileSync(new URL('../fixtures/link-vectors.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
// eslint-disable-next-line no-console
console.log('written');
