import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/money_screen.dart' show quickTitle;

import 'calendar_screen_test.dart' show seed, sem, tapIt;
import 'money_screen_test.dart' show openFullForm, openMoney, openView;
import 'support/fake_server.dart';
import 'support/harness.dart';

// spec 0014: what's in your hand, who owes whom, money that only moves. Harness clock: Mon 16 Nov 2026, 09:30.
Future<FakeSyncBackend> _open(WidgetTester tester, AppHarness h, {void Function(FakeSyncBackend)? seedRows}) async {
  tester.view.physicalSize = const Size(1080, 4800);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  return openMoney(tester, h, seedRows: seedRows);
}

Iterable<Map<String, dynamic>> _rows(FakeSyncBackend b, String entity) =>
    b.rows.entries.where((e) => e.key.startsWith('$entity/')).map((e) => e.value);

void main() {
  test('a typed entry is titled by what it was for, never by the merchant again', () {
    expect(quickTitle('lunch', 'Swiggy'), 'Lunch');
    expect(quickTitle('uber', 'Uber'), '');
    expect(quickTitle('  ', 'Uber'), '');
  });

  testWidgets('in your hand: a bank balance minus a card due is what is really yours', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await _open(tester, h);
    await tapIt(tester, find.byKey(const Key('hand-setup')));
    await tapIt(tester, find.byTooltip('Add an account'));
    await tester.enterText(find.byKey(const Key('account-name')), 'HDFC savings');
    await tester.enterText(find.byKey(const Key('money-amount')), '200000');
    await tapIt(tester, find.byKey(const Key('account-save')));
    await tapIt(tester, find.byTooltip('Add an account'));
    await tapIt(tester, find.text('Credit card'));
    await tester.enterText(find.byKey(const Key('account-name')), 'ICICI card');
    await tester.enterText(find.byKey(const Key('money-amount')), '150000');
    await tapIt(tester, find.byKey(const Key('account-save')));

    final card = b.rows.entries.firstWhere(
      (e) => e.key.startsWith('money.account/') && e.value['name'] == 'ICICI card',
    );
    expect(card.value['kind'], 'card');
    // what's on it is a figure the person checked (spec 0034 §3), not a balance on the account
    final point = _rows(b, 'money.point').firstWhere((p) => p['accountId'] == card.key.split('/')[1]);
    expect(point, containsPair('amountMinor', 15000000));
    expect(point, containsPair('source', 'person'));
    expect(point, containsPair('kind', 'balance'));
    await tester.tapAt(const Offset(10, 10)); // close the sheet
    await settle(tester);
    expect(sem('In hand: ₹50,000'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('check balances: a shared limit and stable debt; In hand moves while typing (spec 0034 §1, §3)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await _open(
      tester,
      h,
      seedRows: (b) {
        seed(b, 'money.account', 'b1', {'name': 'Quill Savings', 'kind': 'bank'});
        seed(b, 'money.pool', 'p1', {'name': 'Zephyr cards', 'limitMinor': 30000000});
        seed(b, 'money.account', 'k1', {'name': 'Zephyr Gold', 'kind': 'card', 'poolId': 'p1'});
      },
    );
    await tapIt(tester, find.byKey(const Key('hand-setup')));
    await tapIt(tester, find.byKey(const Key('check-balances')));
    await tester.enterText(find.byKey(const Key('check-b1')), '90400');
    await tester.enterText(
      find.byKey(const Key('check-p1')),
      '296900',
    ); // used on the shared limit, as the bank app shows it
    await settle(tester);
    expect(sem('In hand while checking: −₹2,06,500'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('check-save')));
    final points = _rows(b, 'money.point').toList();
    expect(points, hasLength(2));
    expect(points.firstWhere((p) => p['poolId'] == 'p1'), containsPair('kind', 'balance'));
    expect(points.firstWhere((p) => p['poolId'] == 'p1'), containsPair('amountMinor', 29690000));
    expect(sem('Short: −₹2,06,500'), findsWidgets);

    await tapIt(tester, find.byKey(const Key('stable-new')));
    await tester.enterText(find.byKey(const Key('stable-name')), 'My own');
    await tester.enterText(find.byKey(const Key('stable-amount')), '220000');
    await tapIt(tester, find.byKey(const Key('stable-add')));
    expect(_rows(b, 'money.stable').single, containsPair('amountMinor', 22000000));
    expect(sem('In hand: ₹13,500'), findsWidgets);
    await finish(tester);
  });

  testWidgets('lending from the payment sheet makes a debt, not spending', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await _open(tester, h);
    await openFullForm(tester);
    await tester.enterText(find.byKey(const Key('money-amount')), '2000');
    await tester.enterText(find.byKey(const Key('money-title')), 'Cash for his rent');
    await tapIt(tester, find.text('With someone'));
    await tapIt(tester, find.text('I lent it / paid for someone'));
    await tester.enterText(find.byKey(const Key('money-person')), 'Rahul');
    await tapIt(tester, find.byKey(const Key('money-save')));

    final iou = _rows(b, 'money.iou').single;
    expect(iou, containsPair('person', 'Rahul'));
    expect(iou, containsPair('direction', 'owed_to_me'));
    expect(iou, containsPair('amountMinor', 200000));
    final tx = _rows(b, 'money.transaction').single;
    expect(tx, containsPair('counted', false));
    expect(
      tx,
      containsPair('iouId', b.rows.entries.firstWhere((e) => e.key.startsWith('money.iou/')).key.split('/')[1]),
    );
    expect(tx, containsPair('title', 'Cash for his rent'));
    expect(sem('Spent this month: ₹0'), findsOneWidget, reason: 'lending is not spending');
    await openView(tester, 'Accounts');
    await tapIt(tester, find.text('Money settings'));
    expect(find.text('Rahul'), findsWidgets, reason: 'the people card in Money settings shows him');
    expect(find.textContaining('owes you'), findsWidgets);
    await finish(tester);
  });

  testWidgets('who owes whom: what I owe someone, with a reminder in Today', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money', 'today']));
    final b = await _open(tester, h);
    seed(b, 'money.iou', 'old', {
      'person': 'Asha',
      'direction': 'owed_to_me',
      'amountMinor': 50000,
      'paidMinor': 0,
      'currency': 'INR',
      'sure': true,
    });
    await settle(tester);
    await openView(tester, 'Accounts');
    await tapIt(tester, find.text('Money settings'));
    await tapIt(tester, find.byKey(const Key('iou-add')));
    await tapIt(tester, find.text('I owe them'));
    await tester.enterText(find.byKey(const Key('money-amount')), '1200');
    await tester.enterText(find.byKey(const Key('iou-person')), 'Asha');
    await tapIt(tester, find.byKey(const Key('iou-save')));
    final mine = _rows(b, 'money.iou').firstWhere((d) => d['direction'] == 'i_owe');
    expect(mine, containsPair('person', 'Asha'));
    expect(mine, containsPair('amountMinor', 120000));
    await finish(tester);
  });
}
