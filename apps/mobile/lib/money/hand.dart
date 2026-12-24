import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/state.dart' show clockProvider;
import 'money.dart';
import 'standing.dart';
import 'days.dart' show dayMoves;

/// What's in my hand (spec 0014) — the same rules as `packages/money/src/hand.ts`, tested on the same case.
/// An account's balance is what you last told ORVYN; payments on it after that move it. Cards and loans hold what
/// you owe. Debts: owed to you counts when sure; what you owe always counts against you.

class AccountNow {
  AccountNow(this.account, this.nowMinor, this.movedMinor, this.availableMinor);
  final AccountItem account;

  /// in it (bank, cash …) or owed on it (card, loan); null = never told
  final int? nowMinor;
  final int movedMinor;
  final int? availableMinor;
}

class Hand {
  Hand({
    required this.accounts,
    required this.cashMinor,
    required this.duesMinor,
    required this.owedToMeSureMinor,
    required this.owedToMeMaybeMinor,
    required this.iOweMinor,
    required this.cardAvailableMinor,
  });
  final List<AccountNow> accounts;
  final int cashMinor;
  final int duesMinor;
  final int owedToMeSureMinor;
  final int owedToMeMaybeMinor;
  final int iOweMinor;
  final int cardAvailableMinor;

  /// yours now: cash − dues − what you owe + what will surely come
  int get inHandMinor => cashMinor - duesMinor - iOweMinor + owedToMeSureMinor;

  /// the hard floor: without what is still to come
  int get inHandTodayMinor => cashMinor - duesMinor - iOweMinor;
  List<AccountItem> get unknown => [
    for (final a in accounts)
      if (a.nowMinor == null) a.account,
  ];
  bool get anyKnown => accounts.any((a) => a.nowMinor != null);
}

List<AccountNow> accountsNow(List<AccountItem> accounts, List<TxItem> txs) => [
  for (final a in accounts.where((a) => !a.archived))
    () {
      final base = a.balanceMinor;
      if (base == null) return AccountNow(a, null, 0, null);
      final since = a.balanceAt ?? DateTime.fromMillisecondsSinceEpoch(0);
      var moved = 0;
      for (final t in txs) {
        if (!t.occurredAt.isAfter(since)) continue;
        if (t.accountId == a.id) moved += t.credit ? t.amountMinor : -t.amountMinor;
        if (t.toAccountId == a.id && !t.credit) moved += t.amountMinor;
      }
      final now = a.owed ? base - moved : base + moved;
      final limit = a.creditLimitMinor;
      return AccountNow(a, now, moved, a.kind == 'card' && limit != null ? (limit - now).clamp(0, limit) : null);
    }(),
];

Hand handOf(List<AccountItem> accounts, List<TxItem> txs, List<IouItem> ious) {
  final now = accountsNow(accounts, txs);
  var cash = 0, dues = 0, available = 0, sure = 0, maybe = 0, owe = 0;
  for (final a in now) {
    final v = a.nowMinor;
    if (v == null) continue;
    if (a.account.owed) {
      dues += v;
    } else {
      cash += v;
    }
    available += a.availableMinor ?? 0;
  }
  for (final d in ious.where((d) => d.open)) {
    if (!d.owedToMe) {
      owe += d.leftMinor;
    } else if (d.sure) {
      sure += d.leftMinor;
    } else {
      maybe += d.leftMinor;
    }
  }
  return Hand(
    accounts: now,
    cashMinor: cash,
    duesMinor: dues,
    owedToMeSureMinor: sure,
    owedToMeMaybeMinor: maybe,
    iOweMinor: owe,
    cardAvailableMinor: available,
  );
}

/// The phone's local data that In hand is worked out from (spec 0034 §1).
class StandingData {
  const StandingData(
    this.accounts,
    this.txs,
    this.pools,
    this.points,
    this.stable,
    this.expected, [
    this.groups = const [],
    this.people = const [],
  ]);

  /// money with people (spec 0035 §3): each person's balance, and whether it's sure to come back
  final List<({int balanceMinor, bool sure, bool archived})> people;
  final List<AccountItem> accounts;
  final List<TxItem> txs;
  final List<MoneyRow> pools;
  final List<MoneyRow> points;
  final List<MoneyRow> stable;
  final List<MoneyRow> expected;

  /// cash taken from cards (spec 0034 §5)
  final List<MoneyRow> groups;

