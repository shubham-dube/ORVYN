import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/money_import.dart';
import 'package:orvyn/features/payment_sheet.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'money_screen_test.dart' show openMoney, openView;
import 'support/harness.dart';

/// Spec 0037 on the phone: a statement's review and what Payments lists. Made-up names and amounts only.
Map<String, dynamic> _row(int n, String payee, String kind, String group, {String? cat, bool sure = true}) => {
  'n': n,
  'date': '2026-11-0${n + 1}',
  'payee': payee,
  'description': payee,
  'note': '',
  'amountMinor': 10000 + n,
  'direction': 'debit',
  'balanceMinor': null,
  'match': {'kind': 'new'},
  'suggestion': {'kind': kind, 'why': 'Because', 'category': null, 'categoryId': cat, 'by': 'rule', 'sure': sure},
  'group': group,
};

void main() {
  testWidgets('the review files by name, keeps transfers out, and names the account it read', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    await openMoney(tester, h);
    h.server.on('POST /money/statements/i1/bring-in', (_) => {'added': 4, 'joined': 0, 'toCheck': 0, 'points': 0});
    final nav = Navigator.of(tester.element(find.byType(Scaffold).first));
    nav
        .push(
          MaterialPageRoute<void>(
            builder: (_) => ImportReview(
              file: (bytes: Uint8List(0), name: 'axis.csv'),
              read: {
                'importId': 'i1',
                'same': false,
                'name': 'axis.csv',
                'kind': 'bank',
                'institution': 'Axis',
                'last4': '4417',
                'from': '2026-11-01',
                'to': '2026-11-04',
                'accountId': null,
                'choices': <String>[],
                'proof': {'ok': null, 'brokenAt': null, 'text': ''},
                'rows': [
                  _row(0, 'Nila Nine', 'spend', 'spend', sure: false),
                  _row(1, 'Nila Nine', 'spend', 'spend', sure: false),
                  _row(2, 'Ravi Kumar', 'person', 'moved'),
                  _row(3, 'Orbit Books', 'spend', 'spend', sure: false),
                ],
                'missing': <String>[],
                'skipped': 0,
              },
            ),
          ),
        )
        .ignore();
    await settle(tester);
    expect(find.text('Axis ··4417 is new here'), findsOneWidget);
    expect(find.text('Pick what for'), findsNWidgets(3));
    expect(find.text('Ravi Kumar'), findsNothing, reason: 'one group at a time');
    await tapIt(tester, find.bySemanticsLabel('Nila Nine is Pick what for').first);
    await tapIt(tester, find.text('With a person'));
    expect(find.text('And 1 more.'), findsOneWidget);
    expect(find.text('With a person'), findsNWidgets(2));
    await tapIt(tester, find.text('Only this one'));
    expect(find.text('With a person'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('Doesn’t count'));
    expect(find.text('Ravi Kumar'), findsOneWidget);
    await tapIt(tester, find.text('Bring in 4 payments'));
    final sent = h.server.calls.lastWhere((c) => c.path.endsWith('/bring-in')).body as Map;
    expect(sent['answers'], {
      '0': {'kind': 'person', 'categoryId': null},
    });
    await finish(tester);
  });

  testWidgets('Payments lists what counts; one change can go to every payment with that name', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    h.server.on('POST /money/rules', (_) => null);
    final b = await openMoney(
      tester,
      h,
      seedRows: (b) {
        for (final (id, who, counted) in [
          ('a1', 'Nila Nine', true),
          ('a2', 'Nila Nine', true),
          ('a3', 'Ravi Kumar', false),
        ]) {
          seed(b, 'money.transaction', id, {
            'direction': 'debit',
            'source': 'statement',
            'reviewed': true,
            'merchant': who,
            'amountMinor': 5000,
            'counted': counted,
            'transfer': false,
            'occurredAt': '2026-11-10T06:30:00.000Z',
          });
        }
      },
    );
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await openView(tester, 'Spending');
    await settle(tester);
    expect(find.text('Ravi Kumar'), findsNothing);
    await tapIt(tester, find.byKey(const Key('money-view')));
    await tapIt(tester, find.text('Doesn’t count').last);
    expect(find.text('Ravi Kumar'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('money-view')));
    await tapIt(tester, find.text('Counted').last);

    await tapIt(tester, find.text('Nila Nine').last);
    final sheet = find.byType(PaymentSheet);
    await tapIt(tester, find.descendant(of: sheet, matching: find.byType(Switch)).first);
    await tester.ensureVisible(find.byKey(const Key('money-all-alike')));
    await settle(tester);
    await tapIt(tester, find.byKey(const Key('money-all-alike')));
    await tapIt(tester, find.byKey(const Key('money-save')));
    await settle(tester, 20);
    for (final id in ['a1', 'a2']) {
      expect(b.rows['money.transaction/$id']?['counted'], false, reason: id);
    }
    expect(h.server.calls.lastWhere((c) => c.path == '/money/rules').body, containsPair('action', 'person'));
    await finish(tester);
  });
}
