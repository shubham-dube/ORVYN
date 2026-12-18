import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/parse.dart';

/// The same fixtures as packages/money (spec 0003 AC1): both readers must agree on every message.
void main() {
  final cases =
      (jsonDecode(File('../../packages/money/fixtures/messages.json').readAsStringSync()) as Map)['cases'] as List;
  for (final c in cases.cast<Map<String, dynamic>>()) {
    test(c['id'] as String, () {
      final got = parseMessage(
        source: c['source'] as String,
        app: c['app'] as String?,
        title: c['title'] as String?,
        text: c['text'] as String,
      );
      expect(got?.toJson(), c['expect']);
    });
  }
}
