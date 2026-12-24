import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/holds.dart';
import 'package:orvyn/money/parse.dart';

/// The same fixtures as packages/money (spec 0035 §6): both readers agree on every IPO block, release and debit.
void main() {
  final cases =
      (jsonDecode(File('../../packages/money/fixtures/holds.json').readAsStringSync()) as Map)['cases'] as List;
  for (final c in cases.cast<Map<String, dynamic>>()) {
    test(c['id'] as String, () {
      final h = readHold(c['text'] as String);
      final want = c['expect'] as Map<String, dynamic>?;
      expect(
        h == null
            ? null
            : {
                'kind': h.kind,
                'amountMinor': h.amountMinor,
                'last4': h.last4,
                'institution': h.institution,
                'label': h.label,
              },
        want,
      );
      if (!c.containsKey('parsed')) return;
      final p = parseMessage(source: 'sms', text: c['text'] as String);
      final parsed = c['parsed'] as Map<String, dynamic>?;
      if (parsed == null) {
        expect(p, isNull);
      } else {
        final j = p!.toJson();
        for (final e in parsed.entries) {
          expect(j[e.key], e.value, reason: e.key);
        }
      }
    });
  }
}