  /// What payments did to In hand on each day from `from` to `to` (YYYY-MM-DD, both kept), summed: came in, spent,
  /// cost of debt, lent. Moves between my own accounts are zero (spec 0034 §1).
  ({int cameIn, int spent, int cost, int lent}) movesBetween(String from, String to, String Function(String) dayOf) {
    final txs = [
      for (final t in this.txs)
        if (t.data['occurredAt'] is String) StandingTx.fromJson({...t.data, 'id': t.id}),
    ];
    final cash = [
      for (final g in groups)
        if (g.data['chargedAt'] is String) CashGroup.fromJson(g.json),
    ];
    final cardIds = {
      for (final a in accounts)
        if (a.data['kind'] == 'card') a.id,
    };
    var cameIn = 0, spent = 0, cost = 0, lent = 0;
    final days = <String>{
      for (final t in txs)
        if (dayOf(t.occurredAt).compareTo(from) >= 0 && dayOf(t.occurredAt).compareTo(to) <= 0) dayOf(t.occurredAt),
      for (final g in cash)
        if (dayOf(g.chargedAt).compareTo(from) >= 0 && dayOf(g.chargedAt).compareTo(to) <= 0) dayOf(g.chargedAt),
    };
    for (final d in days) {
      final m = dayMoves(txs, d, dayOf, cash: cash, cardIds: cardIds);
      cameIn += m.cameIn;
      spent += m.spent;
      cost += m.cost;
      lent += m.lent;
    }
    return (cameIn: cameIn, spent: spent, cost: cost, lent: lent);
  }

  /// `extra`: figures being typed in Check balances
  Standing at(DateTime now, [List<BalancePoint> extra = const []]) => standing(
    asOf: now.toUtc().toIso8601String(),
    day:
        '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}',
    accounts: [
      for (final a in accounts) StandingAccount.fromJson({...a.data, 'id': a.id}),
    ],
    pools: [for (final p in pools) Pool.fromJson(p.json)],
    points: [for (final p in points) BalancePoint.fromJson(p.json), ...extra],
    txs: [
      for (final t in txs)
        if (t.data['occurredAt'] is String) StandingTx.fromJson({...t.data, 'id': t.id}),
    ],
    stable: [for (final s in stable) StablePart.fromJson(s.json)],
    expected: [for (final e in expected) ExpectedMoney.fromJson(e.json)],
    cash: [
      for (final g in groups)
        if (g.data['chargedAt'] is String) CashGroup.fromJson(g.json),
    ],
    people: people,
  );
}

final standingDataProvider = Provider<StandingData>(
  (ref) => StandingData(
    ref.watch(accountsProvider).value ?? const [],
    ref.watch(transactionsProvider).value ?? const [],
    ref.watch(poolsProvider).value ?? const [],
    ref.watch(pointsProvider).value ?? const [],
    ref.watch(stableProvider).value ?? const [],
    ref.watch(expectedProvider).value ?? const [],
    ref.watch(groupsProvider).value ?? const [],
    [
      for (final b in ref.watch(peopleBalancesProvider))
        (
          balanceMinor: b.balanceMinor,
          sure: b.person.data['sure'] != false,
          archived: b.person.data['archived'] == true,
        ),
    ],
  ),
);

/// Where my money stands now (spec 0034 §1), as on the web. The clock is read when it's worked out, so a figure just
/// saved is never in the future.
final standingProvider = Provider<Standing>((ref) => ref.watch(standingDataProvider).at(ref.read(clockProvider)()));

final handProvider = Provider<Hand>((ref) {
  final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
  final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
  final ious = ref.watch(iousProvider).value ?? const <IouItem>[];
  return handOf(accounts, txs, ious);
});

/// Net per person across open debts: + they owe you, − you owe them. Biggest first.
class PersonBalance {
  PersonBalance(this.person);
  final String person;
  int netMinor = 0;
  final debts = <IouItem>[];
  String? nextDue;
}

List<PersonBalance> peopleBalances(List<IouItem> ious) {
  final by = <String, PersonBalance>{};
  for (final d in ious.where((d) => d.open)) {
    final p = by.putIfAbsent(d.person.trim().toLowerCase(), () => PersonBalance(d.person.trim()));
    p.netMinor += d.owedToMe ? d.leftMinor : -d.leftMinor;
    p.debts.add(d);
    final due = d.dueDate;
    if (due != null && (p.nextDue == null || due.compareTo(p.nextDue!) < 0)) p.nextDue = due;
  }
  return by.values.toList()..sort((a, b) => b.netMinor.abs().compareTo(a.netMinor.abs()));
}
