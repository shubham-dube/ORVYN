import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/money/capture.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'money_screen_test.dart' show openMoney, openView;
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

  testWidgets('to check: the pill counts and filters them; opening one and saving files it (spec 0034 §5)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.store.values['orvyn.money.view'] = 'spending';
    final b = await _open(tester, h, (b) {
      seed(
        b,
        'money.transaction',
        'uber',
        _tx('Uber', 180, DateTime(2026, 11, 16, 9), more: {'categoryId': 'c-transport'}),
      );
      seed(b, 'money.transaction', 'tea', {..._tx('Chai Point', 45, DateTime(2026, 11, 16, 8)), 'reviewed': true});
    });
    expect(find.text('1 to check'), findsOneWidget);
    expect(find.text('to check'), findsOneWidget, reason: 'the row says so');
    await tapIt(tester, find.text('1 to check'));
    expect(find.text('Chai Point'), findsNothing, reason: 'only the ones to check');
    await tapIt(tester, find.text('Uber').first);
    await tapIt(tester, find.byKey(const Key('money-save')));
    expect(b.rows['money.transaction/uber'], containsPair('reviewed', true));
    expect(b.rows['money.transaction/uber'], containsPair('categoryId', 'c-transport'));
    expect(find.text('1 to check'), findsNothing);
    await finish(tester);
  });

  testWidgets('bills are gone (spec 0034 §10): a bill an older app kept shows nowhere', (tester) async {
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
    expect(find.text('UPCOMING · 14 DAYS'), findsNothing);
    expect(find.text('HDFC card bill'), findsNothing);
    expect(b.rows['money.bill/card'], containsPair('status', 'due'), reason: 'left as it was');
    await finish(tester);
  });

  testWidgets('a refund is linked from its payment sheet; it comes off that category', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.store.values['orvyn.money.view'] = 'spending';
    final b = await _open(tester, h, (b) {
      seed(b, 'money.transaction', 'buy', {
        ..._tx('Amazon', 499, DateTime(2026, 11, 12, 10)),
        'reviewed': true,
        'categoryId': 'c-food',
      });
      seed(b, 'money.transaction', 'r', {..._tx('Amazon', 499, DateTime(2026, 11, 15, 10), credit: true)});
    });
    await tapIt(tester, find.text('+₹499'));
    await tapIt(tester, find.text('Refund of'));
    await tapIt(tester, find.textContaining('₹499 · ').last);
    expect(b.rows['money.transaction/r'], containsPair('refundOf', 'buy'));
    expect(b.rows['money.transaction/r'], containsPair('counted', true));
    await tester.tapAt(const Offset(10, 10)); // close the sheet
    await settle(tester);
    expect(
      find.byWidgetPredicate((w) => w is Semantics && w.properties.label == 'Spent this month: ₹0'),
      findsOneWidget,
      reason: 'the refund takes it back',
    );
    await finish(tester);
  });

  testWidgets('the view is remembered (an older app\'s Plans opens Accounts); Money settings has the mail switch', (
    tester,
  ) async {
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
    await tapIt(tester, find.text('Money settings'));
    expect(find.text('Payments from mail'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('mail-capture')));
    expect(h.server.count('PUT /money/settings'), 1);
    expect(mail, isTrue);
    await tapIt(tester, find.bySemanticsLabel('Back'));
    await openView(tester, 'Spending');
    expect(h.store.values['orvyn.money.view'], 'spending');
    await finish(tester);
  });

  testWidgets('Spending: search reads the words, "from mail" and "<100" alike', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.capture.on = true;
    h.store.values['orvyn.money.view'] = 'spending';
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
    await tapIt(tester, find.byKey(const Key('money-open-search')));
    await tester.enterText(find.byKey(const Key('money-search')), 'from mail');
    await settle(tester);
    expect(find.text('Zomato'), findsOneWidget);
    expect(find.text('Chai Point'), findsNothing);
    await tester.enterText(find.byKey(const Key('money-search')), '<100');
    await settle(tester);
    expect(find.text('Zomato'), findsNothing);
    expect(find.text('Chai Point'), findsOneWidget);
    await finish(tester);
  });
}
