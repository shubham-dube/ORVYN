import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/vault/link_crypto.dart';
import 'package:orvyn/vault/vault_crypto.dart';

/// packages/vault-crypto/fixtures/link-vectors.json: a link made on the web opens the same here, and a link the phone
/// makes from the same inputs is byte-for-byte the same (ADR-0025).
void main() {
  final v = jsonDecode(
    File('../../packages/vault-crypto/fixtures/link-vectors.json').readAsStringSync(),
  ) as Map<String, dynamic>;
  final s = v['sealed'] as Map<String, dynamic>;
  final kdf = KdfParams(ops: (s['kdf'] as Map)['ops'] as int, memKiB: (s['kdf'] as Map)['memKiB'] as int);
  final parts = [
    for (final p in v['parts'] as List) LinkPart(p['card'] as String, p['field'] as String, p['value'] as String),
  ];

  test('opens what the web sealed, with the same check value', () async {
    final m = await linkMaster(s['linkKey'] as String, v['password'] as String, s['salt'] as String, kdf);
    expect(m.check, s['check']);
    for (final (i, p) in (s['parts'] as List).indexed) {
      final part = (card: p['card'] as String, field: p['field'] as String, blob: p['blob'] as String);
      expect(await openPart(m.master, v['linkId'] as String, part), parts[i].value);
    }
    final wrong = await linkMaster(s['linkKey'] as String, 'amber-otter-quill-tangO', s['salt'] as String, kdf);
    expect(wrong.check, isNot(s['check']));
  });

  test('seals byte-for-byte as the web does', () async {
    final made = await sealLink(
      v['linkId'] as String,
      parts,
      v['password'] as String,
      kdf: kdf,
      fixed: (
        linkKey: fromB64(s['linkKey'] as String),
        salt: fromB64(s['salt'] as String),
        nonces: [for (final n in v['nonces'] as List) fromB64(n as String)],
      ),
    );
    expect(made.check, s['check']);
    expect([for (final p in made.parts) p.blob], [for (final p in s['parts'] as List) p['blob']]);
    expect(linkWords().split('-'), hasLength(4));
  });
}
