// Local only (git-excluded): renders screens to PNG so the design can be looked at.
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../calendar_screen_test.dart' show seed;
import '../support/fake_server.dart';
import '../support/harness.dart';

Future<void> _font(String family, String path) async {
  final l = FontLoader(family)..addFont(Future.value(ByteData.sublistView(File(path).readAsBytesSync())));
  await l.load();
}

void _data(FakeSyncBackend b) {
  for (final (id, name, slug, colour) in const [
    ('c-food', 'Food & dining', 'food', 'amber'),
    ('c-transport', 'Transport', 'transport', 'sky'),
    ('c-shop', 'Shopping', 'shopping', 'violet'),
  ]) {
    seed(b, 'money.category', id, {'name': name, 'slug': slug, 'kind': 'expense', 'colour': colour});
  }
  var i = 0;
  for (final (amt, merchant, cat, d) in const [
    (45000, 'Zomato', 'c-food', 15),
    (31000, 'Blue Tokai', 'c-food', 14),
    (18000, 'Uber', 'c-transport', 14),
    (249900, 'Amazon', 'c-shop', 12),
    (62000, 'BigBasket', 'c-food', 10),
  ]) {
    seed(b, 'money.transaction', 't${i++}', {
      'amountMinor': amt,
      'direction': 'debit',
      'occurredAt': DateTime(2026, 11, d, 13).toUtc().toIso8601String(),
      'merchant': merchant,
      'categoryId': cat,
      'source': 'manual',
      'reviewed': i > 2,
    });
  }
  seed(b, 'money.transaction', 'sal', {
    'amountMinor': 8500000,
    'direction': 'credit',
    'occurredAt': DateTime(2026, 11, 1, 10).toUtc().toIso8601String(),
    'merchant': 'Salary',
    'source': 'manual',
    'reviewed': true,
  });
  seed(b, 'today.project', 'p-work', {'name': 'Work', 'colour': 'sky'});
  seed(b, 'today.task', 'a', {'title': 'Ship release notes', 'dueDate': '2026-11-16', 'projectId': 'p-work', 'priority': 3});
  seed(b, 'today.task', 'b', {'title': 'Buy milk', 'dueDate': '2026-11-16'});
  seed(b, 'today.task', 'c', {'title': 'Call the plumber', 'dueDate': '2026-11-16', 'completedAt': DateTime(2026, 11, 16, 8).toUtc().toIso8601String()});
  seed(b, 'today.task', 'd', {'title': 'Renew passport', 'dueDate': '2026-11-18'});
}

const _ent = ['today', 'money', 'drop', 'library', 'vault', 'ipo', 'split', 'brief', 'assistant', 'chat'];
final _which = (Platform.environment['SHOTS'] ?? 'home,today,money').split(',');

void main() {
  setUpAll(() async {
    await _font('packages/lucide_icons_flutter/Lucide', '${Platform.environment['HOME']}/.pub-cache/hosted/pub.dev/lucide_icons_flutter-4.0.3/assets/lucide.ttf');
    await _font('MaterialIcons', '/opt/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
  });
  for (final dark in [false, true]) {
    for (final place in _which) {
      testWidgets('$place ${dark ? 'dark' : 'light'}', (tester) async {
        final h = AppHarness()..signedInAs(userJson(ent: _ent));
        h.store.values['orvyn.theme'] = dark ? 'night' : 'day';
        final b = FakeSyncBackend()..attach(h.server);
        h.server.on('POST /money/setup', (_) => {'created': 0});
        _data(b);
        await h.pump(tester);
        await settle(tester, 20);
        if (place == 'spaces') {
          await tester.tap(find.bySemanticsLabel('Spaces'));
        } else if (place == 'ask') {
          await tester.tap(find.bySemanticsLabel('Ask or do anything'));
        } else if (place != 'home') {
          final label = place[0].toUpperCase() + place.substring(1);
          if (find.bySemanticsLabel(label).evaluate().isNotEmpty && ['today', 'money'].contains(place)) {
            await tester.tap(find.bySemanticsLabel(label).first);
          } else {
            await tester.tap(find.bySemanticsLabel('Spaces'));
            await settle(tester);
            await tester.tap(find.bySemanticsLabel('Open ${place == 'ipo' ? 'IPO' : label}'));
          }
        }
        await settle(tester, 25);
        await expectLater(find.byType(MaterialApp).first, matchesGoldenFile('out/$place-${dark ? 'dark' : 'light'}.png'));
      });
    }
  }
}
