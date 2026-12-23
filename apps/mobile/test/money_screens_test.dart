import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'calendar_screen_test.dart' show seed;
import 'money_screen_test.dart' show openMoney;
import 'support/fake_server.dart';
import 'support/harness.dart';

/// Pictures of the phone's Money screens, to hold next to the Money redesign boards (spec 0034). Not a check: it runs
/// only with `--dart-define=SCREENS=<folder>` and writes PNGs there. Invented names and amounts. Harness clock: Mon 16
/// Nov 2026, 09:30.
const _out = String.fromEnvironment('SCREENS');
// written beside this file under screens/ with --update-goldens; copy them out, never commit them

/// The app's fonts and icons, so pictures show real text.
Future<void> screenFonts() async {
  for (final (family, files) in [
    ('Geist', ['Geist-Regular', 'Geist-Medium', 'Geist-SemiBold', 'Geist-Bold']),
    ('GeistMono', ['GeistMono-Regular']),
  ]) {
    final l = FontLoader(family);
    for (final f in files) {
      l.addFont(Future.value(ByteData.sublistView(File('assets/fonts/$f.ttf').readAsBytesSync())));
    }
    await l.load();
  }
  // the icons: Lucide, as the package declares it
  final icons = FontLoader('packages/lucide_icons_flutter/Lucide')
    ..addFont(rootBundle.load('packages/lucide_icons_flutter/assets/lucide.ttf'));
  await icons.load();
}

String _ago(int days, [int h = 10, int m = 0]) => DateTime(2026, 11, 16 - days, h, m).toUtc().toIso8601String();

