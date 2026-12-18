import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/money/capture.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'money_screen_test.dart' show openMoney;
import 'support/fake_server.dart';
import 'support/harness.dart';

// spec 0027: one payment however many times it is seen, a stack to check, bills, refunds, views, payments from mail.
// The harness clock is Monday 16 Nov 2026, 09:30.
String iso(DateTime d) => d.toUtc().toIso8601String();

Future<FakeSyncBackend> _open(WidgetTester tester, AppHarness h, [void Function(FakeSyncBackend)? rows]) async {
  tester.view.physicalSize = const Size(1170, 3600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  return openMoney(tester, h, seedRows: rows);
}

Map<String, dynamic> _tx(String merchant, int rupees, DateTime at, {bool credit = false, Map<String, dynamic>? more}) =>
    {
      'merchant': merchant,
      'amountMinor': rupees * 100,
      'direction': credit ? 'credit' : 'debit',
      'occurredAt': iso(at),
      'source': 'sms',
      'seenIn': ['sms'],
      'reviewed': false,
      'counted': !credit,
      ...?more,
    };

void main() {
  testWidgets('a bank SMS for a payment the mail already brought is the same payment: one row, two marks (AC2)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    final at = DateTime(2026, 11, 16, 9, 10);
    final b = await _open(tester, h, (b) {
      seed(b, 'money.transaction', 'from-mail', {
        ..._tx('Swiggy', 240, at),
        'source': 'email',
        'seenIn': ['email'],
      });
    });
    // the bank's SMS arrives a few minutes after the alert mail was read
    h.capture.deliver(
      Captured(
        source: 'sms',
        title: 'HDFCBK',
        text: 'Sent Rs.240.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn 16/11/26\nRef 432112345678\nNot You?',
        at: at.add(const Duration(minutes: 3)),
      ),
    );
    await settle(tester, 20);
    final rows = b.rows.entries.where((e) => e.key.startsWith('money.transaction/')).toList();
    expect(rows, hasLength(1));
    expect(rows.single.value['seenIn'], ['email', 'sms']);
    expect(rows.single.value['dedupeKey'], 'ref:432112345678', reason: 'the reference the mail lacked is filled');
    await finish(tester);
  });

  testWidgets('the stack: swipe right files the first suggestion, left says not mine; credits ask their own way', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    final b = await _open(tester, h, (b) {
      seed(
        b,
        'money.transaction',
        'uber',
        _tx('Uber', 180, DateTime(2026, 11, 16, 9), more: {'categoryId': 'c-transport'}),
      );
      seed(b, 'money.transaction', 'odd', _tx('Unknown shop', 999, DateTime(2026, 11, 16, 8)));
      seed(b, 'money.transaction', 'in', _tx('Rahul', 500, DateTime(2026, 11, 16, 7), credit: true));
    });
    expect(find.text('TO CHECK'), findsOneWidget);
    expect(find.text('2 more to check'), findsOneWidget);

    // right: the first suggestion
    await tester.drag(find.text('Uber').first, const Offset(400, 0));
    await settle(tester);
    expect(b.rows['money.transaction/uber'], containsPair('reviewed', true));
    expect(b.rows['money.transaction/uber'], containsPair('categoryId', 'c-transport'));

    // left: not mine (removed, with undo)
    await tester.drag(find.text('Unknown shop').first, const Offset(-400, 0));
    await settle(tester);
    expect(b.deleted, contains('money.transaction/odd'));
    expect(find.text('Undo'), findsOneWidget);

    // money in: counts as income, or not
    expect(find.text('Counts as income'), findsOneWidget);
    await tapIt(tester, find.text('Don’t count'));
    expect(b.rows['money.transaction/in'], containsPair('counted', false));
    expect(b.rows['money.transaction/in'], containsPair('reviewed', true));
    expect(find.text('TO CHECK'), findsNothing);
    await finish(tester);
  });

  testWidgets('All fine files every payment out with its first suggestion; money in still waits', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    final b = await _open(tester, h, (b) {
      seed(b, 'money.transaction', 'a', _tx('Swiggy', 240, DateTime(2026, 11, 16, 9)));
      seed(b, 'money.transaction', 'b', _tx('Uber', 180, DateTime(2026, 11, 16, 8)));
      seed(b, 'money.transaction', 'c', _tx('Salary', 50000, DateTime(2026, 11, 16, 7), credit: true));
    });
    await tapIt(tester, find.bySemanticsLabel('All fine'));
    expect(b.rows['money.transaction/a'], containsPair('reviewed', true));
    expect(b.rows['money.transaction/a'], containsPair('categoryId', 'c-food'));
    expect(b.rows['money.transaction/b'], containsPair('categoryId', 'c-transport'));
    expect(b.rows['money.transaction/c'], containsPair('reviewed', false));
    await finish(tester);
  });

  testWidgets('a bill comes up in Upcoming; Mark paid links the payment that paid it', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    final b = await _open(tester, h, (b) {
      seed(b, 'money.bill', 'card', {
        'title': 'HDFC card bill',
        'amountMinor': 1240000,
        'minDueMinor': 62000,
        'dueDate': '2026-11-20',
        'source': 'email',
        'status': 'due',
      });
      seed(b, 'money.transaction', 'paid', {
        ..._tx('HDFC card payment', 12400, DateTime(2026, 11, 15, 10)),
        'reviewed': true,
      });
    });
    expect(find.text('UPCOMING · 14 DAYS'), findsOneWidget);
    await tapIt(tester, find.text('HDFC card bill'));
    expect(find.text('in 4 days · read from mail · minimum ₹620'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('bill-paid')));
    expect(b.rows['money.bill/card'], containsPair('status', 'paid'));
    expect(b.rows['money.bill/card'], containsPair('paidTxId', 'paid'));
    expect(find.text('UPCOMING · 14 DAYS'), findsNothing);
    await finish(tester);
  });

  testWidgets('a refund card links the money back to the payment; it comes off that category', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.server.on(
      'GET /money/insights',
      (_) => {
        'pace': {'month': '2026-11', 'day': 16, 'daysInMonth': 30, 'spentMinor': 49900, 'projectedMinor': 90000},
        'cards': [
          {
            'id': 'refund-r',
            'kind': 'refund',
            'tone': 'good',
            'title': 'Refund from Amazon for ₹499 (12 Nov)?',
            'body': 'Looks like money back.',
            'merchant': 'Amazon',
            'action': {'kind': 'link-refund', 'txId': 'r', 'refundOf': 'buy'},
          },
          {'id': 'streak', 'kind': 'streak', 'tone': 'good', 'title': '3 days without spending', 'body': 'Nice run.'},
        ],
        'upcoming': <Object>[],
      },
    );
    final b = await _open(tester, h, (b) {
      seed(b, 'money.transaction', 'buy', {
        ..._tx('Amazon', 499, DateTime(2026, 11, 12, 10)),
        'reviewed': true,
        'categoryId': 'c-food',
      });
      seed(b, 'money.transaction', 'r', {..._tx('Amazon', 499, DateTime(2026, 11, 15, 10), credit: true)});
    });
    expect(find.text('3 days without spending'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('Refund from Amazon for ₹499 (12 Nov)?. Yes, link it'));
    expect(b.rows['money.transaction/r'], containsPair('refundOf', 'buy'));
    expect(b.rows['money.transaction/r'], containsPair('counted', true));
    expect(
      find.byWidgetPredicate((w) => w is Semantics && w.properties.label == 'Spent this month: ₹0'),
      findsOneWidget,
      reason: 'the refund takes it back',
    );
    await finish(tester);
  });

  testWidgets('the view is remembered; Plans has the mail switch, which asks the server', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.store.values['orvyn.money.view'] = 'plans';
    var mail = false;
    h.server.on(
      'GET /money/settings',
      (_) => {
        'mailCapture': mail,
        'mailExclude': <String>[],
        'mailLastRunAt': null,
        'mailboxes': [
          {'id': 'g1', 'label': 'me@example.com', 'provider': 'gmail'},
        ],
      },
    );
    h.server.on('PUT /money/settings', (r) {
      mail = (r.body as Map)['mailCapture'] as bool;
      return {'mailCapture': mail, 'mailExclude': <String>[], 'mailboxes': <Object>[]};
    });
    await _open(tester, h);
    expect(find.text('Payments from mail'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('mail-capture')));
    expect(h.server.count('PUT /money/settings'), 1);
    expect(mail, isTrue);
    await tapIt(tester, find.bySemanticsLabel('Activity'));
    expect(h.store.values['orvyn.money.view'], 'activity');
    await finish(tester);
  });

  testWidgets('Activity: the From mail chip, and search reads the words', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.store.values['orvyn.money.view'] = 'activity';
    await _open(tester, h, (b) {
      seed(b, 'money.transaction', 'm', {
        ..._tx('Zomato', 350, DateTime(2026, 11, 14, 20)),
        'source': 'email',
        'seenIn': ['email', 'sms'],
        'reviewed': true,
      });
      seed(b, 'money.transaction', 's', {..._tx('Chai Point', 45, DateTime(2026, 11, 14, 9)), 'reviewed': true});
    });
    expect(find.text('Zomato'), findsOneWidget);
    expect(find.text('Chai Point'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('From mail'));
    expect(find.text('Zomato'), findsOneWidget);
    expect(find.text('Chai Point'), findsNothing);
    await tapIt(tester, find.bySemanticsLabel('From mail'));
    await tester.enterText(find.byKey(const Key('money-search')), '<100');
    await settle(tester);
    expect(find.text('Zomato'), findsNothing);
    expect(find.text('Chai Point'), findsOneWidget);
    await finish(tester);
  });
}
