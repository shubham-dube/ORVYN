import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/payment_sheet.dart';
import 'package:orvyn/features/money_manage.dart' show ManageSheet;

import 'calendar_screen_test.dart' show tapIt;
import 'money_screen_test.dart' show openAdd, openFullForm, openMoney, openView, only, typeEntry;
import 'support/harness.dart';

// The harness clock is Monday 16 Nov 2026, 09:30.
Finder inSheet(Finder f) => find.descendant(of: find.byType(PaymentSheet), matching: f);

void main() {
  testWidgets('typing a day files the entry on that day', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await openMoney(tester, h);
    await openAdd(tester);
    await tester.enterText(find.byKey(const Key('money-add')), 'spent 240 on lunch yesterday');
    await settle(tester);
    expect(find.textContaining('yesterday'), findsWidgets);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await settle(tester);
    final tx = only(b, 'money.transaction');
    expect(tx['amountMinor'], 24000);
    final at = DateTime.parse(tx['occurredAt'] as String).toLocal();
    expect((at.year, at.month, at.day), (2026, 11, 15));
    expect(at.hour, 12, reason: 'another day with no time is noon');
    await finish(tester);
  });

  testWidgets('the full form adds an expense for another day; nothing repeats (spec 0034 §10)', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await openMoney(tester, h);
    await openFullForm(tester);
    await tester.enterText(find.byKey(const Key('money-amount')), '640');
    await tester.enterText(find.byKey(const Key('money-merchant')), 'Zorba dinner');
    await tapIt(tester, inSheet(find.text('When')));
    await tapIt(tester, find.text('Yesterday'));
    await tapIt(tester, find.byKey(const Key('money-save')));
    final tx = only(b, 'money.transaction');
    expect(tx['merchant'], 'Zorba dinner');
    expect(tx['amountMinor'], 64000);
    expect(DateTime.parse(tx['occurredAt'] as String).toLocal().day, 15);

    // repeating entries are gone: the form has no Repeats row
    await openFullForm(tester);
    expect(inSheet(find.text('Repeats')), findsNothing);
    expect(inSheet(find.text('New payment')), findsOneWidget);
    await finish(tester);
  });

  testWidgets('search and filters narrow the list; accounts and categories are managed in one place', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['money']));
    final b = await openMoney(tester, h);
    // a tall phone, so the whole list is built
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await settle(tester);
    for (final t in ['uber 180', 'spent 240 on lunch at swiggy']) {
      await typeEntry(tester, t);
    }
    expect(find.text('Uber'), findsWidgets);
    await tapIt(tester, find.bySemanticsLabel('Search payments'));
    await tester.enterText(find.byKey(const Key('money-search')), 'swig');
    await settle(tester);
    expect(find.textContaining('1 found · ₹240 spent'), findsOneWidget);
    expect(find.text('Uber'), findsNothing);
    await tester.enterText(find.byKey(const Key('money-search')), 'nothing like this');
    await settle(tester);
    expect(find.text('Nothing matches. Clear a filter to see more.'), findsOneWidget);
    await tapIt(tester, find.text('Clear'));
    expect(find.text('Uber'), findsWidgets);

    // the words are read: a category, an amount, in or out
    await tester.enterText(find.byKey(const Key('money-search')), 'food >200');
    await settle(tester);
    expect(find.textContaining('1 found · ₹240 spent'), findsOneWidget);
    await tapIt(tester, find.text('Clear'));

    await openView(tester, 'Accounts');
    await tapIt(tester, find.text('Money settings'));
    await tapIt(tester, find.bySemanticsLabel('Categories & accounts'));
    expect(find.text('Repeating'), findsNothing);
    await tapIt(tester, find.descendant(of: find.byType(ManageSheet), matching: find.text('Accounts')));
    await tester.enterText(find.widgetWithText(TextField, 'HDFC savings, Cash…').first, 'Cash wallet');
    await tapIt(tester, find.text('Add account'));
    expect(only(b, 'money.account'), containsPair('name', 'Cash wallet'));
    await tapIt(tester, find.text('Categories'));
    await tester.enterText(find.widgetWithText(TextField, 'Pets, Hobbies…').first, 'Pets');
    await tapIt(tester, find.text('Add category'));
    expect(b.rows.values.where((r) => r['name'] == 'Pets'), hasLength(1));
    await finish(tester);
  });
}