void seedMoney(FakeSyncBackend b) {
  var n = 0;
  String put(String entity, Map<String, dynamic> f) {
    final id = 'id-${n++}';
    seed(b, entity, id, f);
    return id;
  }

  final cat = <String, String>{};
  for (final (slug, name, icon) in [
    ('food', 'Food & dining', 'utensils'),
    ('groceries', 'Groceries', 'shopping-basket'),
    ('transport', 'Transport', 'car'),
    ('shopping', 'Shopping', 'shopping-bag'),
    ('bills', 'Bills & utilities', 'receipt'),
    ('rent', 'Rent', 'house'),
    ('fees', 'Fees & charges', 'percent'),
  ]) {
    cat[slug] = put('money.category', {'name': name, 'slug': slug, 'kind': 'expense', 'colour': 'amber', 'icon': icon});
  }
  String bank(String name, String inst, String last4) =>
      put('money.account', {'name': name, 'kind': 'bank', 'institution': inst, 'last4': last4});
  final hdfc = bank('HDFC Bank', 'HDFC', '4417');
  final kotak = bank('Kotak Savings', 'Kotak', '0902');
  final sbi = bank('SBI Salary', 'SBI', '3371');
  final cash = put('money.account', {'name': 'Cash', 'kind': 'cash'});
  final pool = put('money.pool', {'name': 'ICICI', 'institution': 'ICICI', 'limitMinor': 20000000});
  String card(String name, String inst, String last4, Map<String, dynamic> extra) => put('money.account', {
    'name': name,
    'kind': 'card',
    'institution': inst,
    'last4': last4,
    'network': 'visa',
    'statementDay': 5,
    'dueDay': 25,
    ...extra,
  });
  final coral = card('ICICI Coral', 'ICICI', '8810', {'poolId': pool});
  card('ICICI Amazon Pay', 'ICICI', '1204', {'poolId': pool});
  final regalia = card('HDFC Regalia', 'HDFC', '5582', {'creditLimitMinor': 15000000});
  final sbiCard = card('SBI Card', 'SBI', '2290', {'creditLimitMinor': 10000000, 'dueDay': 9});
  final axis = card('Dad’s Axis card', 'Axis', '6031', {'holder': 'Dad', 'creditLimitMinor': 5000000});
  void point(Map<String, dynamic> where, int amount, String at, String source) => put('money.point', {
    'accountId': null,
    'poolId': null,
    ...where,
    'at': at,
    'kind': 'balance',
    'amountMinor': amount,
    'source': source,
  });
  point({'accountId': hdfc}, 3824000, _ago(0, 8, 14), 'sms');
  point({'accountId': kotak}, 1261000, _ago(0, 9, 2), 'sms');
  point({'accountId': sbi}, 615000, _ago(4, 19), 'person');
  point({'accountId': cash}, 400000, _ago(1, 21), 'person');
  point({'poolId': pool}, 16400000, _ago(1), 'statement');
  point({'accountId': regalia}, 9650000, _ago(2), 'statement');
  point({'accountId': sbiCard}, 1240000, _ago(3), 'statement');
  point({'accountId': axis}, 2400000, _ago(3), 'person');
  // where things stood on 31 October, so Why it changed has a start
  for (final (w, v) in [
    ({'accountId': hdfc}, 6000000),
    ({'accountId': kotak}, 2000000),
    ({'accountId': sbi}, 1000000),
    ({'accountId': cash}, 500000),
    ({'poolId': pool}, 15000000),
    ({'accountId': regalia}, 8000000),
    ({'accountId': sbiCard}, 2000000),
    ({'accountId': axis}, 2400000),
  ]) {
    point(w, v, _ago(16, 20), 'statement');
  }
  for (final (name, amount) in [('My own', 13000000), ('With Rohan', 6000000), ('With Meera', 3000000)]) {
    put('money.stable', {'key': 'k-$name', 'name': name, 'amountMinor': amount, 'from': '2026-01-01'});
  }
  put('money.expected', {'name': 'IPO refund', 'amountMinor': 1500000, 'by': '2026-11-24'});
  for (final (merchant, c, amount, acct, days) in [
    ('Swiggy', 'food', 420, hdfc, 0),
    ('BigBasket', 'groceries', 2310, kotak, 1),
    ('Uber', 'transport', 412, hdfc, 1),
    ('Blue Tokai', 'food', 310, regalia, 2),
    ('Myntra', 'shopping', 1850, coral, 3),
    ('Airtel', 'bills', 1099, sbiCard, 5),
    ('House rent', 'rent', 18000, hdfc, 10),
    ('Finance charges', 'fees', 1480, coral, 4),
  ]) {
    put('money.transaction', {
      'direction': 'debit',
      'source': 'sms',
      'reviewed': true,
      'merchant': merchant,
      'amountMinor': amount * 100,
      'categoryId': cat[c],
      'accountId': acct,
      'occurredAt': _ago(days, 13),
    });
  }
  put('money.transaction', {
    'direction': 'credit',
    'source': 'sms',
    'reviewed': true,
    'merchant': 'Acme salary',
    'amountMinor': 5200000,
    'accountId': sbi,
    'occurredAt': _ago(15, 9),
  });
  // kept days: a year of net debt coming down towards the stable debt
  for (final (i, (day, mine, cards, notExplained)) in [
    ('2026-01-31', 4000000, 37000000, 0),
    ('2026-02-28', 4500000, 36000000, 0),
    ('2026-03-31', 5000000, 35500000, 0),
    ('2026-04-30', 5200000, 35000000, 0),
    ('2026-05-31', 5500000, 34800000, 0),
    ('2026-06-30', 6000000, 33500000, 0),
    ('2026-07-31', 6200000, 34000000, 0),
    ('2026-08-31', 6500000, 33000000, 0),
    ('2026-09-30', 7000000, 32500000, 0),
    ('2026-10-31', 9500000, 27400000, 0),
    ('2026-11-13', 8600000, 29500000, 0),
    ('2026-11-14', 8100000, 29700000, -124000),
    ('2026-11-15', 7700000, 29700000, 0),
  ].indexed) {
    Map<String, dynamic> f() => {
      'day': day,
      'inHandMinor': mine + 22000000 - cards,
      'myMoneyMinor': mine,
      'onCardsMinor': cards,
      'stableDebtMinor': 22000000,
      'accounts': [
        {'id': hdfc, 'name': 'HDFC Bank', 'side': 'mine', 'nowMinor': mine ~/ 2},
        {'id': kotak, 'name': 'Kotak Savings', 'side': 'mine', 'nowMinor': mine - mine ~/ 2},
        {'id': regalia, 'name': 'HDFC Regalia', 'side': 'card', 'nowMinor': cards},
      ],
      'spentMinor': 120000 + i * 10000,
      'notExplainedMinor': notExplained,
    };
    put('money.day', {'day': day, 'known': f(), 'corrected': f(), 'correctedAt': null, 'via': 'night'});
  }
  // one Kotak payment with no account yet: Needs you asks
  put('money.transaction', {
    'direction': 'debit',
    'source': 'sms',
    'reviewed': false,
    'merchant': 'Blinkit',
    'amountMinor': 54000,
    'occurredAt': _ago(0, 8),
    'accountHint': {'institution': 'Kotak', 'last4': '7734', 'kind': 'bank'},
  });
}

