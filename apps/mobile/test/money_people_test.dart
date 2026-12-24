import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'calendar_screen_test.dart' show seed, sem, tapIt;
import 'money_screen_test.dart' show openMoney, openView;
import 'support/fake_server.dart';
import 'support/harness.dart';

// spec 0035 §3: money with people counts in My money, and one tap records Sent or Received.
void main() {
  testWidgets('with people: what Ravi holds counts in In hand; Received brings it back', (tester) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await openMoney(
      tester,
      h,
      seedRows: (b) {
        seed(b, 'money.account', 'b1', {'name': 'Quill Savings', 'kind': 'bank'});
        seed(b, 'money.point', 'pt1', {
          'accountId': 'b1',
          'poolId': null,
          'at': '2026-11-16T03:00:00.000Z',
          'kind': 'balance',
          'amountMinor': 5000000,
          'source': 'person',
        });
        seed(b, 'money.person', 'p1', {'name': 'Ravi Kumar', 'sure': true, 'quickMinor': 1000000});
        seed(b, 'money.person_entry', 'e1', {
          'personId': 'p1',
          'amountMinor': 1500000,
          'on': '2026-11-10T06:00:00.000Z',
          'kind': 'sent',
        });
      },
    );
    await openView(tester, 'Now');
    expect(sem('In hand: ₹65,000'), findsOneWidget);
    expect(find.text('With people'), findsWidgets);
    await tapIt(tester, find.text('Ravi Kumar'));
    expect(find.text('Holds of mine'), findsOneWidget);
    await tapIt(tester, find.text('Received'));
    final entries = b.rows.entries.where((e) => e.key.startsWith('money.person_entry/')).map((e) => e.value).toList();
    expect(entries.map((e) => e['amountMinor']), containsAll([1500000, -1000000]));
    expect(entries.firstWhere((e) => e['amountMinor'] == -1000000)['kind'], 'received');
    await finish(tester);
  });
}
