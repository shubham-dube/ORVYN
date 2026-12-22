import sodium from 'libsodium-wrappers-sumo';
import type { KdfParams } from './index';

/**
 * A secure link to card details (ADR-0025, spec 0034 §4). Made on the owner's device:
 *
 * - a random 32-byte **link key** that lives only in the link's `#fragment` (browsers never send it to a server);
 * - the **password** (four words made for the person, or their own) through Argon2id with a random salt;
 * - **master** = SHA-256("orvyn-link-v1" ‖ link key ‖ password key): needs both;
 * - each detail sealed on its own with XChaCha20-Poly1305 under the master, bound to the link, the card and the field,
 *   so the owner can allow one field of one card;
 * - **check** = SHA-256("orvyn-link-check-v1" ‖ master): what the server compares. Without the fragment it can't test
 *   passwords offline.
 *
 * The server keeps only the sealed parts, the salt, the check value and times. The Dart copy
 * (apps/mobile/lib/vault/link_crypto.dart) reads the same fixtures/link-vectors.json.
 */

const V = 'v1';
const enc = new TextEncoder();
const dec = new TextDecoder();
let ready: Promise<typeof sodium> | null = null;
const lib = () => (ready ??= sodium.ready.then(() => sodium));
const b64 = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.URLSAFE_NO_PADDING);
const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.URLSAFE_NO_PADDING);
const concat = (...xs: Uint8Array[]) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of xs) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};

/** Argon2id for links: the same strength as the Vault's passphrase. */
export const LINK_KDF: KdfParams = { ops: 3, memKiB: 32 * 1024 };

export class WrongLinkPassword extends Error {
  constructor() {
    super('wrong link password');
  }
}

export interface LinkPart {
  /** which card (the owner's account id) */
  card: string;
  /** label (title and last digits, shown after the password), name, number, expiry, cvv, front, back */
  field: string;
  /** the text, or a photo as base64 */
  value: string;
}

export interface SealedPart {
  card: string;
  field: string;
  blob: string;
}

export interface SealedLink {
  /** for the fragment only: never sent to the server */
  linkKey: string;
  salt: string;
  kdf: KdfParams;
  check: string;
  parts: SealedPart[];
}

const aad = (linkId: string, card: string, field: string) => `orvyn-link-v1|${linkId}|${card}|${field}`;

/** The master key and the check value from the fragment's link key and the password. */
export async function linkMaster(
  linkKey: string,
  password: string,
  salt: string,
  kdf: KdfParams,
): Promise<{ master: Uint8Array; check: string }> {
  const s = await lib();
  const pw = s.crypto_pwhash(
    32,
    password.normalize('NFKC'),
    unb64(salt),
    kdf.ops,
    kdf.memKiB * 1024,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
  const master = s.crypto_hash_sha256(concat(enc.encode('orvyn-link-v1'), unb64(linkKey), pw));
  const check = b64(s.crypto_hash_sha256(concat(enc.encode('orvyn-link-check-v1'), master)));
  return { master, check };
}

/** Seal every detail on its own. `fixed` is for test vectors only. */
export async function sealLink(
  linkId: string,
  parts: LinkPart[],
  password: string,
  opts: { kdf?: KdfParams; fixed?: { linkKey: Uint8Array; salt: Uint8Array; nonces: Uint8Array[] } } = {},
): Promise<SealedLink> {
  const s = await lib();
  const kdf = opts.kdf ?? LINK_KDF;
  const linkKey = b64(opts.fixed?.linkKey ?? s.randombytes_buf(32));
  const salt = b64(opts.fixed?.salt ?? s.randombytes_buf(16));
  const { master, check } = await linkMaster(linkKey, password, salt, kdf);
  const sealed = parts.map((p, i) => {
    const n = opts.fixed?.nonces[i] ?? s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
      enc.encode(p.value),
      aad(linkId, p.card, p.field),
      null,
      n,
      master,
    );
    return { card: p.card, field: p.field, blob: `${V}.${b64(n)}.${b64(ct)}` };
  });
  return { linkKey, salt, kdf, check, parts: sealed };
}

/** Open one released detail. Throws when it was made for another link, card or field, or was changed. */
export async function openPart(master: Uint8Array, linkId: string, part: SealedPart): Promise<string> {
  const s = await lib();
  const [v, n, c, extra] = part.blob.split('.');
  if (v !== V || !n || !c || extra !== undefined) throw new WrongLinkPassword();
  try {
    return dec.decode(
      s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        unb64(c),
        aad(linkId, part.card, part.field),
        unb64(n),
        master,
      ),
    );
  } catch {
    throw new WrongLinkPassword();
  }
}

/** Short, common words, easy to say on a call. */
const WORDS = (
  'acorn amber anchor apple arrow aspen atlas autumn bamboo banjo basil beacon berry birch biscuit blossom bramble ' +
  'breeze brook cactus camel candle canyon carrot cedar cello chalk cherry cider cinder clover cobalt comet coral ' +
  'cotton cricket crystal daisy dawn delta denim dingo dolphin dune eagle echo ember falcon fennel fern fiddle ' +
  'fig flint forest fossil fox garnet gecko ginger glacier grape gravel harbor hazel heron honey indigo iris ' +
  'island ivory jade jasmine juniper kayak kettle kiwi lagoon lantern lemon lily linen lotus lunar maple marble ' +
  'meadow melon mint mocha moose nectar nutmeg oasis olive onyx orbit orchid otter oyster paddle panda papaya ' +
  'pebble pepper pigeon pine planet plum pollen poppy prairie quartz quill quince radish raven reef ribbon river ' +
  'robin rocket saffron sage salmon sapphire satin sequoia shadow shell sierra silver sparrow spruce squash star ' +
  'stone sunset swan tango teal thistle thunder tiger timber topaz tulip tundra turtle velvet violet walnut ' +
  'willow winter wren yarrow zephyr zinnia'
).split(' ');

/** Four words made for the person, from a random source. */
export function linkWords(count = 4): string {
  const out: string[] = [];
  const buf = new Uint32Array(count);
  crypto.getRandomValues(buf);
  for (const x of buf) out.push(WORDS[x % WORDS.length]!);
  return out.join('-');
}
