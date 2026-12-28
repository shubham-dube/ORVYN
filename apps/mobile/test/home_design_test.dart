import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/home/data.dart';
import 'package:orvyn/features/home/words.dart';
import 'package:orvyn/vault/smart.dart';
import 'package:orvyn/vault/vault.dart';

import 'money_screens_test.dart' show screenFonts;
import 'support/fake_server.dart';
import 'support/harness.dart';

/// The dashboard on the phone (spec 0038) with the design's own invented people and figures, morning and evening, full
/// and nearly empty, light and dark. With `--dart-define=SCREENS=1 --update-goldens` it also saves the pictures under
/// screens/, to lay beside the canvas. Never commit those.
const _out = String.fromEnvironment('SCREENS');

const _all = ['today', 'money', 'ipo', 'brief', 'chat', 'library', 'vault', 'activity', 'drop'];
const _states = [
  ('morning', 1980.0, _all, 'Needs you'),
  ('evening', 1130.0, _all, 'Close the day'),
  ('onlyToday', 1100.0, ['today'], 'Your day'),
  ('few', 1500.0, ['today', 'money'], 'Needs you'),
  ('empty', 1300.0, ['today', 'money'], 'All clear'),
];

void main() {
  final f = jsonDecode(File('../web/e2e/home-design.json').readAsStringSync()) as Map<String, dynamic>;

  AppHarness at(String state, List<String> ent) {
    final v = f[state] as Map<String, dynamic>;
    final h = AppHarness()..signedInAs(userJson(ent: ent, name: 'Aarav Sharma'));
    h.now = DateTime.parse(v['generatedAt'] as String);
    h.server.on('GET /home', (_) => v);
    h.extraOverrides.add(upiAppProvider.overrideWith((_) async => true));
    return h;
  }

  for (final dark in [false, true]) {
    for (final (state, height, ent, has) in _states) {
      testWidgets('Home draws as designed: $state, ${dark ? 'dark' : 'light'}', (tester) async {
        await tester.runAsync(screenFonts);
        tester.platformDispatcher.platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light;
        addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
        final h = at(state, ent);
        await h.pump(tester);
        for (final width in [390.0, 340.0]) {
          tester.view.physicalSize = Size(width * 3, height * 3);
          await settle(tester, 20);
          expect(tester.takeException(), isNull, reason: '$state at $width');
          expect(find.text(has), findsWidgets);
          if (_out.isNotEmpty && width == 390) {
            await expectLater(
              find.byType(MaterialApp).first,
              matchesGoldenFile('screens/home-$state-${dark ? 'dark' : 'light'}.png'),
            );
          }
        }
        await finish(tester);
      });
    }
  }

  testWidgets('Needs you: swipe right does it, swipe left snoozes it, and Undo brings it back', (tester) async {
    final h = at('morning', _all);
    final needs = (((f['morning'] as Map)['dash'] as Map)['needs'] as List).cast<Map<String, dynamic>>();
    final mail = needs.firstWhere((n) => n['group'] == 'mail');
    final paid = needs.firstWhere((n) => (n['act'] as Map?)?['kind'] == 'mark_paid');
    final said = <String>[];
    String p(Map<String, dynamic> n, String what) => '/home/items/${Uri.encodeComponent(n['id'] as String)}/$what';
    h.server.on('POST ${p(mail, 'snooze')}', (_) {
      said.add('snooze');
      return {'ok': true};
    });
    h.server.on('POST ${p(mail, 'restore')}', (_) {
      said.add('restore');
      return {'ok': true};
    });
    h.server.on('POST ${p(paid, 'act')}', (r) {
      said.add('act ${(r.body as Map)['kind']}');
      return {'ok': true};
    });
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 6600);
    await settle(tester, 20);

    await tester.drag(find.byKey(ValueKey('need-${mail['id']}')), const Offset(-360, 0));
    await settle(tester, 20);
    expect(said, ['snooze']);
    await tester.tap(find.text('Undo'));
    await settle(tester, 20);
    expect(said, ['snooze', 'restore']);

    await tester.drag(find.byKey(ValueKey('need-${paid['id']}')), const Offset(360, 0));
    await settle(tester, 20);
    expect(said.last, 'act mark_paid');

    // "Open UPI app" opens the phone's UPI app and nothing else
    await tester.tap(find.bySemanticsLabel('Open UPI app'));
    await settle(tester);
    expect(h.opened.single.toString(), 'upi://pay');

    // the filter leaves the money rows only
    await tester.tap(find.bySemanticsLabel(RegExp(r'^Money \d+$')));
    await settle(tester);
    expect(find.byKey(ValueKey('need-${mail['id']}')), findsNothing);
    expect(find.byKey(ValueKey('need-${paid['id']}')), findsOneWidget);
    await finish(tester);
  });

  testWidgets('without a UPI app there is no button for one', (tester) async {
    final h = at('morning', _all);
    h.extraOverrides
      ..clear()
      ..add(upiAppProvider.overrideWith((_) async => false));
    await h.pump(tester);
    await settle(tester, 20);
    expect(find.bySemanticsLabel('Open UPI app'), findsNothing);
    expect(find.bySemanticsLabel('Approved'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('closing the day sends the picks, and what is left can go to tomorrow', (tester) async {
    final h = at('evening', _all);
    final e = ((f['evening'] as Map)['dash'] as Map)['evening'] as Map;
    final left = (e['left'] as List).first as Map;
    final on = [
      for (final p in e['picks'] as List)
        if ((p as Map)['on'] == true) p['key'],
    ];
    final sent = <dynamic>[];
    h.server.on('POST /home/left/${left['id']}', (r) {
      sent.add(r.body);
      return {'ok': true};
    });
    h.server.on('POST /home/close', (r) {
      sent.add(r.body);
      return {'ok': true};
    });
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 4200);
    await settle(tester, 20);
    await tester.tap(find.bySemanticsLabel('Tomorrow: ${left['title']}'));
    await settle(tester);
    expect(find.bySemanticsLabel('Tomorrow: ${left['title']}'), findsNothing);
    await tester.tap(find.bySemanticsLabel('Close the day').last);
    await settle(tester);
    expect(sent, [
      {'to': 'tomorrow'},
      {'picks': on},
    ]);
    await finish(tester);
  });

  testWidgets('/brief opens Home; no connection says so', (tester) async {
    final h = at('empty', _all);
    h.server.on(
      'GET /home',
      (_) => const Reply(503, {
        'error': {'code': 'down', 'message': 'x'},
      }),
    );
    await h.pump(tester);
    await settle(tester, 20);
    expect(find.text('ORVYN can’t be reached'), findsOneWidget);
    GoRouter.of(tester.element(find.byType(Scaffold).first)).go('/brief');
    await settle(tester);
    expect(find.text('ORVYN can’t be reached'), findsOneWidget);
    await finish(tester);
  });

  test('the words', () {
    expect([leftWords(20), leftWords(380), leftWords(360), leftWords(3000)], ['20 m', '6h 20m', '6h', '2d 2h']);
    expect([spanWords(320), spanWords(60), spanWords(5)], ['5 h 20 m', '1 h', '5 m']);
    expect(
      [shortInr(64000), shortInr(410000), shortInr(12000000), shortInr(-90000)],
      ['₹640', '₹4.1k', '₹1.2L', '−₹900'],
    );
    expect(inr(123456700), '₹12,34,567');
    expect([pctWords(27), pctWords(-1.5)], ['+27%', '−1.5%']);
    expect(phonePath('/money/cards'), '/money');
    expect(phonePath('/ipo/nexa'), '/ipo/nexa');
  });

  test('vault health: a password used twice counts half, notes do not count', () {
    OpenItem login(String id, String p) => OpenItem(id, {
      'kind': 'login',
      'fields': {'password': p},
    });
    expect(vaultHealth([]), isNull);
    final strong = vaultHealth([login('a', 'vK9#mQ2!xR7@pL4&'), login('b', 'wT5%nB8^zC3*hF6(')])!;
    expect((strong.score, strong.reused, strong.weak), (100, 0, 0));
    final same = vaultHealth([login('a', 'vK9#mQ2!xR7@pL4&'), login('b', 'vK9#mQ2!xR7@pL4&')])!;
    expect((same.score, same.reused), (50, 2));
  });
}
