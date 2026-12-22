import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:unorm_dart/unorm_dart.dart' as unorm;

import 'vault_crypto.dart' show KdfParams;

/// A secure link to card details (ADR-0025): the Dart copy of packages/vault-crypto/src/link.ts, held to
/// fixtures/link-vectors.json. The link key lives only in the link's #fragment; the password goes through Argon2id;
/// master = SHA-256("orvyn-link-v1" ‖ link key ‖ password key); each detail is sealed on its own (XChaCha20-Poly1305)
/// and bound to the link, the card and the field; check = SHA-256("orvyn-link-check-v1" ‖ master) is all the server
/// compares.
const linkKdf = KdfParams(ops: 3, memKiB: 32 * 1024);
const _v = 'v1';
final _aead = Xchacha20.poly1305Aead();
final _sha = Sha256();

String _b64(List<int> b) => base64Url.encode(b).replaceAll('=', '');
Uint8List _unb64(String s) => Uint8List.fromList(base64Url.decode(base64Url.normalize(s)));
Uint8List _random(int n) {
  final r = Random.secure();
  return Uint8List.fromList([for (var i = 0; i < n; i++) r.nextInt(256)]);
}

String _aad(String linkId, String card, String field) => 'orvyn-link-v1|$linkId|$card|$field';

class WrongLinkPassword implements Exception {
  @override
  String toString() => 'wrong link password';
}

class LinkPart {
  const LinkPart(this.card, this.field, this.value);
  final String card;
  final String field;
  final String value;
}

class SealedLink {
  const SealedLink({
    required this.linkKey,
    required this.salt,
    required this.kdf,
    required this.check,
    required this.parts,
  });

  /// for the fragment only: never sent to the server
  final String linkKey;
  final String salt;
  final KdfParams kdf;
  final String check;
  final List<({String card, String field, String blob})> parts;
}

/// The master key and the check value from the fragment's link key and the password.
Future<({Uint8List master, String check})> linkMaster(
  String linkKey,
  String password,
  String salt,
  KdfParams kdf,
) async {
  final k = await Argon2id(
    memory: kdf.memKiB,
    parallelism: 1,
    iterations: kdf.ops,
    hashLength: 32,
  ).deriveKeyFromPassword(password: unorm.nfkc(password), nonce: _unb64(salt));
  final pw = await k.extractBytes();
  final master = Uint8List.fromList(
    (await _sha.hash([...utf8.encode('orvyn-link-v1'), ..._unb64(linkKey), ...pw])).bytes,
  );
  final check = _b64((await _sha.hash([...utf8.encode('orvyn-link-check-v1'), ...master])).bytes);
  return (master: master, check: check);
}

/// Seal every detail on its own. [fixed] is for test vectors only.
Future<SealedLink> sealLink(
  String linkId,
  List<LinkPart> parts,
  String password, {
  KdfParams kdf = linkKdf,
  ({List<int> linkKey, List<int> salt, List<List<int>> nonces})? fixed,
}) async {
  final linkKey = _b64(fixed?.linkKey ?? _random(32));
  final salt = _b64(fixed?.salt ?? _random(16));
  final m = await linkMaster(linkKey, password, salt, kdf);
  final sealed = <({String card, String field, String blob})>[];
  for (final (i, p) in parts.indexed) {
    final n = fixed?.nonces[i] ?? _random(24);
    final box = await _aead.encrypt(
      utf8.encode(p.value),
      secretKey: SecretKey(m.master),
      nonce: n,
      aad: utf8.encode(_aad(linkId, p.card, p.field)),
    );
    sealed.add((card: p.card, field: p.field, blob: '$_v.${_b64(n)}.${_b64([...box.cipherText, ...box.mac.bytes])}'));
  }
  return SealedLink(linkKey: linkKey, salt: salt, kdf: kdf, check: m.check, parts: sealed);
}

/// Open one released detail.
Future<String> openPart(Uint8List master, String linkId, ({String card, String field, String blob}) part) async {
  final p = part.blob.split('.');
  if (p.length != 3 || p[0] != _v) throw WrongLinkPassword();
  final raw = _unb64(p[2]);
  if (raw.length < 16) throw WrongLinkPassword();
  try {
    final plain = await _aead.decrypt(
      SecretBox(raw.sublist(0, raw.length - 16), nonce: _unb64(p[1]), mac: Mac(raw.sublist(raw.length - 16))),
      secretKey: SecretKey(master),
      aad: utf8.encode(_aad(linkId, part.card, part.field)),
    );
    return utf8.decode(plain);
  } on SecretBoxAuthenticationError {
    throw WrongLinkPassword();
  }
}

const _words = [
  'acorn', 'amber', 'anchor', 'apple', 'arrow', 'aspen', 'atlas', 'autumn', 'bamboo', 'banjo', 'basil', 'beacon', //
  'berry', 'birch', 'biscuit', 'blossom', 'bramble', 'breeze', 'brook', 'cactus', 'camel', 'candle', 'canyon', //
  'carrot', 'cedar', 'cello', 'chalk', 'cherry', 'cider', 'cinder', 'clover', 'cobalt', 'comet', 'coral', 'cotton', //
  'cricket', 'crystal', 'daisy', 'dawn', 'delta', 'denim', 'dingo', 'dolphin', 'dune', 'eagle', 'echo', 'ember', //
  'falcon', 'fennel', 'fern', 'fiddle', 'fig', 'flint', 'forest', 'fossil', 'fox', 'garnet', 'gecko', 'ginger', //
  'glacier', 'grape', 'gravel', 'harbor', 'hazel', 'heron', 'honey', 'indigo', 'iris', 'island', 'ivory', 'jade', //
  'jasmine', 'juniper', 'kayak', 'kettle', 'kiwi', 'lagoon', 'lantern', 'lemon', 'lily', 'linen', 'lotus', 'lunar', //
  'maple', 'marble', 'meadow', 'melon', 'mint', 'mocha', 'moose', 'nectar', 'nutmeg', 'oasis', 'olive', 'onyx', //
  'orbit', 'orchid', 'otter', 'oyster', 'paddle', 'panda', 'papaya', 'pebble', 'pepper', 'pigeon', 'pine', //
  'planet', 'plum', 'pollen', 'poppy', 'prairie', 'quartz', 'quill', 'quince', 'radish', 'raven', 'reef', 'ribbon', //
  'river', 'robin', 'rocket', 'saffron', 'sage', 'salmon', 'sapphire', 'satin', 'sequoia', 'shadow', 'shell', //
  'sierra', 'silver', 'sparrow', 'spruce', 'squash', 'star', 'stone', 'sunset', 'swan', 'tango', 'teal', 'thistle', //
  'thunder', 'tiger', 'timber', 'topaz', 'tulip', 'tundra', 'turtle', 'velvet', 'violet', 'walnut', 'willow', //
  'winter', 'wren', 'yarrow', 'zephyr', 'zinnia',
];

/// Four words made for the person.
String linkWords([int count = 4]) {
  final r = Random.secure();
  return [for (var i = 0; i < count; i++) _words[r.nextInt(_words.length)]].join('-');
}
