import 'money.dart' show formatMoney;
import 'standing.dart';

/// Every day, kept (spec 0034 §8): the Dart copy of packages/money/src/days.ts, held to `fixtures/days.json`.
///
///   change in In hand = came in − spent − cost of debt − lent + change in stable debt ± not explained
///
/// The server writes the days; the phone reads them, says why In hand changed and what was unusual.
class DayAccount {
  const DayAccount({required this.id, required this.name, required this.side, this.nowMinor, this.source, this.at});
  factory DayAccount.fromJson(Map<String, dynamic> m) => DayAccount(
    id: m['id'] as String,
    name: m['name'] as String? ?? '',
    side: m['side'] as String? ?? 'mine',
    nowMinor: (m['nowMinor'] as num?)?.toInt(),
    source: m['source'] as String?,
    at: m['at'] as String?,
  );
  final String id;
  final String name;
  final String side;
  final int? nowMinor;
  final String? source;
  final String? at;
}

class DayFigures {
  const DayFigures({
    required this.day,
    required this.inHandMinor,
    this.myMoneyMinor = 0,
    this.onCardsMinor = 0,
    this.stableDebtMinor = 0,
    this.expectedMinor = 0,
    this.loansMinor = 0,
    this.accounts = const [],
    this.stable = const [],
    this.cameInMinor = 0,
    this.spentMinor = 0,
    this.lentMinor = 0,
    this.costMinor = 0,
    this.notExplainedMinor = 0,
  });
  factory DayFigures.fromJson(Map<String, dynamic> m) {
    int n(String k) => (m[k] as num?)?.toInt() ?? 0;
    return DayFigures(
      day: m['day'] as String,
      inHandMinor: n('inHandMinor'),
      myMoneyMinor: n('myMoneyMinor'),
      onCardsMinor: n('onCardsMinor'),
      stableDebtMinor: n('stableDebtMinor'),
      expectedMinor: n('expectedMinor'),
      loansMinor: n('loansMinor'),
      accounts: [for (final a in (m['accounts'] as List? ?? const [])) DayAccount.fromJson(a as Map<String, dynamic>)],
      stable: [
        for (final s in (m['stable'] as List? ?? const []))
          StableNow(
            (s as Map<String, dynamic>)['key'] as String,
            s['name'] as String? ?? '',
            (s['amountMinor'] as num).toInt(),
          ),
      ],
      cameInMinor: n('cameInMinor'),
      spentMinor: n('spentMinor'),
      lentMinor: n('lentMinor'),
      costMinor: n('costMinor'),
      notExplainedMinor: n('notExplainedMinor'),
    );
  }
  final String day;
  final int inHandMinor;
  final int myMoneyMinor;
  final int onCardsMinor;
  final int stableDebtMinor;
  final int expectedMinor;
  final int loansMinor;
  final List<DayAccount> accounts;
  final List<StableNow> stable;
  final int cameInMinor;
  final int spentMinor;
  final int lentMinor;
  final int costMinor;
  final int notExplainedMinor;
}

final _costs = [
  RegExp(r'\b(?:[icsu]?gst|service tax)\b', caseSensitive: false),
  RegExp(r'\blate\s*(?:payment\s*)?(?:fee|fees|charges?)\b', caseSensitive: false),
  RegExp(r'\bcash\s*(?:advance|withdrawal)?\s*(?:fee|fees|charges?)\b', caseSensitive: false),
  RegExp(r'\b(?:interest|finance\s*charges?)\b', caseSensitive: false),
  RegExp(
    r'\b(?:annual|joining|renewal|membership|over\s*limit|overlimit)\s*(?:fee|fees|charges?)\b',
    caseSensitive: false,
  ),
];

/// Whether a card line is a cost of debt (interest, late fee, cash charge, GST, a card's fee); packages/money cards.ts.
bool isCostOfDebt(String text) => _costs.any((r) => r.hasMatch(text));

/// What a day's payments did to In hand. Moves between my own accounts are zero. Cash from a card is neither spent
/// nor come in: only its cost counts, on the day of the charge; interest, fees and GST on a card are cost of debt.
({int cameIn, int spent, int lent, int cost}) dayMoves(
  List<StandingTx> txs,
  String day,
  String Function(String) dayOf, {
  List<CashGroup> cash = const [],
  Set<String> cardIds = const {},
}) {
  var cameIn = 0, spent = 0, lent = 0, cost = 0;
  final grouped = <String>{};
  // a cancelled group is a "no": it only stops the suggestion
  for (final g in cash.where((x) => x.state != 'cancelled')) {
    grouped
      ..addAll(g.chargeIds)
      ..addAll(g.arrivalIds);
    if (dayOf(g.chargedAt) == day) cost += cashCharged(g, txs) - cashTarget(g, txs);
  }
  for (final t in txs) {
    if (dayOf(t.occurredAt) != day || t.accountId == null || t.toAccountId != null) continue;
    if (t.id.isNotEmpty && grouped.contains(t.id)) continue;
    if (t.direction == 'credit') {
      cameIn += t.amountMinor;
    } else if (t.iouId != null) {
      lent += t.amountMinor;
    } else if (cardIds.contains(t.accountId) && isCostOfDebt(t.merchant ?? '')) {
      cost += t.amountMinor;
    } else {
      spent += t.amountMinor;
    }
  }
  return (cameIn: cameIn, spent: spent, lent: lent, cost: cost);
}

