import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'calendar_screen_test.dart' show seed, sem, tapIt;
import 'money_screen_test.dart' show openMoney;
import 'support/harness.dart';

// spec 0034 §8: every day, kept. Harness clock: Mon 16 Nov 2026, 09:30. Invented names and amounts.
Map<String, dynamic> _f(String day, int inHand, {int spent = 0, int notExplained = 0, String source = 'sms'}) => {
  'day': day,
  'inHandMinor': inHand,
  'myMoneyMinor': inHand,
  'onCardsMinor': 0,
  'stableDebtMinor': 0,
  'expectedMinor': 0,
  'loansMinor': 0,
  'accounts': [
    {
      'id': 'b1',
      'name': 'Quill Savings',
      'side': 'mine',
      'nowMinor': inHand,
      'source': source,
      'at': '${day}T05:00:00.000Z',
    },
  ],
  'pools': [],
  'stable': [],
  'cameInMinor': 0,
  'spentMinor': spent,
  'lentMinor': 0,
  'costMinor': 0,
  'notExplainedMinor': notExplained,
};

void main() {
  testWidgets('History: each kept day, why it changed, what was unusual, and the corrected one says so', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    await openMoney(
      tester,
      h,
      seedRows: (b) {
        seed(b, 'money.account', 'b1', {'name': 'Quill Savings', 'kind': 'bank'});
        seed(b, 'money.day', 'd14', {
          'day': '2026-11-14',
          'known': _f('2026-11-14', 2500000, source: 'sheet'),
          'corrected': _f('2026-11-14', 2500000, source: 'sheet'),
          'correctedAt': null,
          'via': 'sheet',
        });
        seed(b, 'money.day', 'd15', {
          'day': '2026-11-15',
          'known': _f('2026-11-15', 2100000, spent: 10000),
          'corrected': _f('2026-11-15', 2000000, spent: 10000, notExplained: -490000),
          'correctedAt': '2026-11-16T03:00:00.000Z',
          'via': 'night',
        });
        for (final (id, at) in [('t1', '2026-11-15T06:00:00.000Z'), ('t2', '2026-11-15T06:04:00.000Z')]) {
          seed(b, 'money.transaction', id, {
            'accountId': 'b1',
            'direction': 'debit',
            'amountMinor': 5000,
            'currency': 'INR',
            'merchant': 'Metro card',
            'occurredAt': at,
          });
        }
      },
    );
    await tapIt(tester, find.byKey(const Key('hand-setup')));
    await tapIt(tester, find.byKey(const Key('money-history')));
    expect(find.text('History'), findsWidgets);
    expect(find.text('from your spreadsheet'), findsOneWidget);
    expect(find.text('corrected on Mon, 16 Nov'), findsOneWidget);
    expect(find.text('−₹5,000'), findsOneWidget); // the change from the day before

    await tapIt(tester, find.byKey(const Key('day-2026-11-15')));
    expect(sem('In hand: ₹20,000'), findsOneWidget);
    expect(find.text('Corrected on Mon, 16 Nov, after a later import or edit.'), findsOneWidget);
    expect(find.text('SINCE THE DAY BEFORE: −₹5,000'), findsOneWidget);
    expect(find.text('Spent'), findsOneWidget);
    expect(find.text('Not explained'), findsOneWidget);
    expect(find.text('₹4,900 less than the payments explain'), findsOneWidget);
    expect(find.text('₹50 at Metro card twice within 10 minutes'), findsOneWidget);
    expect(find.text('Quill Savings'), findsWidgets);

    await tapIt(tester, find.text('As known that night'));
    expect(sem('In hand: ₹21,000'), findsOneWidget);
    await finish(tester);
  });
}
