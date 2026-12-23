import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'money_screen_test.dart' show openMoney, openView;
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
  testWidgets('History: each kept day as corrected, what changed, and the day opens with its payments', (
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
    await openView(tester, 'History');
    expect(find.text('Every day'), findsOneWidget);
    // the kept 15 Nov is the corrected one: ₹20,000, ₹4,900 not explained, ₹5,000 less than the day before
    final row = find.byKey(const Key('day-2026-11-15'));
    expect(find.descendant(of: row, matching: find.text('Sun 15 Nov')), findsOneWidget);
    expect(find.descendant(of: row, matching: find.text('₹4,900 not explained')), findsOneWidget);
    expect(find.descendant(of: row, matching: find.text('₹20,000')), findsOneWidget);
    expect(find.descendant(of: row, matching: find.text('−₹5,000')), findsOneWidget);
    expect(find.byKey(const Key('day-2026-11-14')), findsOneWidget);

    await tapIt(tester, row);
    expect(find.text('₹20,000'), findsWidgets);
    expect(
      find.textContaining('₹5,000 less than the day before'),
      findsOneWidget,
    );
    expect(find.textContaining('₹4,900 is not explained yet.'), findsOneWidget);
    expect(find.text('That day'), findsOneWidget);
    expect(find.text('Metro card'), findsNWidgets(2));
    expect(find.text('Quill Savings'), findsWidgets);
    await finish(tester);
  });
}