/// The day as it stood at its end (`asOf`, the last moment of `day` the person's time).
DayFigures dayFigures({
  required List<StandingAccount> accounts,
  List<Pool> pools = const [],
  List<BalancePoint> points = const [],
  required List<StandingTx> txs,
  List<StablePart> stable = const [],
  List<ExpectedMoney> expected = const [],
  List<CashGroup> cash = const [],
  required String asOf,
  required String day,
  required String Function(String) dayOf,
}) {
  final s = standing(
    accounts: accounts,
    pools: pools,
    points: points,
    txs: txs,
    stable: stable,
    expected: expected,
    cash: cash,
    asOf: asOf,
    day: day,
  );
  final m = dayMoves(
    txs,
    day,
    dayOf,
    cash: cash,
    cardIds: {
      for (final a in accounts)
        if (a.kind == 'card') a.id,
    },
  );
  return DayFigures(
    day: day,
    inHandMinor: s.inHandMinor,
    myMoneyMinor: s.myMoneyMinor,
    onCardsMinor: s.onCardsMinor,
    stableDebtMinor: s.stableDebtMinor,
    expectedMinor: s.expectedMinor,
    loansMinor: s.loansMinor,
    accounts: [
      for (final a in s.accounts)
        DayAccount(
          id: a.id,
          name: a.name,
          side: a.side,
          nowMinor: a.nowMinor,
          source: a.known?.source,
          at: a.known?.at,
        ),
    ],
    stable: s.stable,
    cameInMinor: m.cameIn,
    spentMinor: m.spent,
    lentMinor: m.lent,
    costMinor: m.cost,
    notExplainedMinor: s.notExplained.where((n) => dayOf(n.at) == day).fold(0, (a, n) => a + n.amountMinor),
  );
}

class WhyChanged {
  const WhyChanged({
    required this.fromMinor,
    required this.toMinor,
    required this.changeMinor,
    required this.cameInMinor,
    required this.spentMinor,
    required this.costMinor,
    required this.lentMinor,
    required this.stableChangeMinor,
    required this.notExplainedMinor,
  });
  final int fromMinor;
  final int toMinor;
  final int changeMinor;
  final int cameInMinor;
  final int spentMinor;
  final int costMinor;
  final int lentMinor;
  final int stableChangeMinor;

  /// the rest, so the sum is always exact
  final int notExplainedMinor;
}

/// Why In hand changed from the end of `from` to the end of `to`; `between` are the days after `from` up to `to`.
WhyChanged whyChanged(DayFigures from, DayFigures to, List<DayFigures> between) {
  int sum(int Function(DayFigures) k) => between.fold(0, (s, d) => s + k(d));
  final change = to.inHandMinor - from.inHandMinor;
  final cameIn = sum((d) => d.cameInMinor);
  final spent = sum((d) => d.spentMinor);
  final cost = sum((d) => d.costMinor);
  final lent = sum((d) => d.lentMinor);
  final stableChange = to.stableDebtMinor - from.stableDebtMinor;
  return WhyChanged(
    fromMinor: from.inHandMinor,
    toMinor: to.inHandMinor,
    changeMinor: change,
    cameInMinor: cameIn,
    spentMinor: spent,
    costMinor: cost,
    lentMinor: lent,
    stableChangeMinor: stableChange,
    notExplainedMinor: change - (cameIn - spent - cost - lent + stableChange),
  );
}

class Unusual {
  const Unusual(this.kind, this.text, [this.txId]);

  /// not-explained, big-payment or twice
  final String kind;
  final String text;
  final String? txId;
}

String _rupees(num m) => formatMoney((m.abs() / 100).round() * 100);
double _median(List<int> xs) {
  final s = [...xs]..sort();
  final m = s.length ~/ 2;
  return s.length.isOdd ? s[m].toDouble() : (s[m - 1] + s[m]) / 2;
}

/// What was unusual about a day, by rules, each with its reason: more than ₹500 not explained; a payment three times
/// the usual at that payee (at least 3 earlier ones); the same amount at the same payee twice in 10 minutes.
List<Unusual> unusual(DayFigures figures, List<StandingTx> txs, String Function(String) dayOf) {
  final out = <Unusual>[];
  final ne = figures.notExplainedMinor;
  if (ne.abs() > 50000) {
    out.add(Unusual('not-explained', '${_rupees(ne)} ${ne > 0 ? 'more' : 'less'} than the payments explain'));
  }
  String key(StandingTx t) => (t.merchant ?? '').trim().toLowerCase();
  final day =
      txs.where((t) => dayOf(t.occurredAt) == figures.day && t.direction != 'credit' && key(t).isNotEmpty).toList()
        ..sort((a, b) => a.occurredAt.compareTo(b.occurredAt));
  for (final t in day) {
    final before = [
      for (final x in txs)
        if (x.direction != 'credit' &&
            key(x) == key(t) &&
            dayOf(x.occurredAt).compareTo(figures.day) < 0 &&
            x.amountMinor > 0)
          x.amountMinor,
    ];
    if (before.length >= 3 && t.amountMinor >= 3 * _median(before)) {
      final usual = _median(before);
      out.add(
        Unusual(
          'big-payment',
          '${_rupees(t.amountMinor)} at ${t.merchant}, about ${(t.amountMinor / usual).round()} times the usual '
              '${_rupees(usual)}',
          t.id,
        ),
      );
    }
  }
  for (var i = 1; i < day.length; i++) {
    final a = day[i - 1], b = day[i];
    if (key(a) == key(b) &&
        a.amountMinor == b.amountMinor &&
        DateTime.parse(b.occurredAt).difference(DateTime.parse(a.occurredAt)).inMinutes <= 10) {
      out.add(Unusual('twice', '${_rupees(b.amountMinor)} at ${b.merchant} twice within 10 minutes', b.id));
    }
  }
  return out;
}
