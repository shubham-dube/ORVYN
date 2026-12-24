import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/money_cards_page.dart' show openCash;

import 'calendar_screen_test.dart' show seed, sem, tapIt;
import 'money_screen_test.dart' show openMoney;
import 'money_screen_test.dart' show openView;
import 'support/harness.dart';

// spec 0034 §5: cash from a card. Harness clock: Mon 16 Nov 2026, 09:30. Invented names and amounts.
void main() {
  testWidgets('Cards: cash on its way counts as my money; a suggestion is said yes to', (tester) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    Object? said;
    h.server.on(
      'GET /money/cards',
      (_) => {
        'suggestions': [
          {
            'chargeId': 'c2',
            'arrivalId': null,
            'chargeMinor': 1000000,
            'expectedMinor': 980000,
            'costMinor': 20000,
            'payee': 'Nimbus Pay',
            'reason': 'payee',
            'cardId': 'k1',
            'toAccountId': null,
            'day': '2026-11-15',
          },
        ],
        'groups': [
          {
            'id': 'g1',
            'state': 'on_the_way',
            'chargeIds': ['c1'],
            'arrivalIds': <String>[],
            'expectedMinor': 2940000,
            'arrivedMinor': 0,
            'chargeMinor': 3000000,
            'costMinor': 60000,
            'payee': 'Quickpay Rent',
            'chargedAt': '2026-11-15T06:00:00.000Z',
            'late': false,
            'arrivalId': null,
          },
        ],
        'dues': {
          'dues': [
            {
              'id': 'k1',
              'name': 'Yarra card',
              'dueOn': '2026-11-25',
              'billedMinor': null,
              'paidMinor': 0,
              'leftMinor': 4000000,
              'guessed': true,
            },
          ],
          'totalMinor': 4000000,
          'shortMinor': 0,
          'plan': <dynamic>[],
          'uncoveredMinor': 0,
        },
        'costs': [
          {
            'month': '2026-11',
            'costMinor': 60000,
            'byKind': {'cash': 60000},
            'avgOnCardsMinor': 3000000,
            'yearRateBp': 2400,
            'loanMinor': null,
          },
        ],
      },
    );
    h.server.on('POST /money/cash', (r) {
      said = r.body;
      return {'id': 'g2', 'costMinor': 20000};
    });
    await openMoney(
      tester,
      h,
      seedRows: (b) {
        seed(b, 'money.account', 'b1', {
          'name': 'Quill Savings',
          'kind': 'bank',
          'balanceMinor': 5000000,
          'balanceAt': '2026-11-10T04:00:00.000Z',
        });
        seed(b, 'money.account', 'k1', {
          'name': 'Yarra card',
          'kind': 'card',
          'creditLimitMinor': 10000000,
          'balanceMinor': 0,
          'balanceAt': '2026-11-10T04:00:00.000Z',
        });
        seed(b, 'money.transaction', 'c1', {
          'accountId': 'k1',
          'direction': 'debit',
          'amountMinor': 3000000,
          'currency': 'INR',
          'merchant': 'Quickpay Rent',
          'occurredAt': '2026-11-15T06:00:00.000Z',
          'groupId': 'g1',
          'counted': false,
        });
        // spec 0035 §6: an IPO bid's money, blocked in the bank (read from its SMS)
        seed(b, 'money.hold', 'h1', {
          'accountId': 'b1',
          'amountMinor': 1496400,
          'purpose': 'ipo',
          'label': 'NEXA LTD',
          'state': 'blocked',
          'at': '2026-11-15T06:00:00.000Z',
          'source': 'sms',
        });
        seed(b, 'money.group', 'g1', {
          'kind': 'cash',
          'state': 'on_the_way',
          'chargeIds': ['c1'],
          'arrivalIds': <String>[],
          'expectedMinor': 2940000,
          'payee': 'Quickpay Rent',
          'chargedAt': '2026-11-15T06:00:00.000Z',
        });
      },
    );
    // In hand: ₹50,000 + ₹29,400 on the way − ₹30,000 on the card: only the ₹600 cost left it
    expect(sem('In hand: ₹49,400'), findsOneWidget);
    // where my money is: the ₹29,400 on its way, as a row of its own
    expect(find.text('On the way'), findsOneWidget);
    expect(find.text('₹29,400'), findsWidgets);
    expect(find.textContaining('₹14,964 blocked for IPO'), findsOneWidget);
    // Needs you asks about the other charge; yes makes it cash
    expect(sem('₹10,000 on Yarra card: cash?'), findsWidgets);
    await tapIt(tester, find.bySemanticsLabel('Yes, cash'));
    expect(said, {
      'chargeIds': ['c2'],
      'arrivalIds': <String>[],
      'expectedMinor': 980000,
    });
    expect(find.text('Cash from the card: only the ₹200 counts'), findsOneWidget);
    // and the card is on Cards
    await openView(tester, 'Cards');
    expect(find.text('Yarra card'), findsWidgets);
    // spec 0035 §7: cash taken for IPOs, said on Cash from card; its cost moves to the IPO rounds
    Object? purpose;
    h.server.on('POST /money/cash/g1/purpose', (r) {
      purpose = r.body;
      return null;
    });
    unawaited(openCash(tester.element(find.text('Yarra card').first)));
    await settle(tester);
    expect(find.text('Last times'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('cash-ipo-g1')));
    expect(purpose, {'purpose': 'ipo'});
    expect(find.textContaining('for IPOs'), findsWidgets);
    await finish(tester);
  });
}
