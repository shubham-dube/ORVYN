import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/design/controls.dart';

import 'calendar_screen_test.dart' show tapIt;
import 'support/harness.dart';

void main() {
  testWidgets('Settings › Morning and evening: the note, the nudges and the evening time (spec 0038 §4)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today', 'brief', 'money']));
    final saved = <String, Map<String, dynamic>>{};
    h.server.on(
      'GET /brief/settings',
      (_) => {
        'enabled': false,
        'at': '07:30',
        'ai': true,
        'place': {'name': 'Bengaluru, Karnataka, India', 'lat': 12.97, 'lon': 77.59},
        'sections': ['weather', 'focus', 'agenda'],
        'nudges': {
          'enabled': true,
          'kinds': ['slipped', 'budget', 'payments', 'drop'],
          'max': 2,
        },
      },
    );
    h.server.on('GET /home/settings', (_) => {'cards': <dynamic>[], 'place': null, 'eveningAt': '19:30'});
    for (final path in ['/brief/settings', '/home/settings']) {
      h.server.on('PUT $path', (r) {
        saved[path] = (r.body as Map).cast();
        return r.body;
      });
    }
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 4000);
    await settle(tester, 20);
    await tester.tap(find.bySemanticsLabel('Settings'));
    await settle(tester);
    await tapIt(tester, find.text('Morning and evening'));
    await settle(tester, 20);
    expect(find.text('19:30'), findsOneWidget);
    expect(find.text('Bengaluru, Karnataka, India'), findsOneWidget);
    await tapIt(
      tester,
      find.descendant(of: find.widgetWithText(OrvSwitchRow, 'Good morning'), matching: find.byType(Switch)),
    );
    await tapIt(tester, find.text('Payments waiting'));
    await tapIt(tester, find.text('Save'));
    expect(saved['/brief/settings'], containsPair('enabled', true));
    expect(saved['/brief/settings']!['place'], containsPair('name', 'Bengaluru, Karnataka, India'));
    expect(saved['/brief/settings']!['nudges'], {
      'enabled': true,
      'kinds': ['slipped', 'budget', 'drop'],
      'max': 2,
    });
    expect(saved['/home/settings'], {'cards': <dynamic>[], 'place': null, 'eveningAt': '19:30'});
    expect(find.text('Saved'), findsOneWidget);
    await finish(tester);
  });
}