void main() {
  testWidgets('phone Money screens, as they are', (tester) async {
    if (_out.isEmpty) return;
    await tester.runAsync(screenFonts);
    final h = AppHarness()..signedInAs(userJson(ent: ['money', 'vault']));
    h.server.on(
      'GET /money/cards',
      (_) => {
        'suggestions': <dynamic>[],
        'groups': <dynamic>[],
        'dues': {
          'dues': [
            {
              'id': 'id-12',
              'name': 'ICICI Coral',
              'dueOn': '2026-11-25',
              'billedMinor': 4800000,
              'paidMinor': 0,
              'leftMinor': 4800000,
              'guessed': false,
            },
            {
              'id': 'id-14',
              'name': 'HDFC Regalia',
              'dueOn': '2026-12-03',
              'billedMinor': 6120000,
              'paidMinor': 0,
              'leftMinor': 6120000,
              'guessed': false,
            },
          ],
          'totalMinor': 10920000,
          'shortMinor': 0,
          'plan': <dynamic>[],
          'uncoveredMinor': 0,
        },
        'costs': [
          {
            'month': '2026-11',
            'costMinor': 148000,
            'byKind': {'interest': 148000},
            'avgOnCardsMinor': 30000000,
            'yearRateBp': 590,
            'loanMinor': null,
          },
        ],
      },
    );
    await openMoney(tester, h, seedRows: seedMoney);
    // a tall phone, so a whole screen is drawn in one picture
    tester.view.physicalSize = const Size(1170, 9000);
    await tester.pumpAndSettle();
    Future<void> shot(String name) async {
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      await expectLater(find.byType(MaterialApp).first, matchesGoldenFile('screens/phone-$name.png'));
    }

    await shot('now');
    await tester.tap(find.bySemanticsLabel('Check balances').first);
    await tester.pumpAndSettle();
    await shot('check');
    await tester.tap(find.bySemanticsLabel('Back').first);
    await tester.pumpAndSettle();
    for (final view in ['Spending', 'Accounts', 'Cards', 'History']) {
      final tab = find.text(view);
      if (tab.evaluate().isEmpty) continue;
      await tester.ensureVisible(tab.first);
      await tester.tap(tab.first);
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      await shot(view.toLowerCase());
      if (view == 'Accounts') {
        await tester.tap(find.text('HDFC Bank ··4417').first);
        await tester.pumpAndSettle();
        await shot('account');
        await tester.tap(find.bySemanticsLabel('Back').first);
        await tester.pumpAndSettle();
      }
      if (view == 'History') {
        await tester.tap(find.text('Sat 14 Nov').first);
        await tester.pumpAndSettle();
        await shot('day');
        await tester.tap(find.bySemanticsLabel('Back').first);
        await tester.pumpAndSettle();
      }
      if (view == 'Cards') {
        await tester.tap(find.bySemanticsLabel(RegExp('^HDFC Regalia ending')).first);
        await tester.pumpAndSettle();
        await shot('card');
        await tester.tap(find.text('Share details').last);
        await tester.pumpAndSettle();
        await shot('share');
        await tester.tap(find.bySemanticsLabel('Back').first); // the share screen
        await tester.pumpAndSettle();
        await tester.tap(find.bySemanticsLabel('Back').first);
        await tester.pumpAndSettle();
        await tester.tap(find.bySemanticsLabel('Cash from card').first);
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).first, '30000');
        await tester.pumpAndSettle();
        await shot('cash');
        await tester.tap(find.bySemanticsLabel('Back').first);
        await tester.pumpAndSettle();
      }
    }
  });
}
