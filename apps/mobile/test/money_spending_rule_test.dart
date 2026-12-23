import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/money.dart';

TxItem _tx(String id, int day, int amount, [Map<String, dynamic> extra = const {}]) => TxItem(id, {
  'amountMinor': amount,
  'direction': 'debit',
  'occurredAt': DateTime(2026, 11, day, 12).toUtc().toIso8601String(),
  ...extra,
});

/// The one spending rule (spec 0034 §9), the same as isSpending and summarise in packages/money.
void main() {
  const card = 'card-1';
  final txs = [
    _tx('food', 2, 50000, {'categoryId': 'food'}),
    _tx('move', 3, 20000, {'transfer': true}),
    _tx('lent', 3, 10000, {'counted': false}),
    _tx('cash', 4, 30000, {'groupId': 'g1', 'accountId': card}),
    _tx('fee', 5, 1800, {'merchant': 'GST on fees', 'accountId': card}),
    _tx('swipe', 5, 4000, {'merchant': 'Blue Tokai', 'accountId': card, 'categoryId': 'food'}),
    _tx('salary', 6, 900000, {'direction': 'credit'}),
    _tx('back', 7, 2500, {'direction': 'credit', 'categoryId': 'refunds'}),
  ];

  test('spending leaves out moves, money not counted, cash from a card and a card\'s costs of debt', () {
    final spent = [
      for (final t in txs)
        if (isSpending(t, {card})) t.id,
    ];
    expect(spent, ['food', 'swipe']);
  });

  test('an unlinked refund comes off the month and is never income', () {
    final s = summarise(txs, '2026-11', refundCats: {'refunds'}, cardIds: {card});
    expect(s.spent, 50000 + 4000 - 2500);
    expect(s.earned, 900000);
    // without knowing the refunds category it is plain money in, as before
    expect(summarise(txs, '2026-11', cardIds: {card}).earned, 900000 + 2500);
  });

  test('daily spend follows the same rule', () {
    expect(dailySpend(txs, '2026-11', upTo: 5, cardIds: {card}), [0, 50000, 0, 0, 4000]);
  });
}
