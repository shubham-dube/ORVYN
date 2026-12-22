import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/accounts.dart';

/// The same rules as packages/money (spec 0034 §2), held to the same fixtures.
void main() {
  final f = jsonDecode(File('../../packages/money/fixtures/accounts.json').readAsStringSync()) as Map<String, dynamic>;
  AccountRef ref(Map<String, dynamic> m) => AccountRef(
    id: m['id'] as String,
    name: m['name'] as String,
    kind: m['kind'] as String,
    last4: m['last4'] as String?,
    institution: m['institution'] as String?,
    archived: m['archived'] == true,
    identities: [for (final i in (m['identities'] as List? ?? const [])) Identity.fromJson(i as Map<String, dynamic>)],
  );
  final accounts = [for (final a in f['accounts'] as List) ref(a as Map<String, dynamic>)];
  Map<String, dynamic> json(Resolution r) => switch (r.to) {
    'account' => {'to': 'account', 'id': r.id, 'learn': r.learn?.toJson()},
    'ask' => {'to': 'ask', 'ids': r.ids},
    _ => {'to': 'none'},
  };

  group('one bank, one name', () {
    for (final c in f['institutions'] as List) {
      test('${c[0]}', () => expect(institutionOf(c[0] as String), c[1]));
    }
  });

  group('which account a payment belongs to', () {
    for (final c in (f['resolve'] as List).cast<Map<String, dynamic>>()) {
      test(c['id'] as String, () {
        expect(json(resolveAccount(AccountHint.fromJson(c['hint'])!, accounts)), c['expect']);
      });
    }
    test('keys and names', () {
      for (final c in f['keys'] as List) {
        expect(hintKey(AccountHint.fromJson(c[0])), c[1]);
      }
      for (final c in f['names'] as List) {
        expect(nameFromHint(AccountHint.fromJson(c[0])!), c[1]);
      }
    });
    test('choices', () {
      expect(choicesFor(const AccountHint(institution: 'SBI', last4: '7000', kind: 'bank'), accounts), [
        'sbi-sal',
        'sbi-home',
      ]);
      expect(choicesFor(const AccountHint(institution: 'Federal', last4: '1', kind: 'bank'), accounts), hasLength(8));
    });
  });

  test('joining what capture split', () {
    final j = f['joins'] as Map<String, dynamic>;
    final list = [for (final a in j['accounts'] as List) ref(a as Map<String, dynamic>)];
    final got = suggestJoins(list);
    expect([
      for (final s in got) {'bank': s.bank, 'keep': s.keep, 'others': s.others, 'maybe': s.maybe},
    ], j['expect']);
    expect(suggestJoins(accounts), isEmpty);
  });
}
