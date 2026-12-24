/// Where my money stands (spec 0034 §1, §3, §4, §6): In hand = My money + Stable debt − On cards.
///
/// The same rules as `packages/money/src/standing.ts`, held to the same fixtures (`fixtures/standing.json`):
/// balance points (newest wins; about the same time: statement, person, SMS, mail), shared limits, borrowed cards
/// (only my part, only from me), what payments don't explain, stable debt by day, expected money (never in hand).
library;

import 'accounts.dart';

const staleDays = 3;
const _sameMomentMs = 60 * 60 * 1000;
const _rank = {'statement': 0, 'person': 1, 'sheet': 1, 'sms': 2, 'mail': 3};
int _rankOf(String s) => _rank[s] ?? 4;
int _ms(String iso) => DateTime.parse(iso).millisecondsSinceEpoch;

class BalancePoint {
  const BalancePoint({
    this.accountId,
    this.poolId,
    required this.at,
    required this.kind,
    required this.amountMinor,
    required this.source,
  });
  factory BalancePoint.fromJson(Map<String, dynamic> m) => BalancePoint(
    accountId: m['accountId'] as String?,
    poolId: m['poolId'] as String?,
    at: m['at'] as String,
    kind: m['kind'] == 'free' ? 'free' : 'balance',
    amountMinor: (m['amountMinor'] as num).toInt(),
    source: m['source'] as String? ?? 'person',
  );
  final String? accountId;
  final String? poolId;
  final String at;

  /// 'balance': money in it (a bank) or used on it (a card, a pool); 'free': limit still free
  final String kind;
  final int amountMinor;
  final String source;
}

class StandingAccount {
  const StandingAccount({
    required this.id,
    required this.name,
    required this.kind,
    this.poolId,
    this.holder,
    this.creditLimitMinor,
    this.balanceMinor,
    this.balanceAt,
    this.archived = false,
  });
  factory StandingAccount.fromJson(Map<String, dynamic> m) => StandingAccount(
    id: m['id'] as String,
    name: m['name'] as String? ?? '',
    kind: m['kind'] as String? ?? 'bank',
    poolId: m['poolId'] as String?,
    holder: m['holder'] as String?,
    creditLimitMinor: (m['creditLimitMinor'] as num?)?.toInt(),
    balanceMinor: (m['balanceMinor'] as num?)?.toInt(),
    balanceAt: m['balanceAt'] as String?,
    archived: m['archived'] == true,
  );
  final String id;
  final String name;
  final String kind;
  final String? poolId;

  /// a borrowed card: whose it is; null = mine
  final String? holder;
  final int? creditLimitMinor;

  /// the old single balance (spec 0014), read as a point the person gave
  final int? balanceMinor;
  final String? balanceAt;
  final bool archived;
}

class Pool {
  const Pool({required this.id, required this.name, required this.limitMinor});
  factory Pool.fromJson(Map<String, dynamic> m) => Pool(
    id: m['id'] as String,
    name: m['name'] as String? ?? '',
    limitMinor: (m['limitMinor'] as num?)?.toInt() ?? 0,
  );
  final String id;
  final String name;
  final int limitMinor;
}

class StandingTx {
  const StandingTx({
    required this.amountMinor,
    required this.direction,
    required this.occurredAt,
    this.accountId,
    this.toAccountId,
    this.id = '',
    this.merchant,
    this.iouId,
  });
  factory StandingTx.fromJson(Map<String, dynamic> m) => StandingTx(
    id: m['id'] as String? ?? '',
    merchant: m['merchant'] as String?,
    iouId: m['iouId'] as String?,
    amountMinor: (m['amountMinor'] as num).toInt(),
    direction: m['direction'] as String? ?? 'debit',
    occurredAt: m['occurredAt'] as String,
    accountId: m['accountId'] as String?,
    toAccountId: m['toAccountId'] as String?,
  );
  final int amountMinor;
  final String direction;
  final String occurredAt;
  final String? accountId;
  final String? toAccountId;

  /// for the days (spec 0034 §8): which payment, its payee, and whether it was lent
  final String id;
  final String? merchant;
  final String? iouId;
}

class StablePart {
  const StablePart({required this.key, required this.name, required this.amountMinor, required this.from});
  factory StablePart.fromJson(Map<String, dynamic> m) => StablePart(
    key: m['key'] as String,
    name: m['name'] as String? ?? '',
    amountMinor: (m['amountMinor'] as num).toInt(),
    from: m['from'] as String,
  );
  final String key;
  final String name;
  final int amountMinor;

  /// YYYY-MM-DD the amount holds from
  final String from;
}

class ExpectedMoney {
  const ExpectedMoney({required this.id, required this.name, required this.amountMinor, this.by, this.doneAt});
  factory ExpectedMoney.fromJson(Map<String, dynamic> m) => ExpectedMoney(
    id: m['id'] as String,
    name: m['name'] as String? ?? '',
    amountMinor: (m['amountMinor'] as num).toInt(),
    by: m['by'] as String?,
    doneAt: m['doneAt'] as String?,
  );
  final String id;
  final String name;
  final int amountMinor;
  final String? by;
  final String? doneAt;
}

/// Cash taken from a card (spec 0034 §5): the card charges, what should arrive, and what did.
class CashGroup {
  const CashGroup({
    required this.id,
    required this.chargeIds,
    required this.arrivalIds,
    required this.chargedAt,
    required this.expectedMinor,
    required this.state,
  });
  factory CashGroup.fromJson(Map<String, dynamic> m) => CashGroup(
    id: m['id'] as String,
    chargeIds: [for (final x in (m['chargeIds'] as List? ?? const [])) x as String],
    arrivalIds: [for (final x in (m['arrivalIds'] as List? ?? const [])) x as String],
    chargedAt: m['chargedAt'] as String,
    expectedMinor: (m['expectedMinor'] as num? ?? 0).toInt(),
    state: m['state'] as String? ?? 'on_the_way',
  );
  final String id;
  final List<String> chargeIds;
  final List<String> arrivalIds;
  final String chargedAt;
  final int expectedMinor;
  final String state;
}

/// What a cash group should end up as in the bank: what arrived once it's over, what's expected before.
int cashTarget(CashGroup g, List<StandingTx> txs) {
  if (g.state == 'cancelled') return 0;
  if (g.state != 'arrived') return g.expectedMinor;
  return txs.where((t) => g.arrivalIds.contains(t.id)).fold(0, (s, t) => s + t.amountMinor);
}

/// What a cash group charged the cards.
int cashCharged(CashGroup g, List<StandingTx> txs) => txs
    .where((t) => g.chargeIds.contains(t.id))
    .fold(0, (s, t) => s + (t.direction == 'credit' ? -t.amountMinor : t.amountMinor));

/// Money on its way to a bank at a moment: each group's target less what had arrived by then.
List<({String id, int amountMinor, String since})> onTheWayAt(
  List<CashGroup> groups,
  List<StandingTx> txs,
  String asOf,
) {
  final at = _ms(asOf);
  final out = <({String id, int amountMinor, String since})>[];
  for (final g in groups) {
    if (g.state == 'cancelled' || _ms(g.chargedAt) > at) continue;
    final arrived = txs
        .where((t) => g.arrivalIds.contains(t.id) && _ms(t.occurredAt) <= at)
        .fold(0, (s, t) => s + t.amountMinor);
    final left = cashTarget(g, txs) - arrived;
    if (left > 0) out.add((id: g.id, amountMinor: left, since: g.chargedAt));
  }
  return out;
}

class Known {
  const Known(this.source, this.at);
  final String source;
  final String at;
}

class AccountStanding {
  AccountStanding({
    required this.id,
    required this.name,
    required this.kind,
    required this.side,
    required this.nowMinor,
    required this.movedMinor,
    required this.known,
    required this.stale,
    required this.limitMinor,
    required this.freeMinor,
    required this.poolId,
    required this.borrowed,
  });
  final String id;
  final String name;
  final String kind;

  /// 'mine': money I have; 'card': used on a card; 'loan': owed on a loan (not part of In hand)
  final String side;
  final int? nowMinor;
  final int movedMinor;
  final Known? known;
  final bool stale;
  final int? limitMinor;
  int? freeMinor;
  final String? poolId;
  final String? borrowed;
}

class PoolStanding {
  const PoolStanding({
    required this.id,
    required this.name,
    required this.limitMinor,
    required this.usedMinor,
    required this.freeMinor,
    required this.unplacedMinor,
    required this.known,
    required this.stale,
    required this.cards,
  });
  final String id;
  final String name;
  final int limitMinor;
  final int? usedMinor;
  final int? freeMinor;
  final int unplacedMinor;
  final Known? known;
  final bool stale;
  final List<String> cards;
}

class NotExplained {
  const NotExplained(this.id, this.at, this.amountMinor);
  final String id;
  final String at;

  /// + more than the payments explain, − less
  final int amountMinor;
}

class StableNow {
  const StableNow(this.key, this.name, this.amountMinor);
  final String key;
  final String name;
  final int amountMinor;
}

class Standing {
  const Standing({
    required this.myMoneyMinor,
    required this.onCardsMinor,
    required this.stableDebtMinor,
    required this.expectedMinor,
    required this.loansMinor,
    required this.accounts,
    required this.pools,
    required this.stable,
    required this.expected,
    required this.notExplained,
    required this.unknown,
    required this.anyKnown,
    this.onTheWay = const [],
    this.withPeopleMinor = 0,
    this.withPeopleMaybeMinor = 0,
    this.holdForOthersMinor = 0,
  });
  final int myMoneyMinor;

  /// money with people (spec 0035 §3): what sure people hold of mine (in In hand), what unsure ones hold (after
  /// what's coming), and what I hold of others' (against In hand)
  final int withPeopleMinor;
  final int withPeopleMaybeMinor;
  final int holdForOthersMinor;

  /// cash from a card not yet in the bank; part of My money
  final List<({String id, int amountMinor, String since})> onTheWay;
  int get onTheWayMinor => onTheWay.fold(0, (s, w) => s + w.amountMinor);
  final int onCardsMinor;
  final int stableDebtMinor;
  final int expectedMinor;
  final int loansMinor;
  final List<AccountStanding> accounts;
  final List<PoolStanding> pools;
  final List<StableNow> stable;
  final List<ExpectedMoney> expected;
  final List<NotExplained> notExplained;
  final List<String> unknown;
  final bool anyKnown;

  int get inHandMinor => myMoneyMinor + withPeopleMinor + stableDebtMinor - onCardsMinor - holdForOthersMinor;
  bool get short => inHandMinor < 0;
  int get afterExpectedMinor => inHandMinor + expectedMinor + withPeopleMaybeMinor;
  int get allClearedMinor => myMoneyMinor - onCardsMinor;
}

/// The point a figure is known from: the newest, and among points at about that moment the surest source.
BalancePoint? anchorOf(List<BalancePoint> points, [String? asOf]) {
  final until = asOf == null ? null : _ms(asOf);
  final ok = [
    for (final p in points)
      if (until == null || _ms(p.at) <= until) p,
  ];
  if (ok.isEmpty) return null;
  final newest = ok.map((p) => _ms(p.at)).reduce((a, b) => a > b ? a : b);
  final near =
      [
        for (final p in ok)
          if (_ms(p.at) >= newest - _sameMomentMs) p,
      ]..sort((a, b) {
        final r = _rankOf(a.source) - _rankOf(b.source);
        return r != 0 ? r : _ms(b.at) - _ms(a.at);
      });
  return near.first;
}

/// What payments did to an account between two times (exclusive, inclusive): + money in, − money out.
int movedOn(String id, List<StandingTx> txs, int afterMs, [int? untilMs]) {
  var moved = 0;
  for (final t in txs) {
    final at = _ms(t.occurredAt);
    if (at <= afterMs || (untilMs != null && at > untilMs)) continue;
    if (t.accountId == id) moved += t.direction == 'credit' ? t.amountMinor : -t.amountMinor;
    if (t.toAccountId == id && t.direction != 'credit') moved += t.amountMinor;
  }
  return moved;
}

String _sideOf(StandingAccount a) => a.kind == 'card' ? 'card' : (a.kind == 'loan' ? 'loan' : 'mine');

List<BalancePoint> _pointsOf(StandingAccount a, List<BalancePoint> points) {
  final own = [
    for (final p in points)
      if (p.accountId == a.id && p.poolId == null) p,
  ];
  final usable = a.holder != null
      ? [
          for (final p in own)
            if (p.source == 'person') p,
        ]
      : own;
  if (a.balanceMinor != null) {
    usable.add(
      BalancePoint(
        accountId: a.id,
        at: a.balanceAt ?? '1970-01-01T00:00:00.000Z',
        kind: 'balance',
        amountMinor: a.balanceMinor!,
        source: 'person',
      ),
    );
  }
  return usable;
}

int? _valueOf(BalancePoint p, int? limit) =>
    p.kind == 'balance' ? p.amountMinor : (limit == null ? null : limit - p.amountMinor);

({int? nowMinor, int movedMinor, Known? known, bool stale}) _figure(
  List<BalancePoint> points,
  int? limit,
  int Function(int after, [int? until]) move,
  bool owed,
  String asOf,
  void Function(String at, int amountMinor) explain,
) {
  final asOfMs = _ms(asOf);
  final sorted = [
    for (final p in points)
      if (_valueOf(p, limit) != null && _ms(p.at) <= asOfMs) p,
  ]..sort((a, b) => _ms(a.at) - _ms(b.at));
  BalancePoint? prev;
  for (final p in sorted) {
    final apart = prev == null || _ms(p.at) - _ms(prev.at) > _sameMomentMs;
    // two rows of the old spreadsheet: the payments between them were never captured, so nothing to explain
    final fromSheet = prev?.source == 'sheet' && p.source == 'sheet';
    if (prev != null && apart && !fromSheet) {
      final moved = move(_ms(prev.at), _ms(p.at));
      final expected = _valueOf(prev, limit)! + (owed ? -moved : moved);
      final diff = _valueOf(p, limit)! - expected;
      if (diff != 0) explain(p.at, owed ? -diff : diff);
    }
    if (apart || identical(anchorOf([prev, p]), p)) prev = p;
  }
  final anchor = anchorOf(sorted, asOf);
  if (anchor == null) return (nowMinor: null, movedMinor: 0, known: null, stale: true);
  final moved = move(_ms(anchor.at), asOfMs);
  final base = _valueOf(anchor, limit)!;
  return (
    nowMinor: owed ? base - moved : base + moved,
    movedMinor: moved,
    known: Known(anchor.source, anchor.at),
    stale: asOfMs - _ms(anchor.at) > staleDays * 86400000,
  );
}

/// Each stable part's amount on a day (YYYY-MM-DD): its newest change on or before it. Parts at 0 are gone.
List<StableNow> stableOn(List<StablePart> parts, String day) {
  final by = <String, StablePart>{};
  for (final p in parts) {
    if (p.from.compareTo(day) > 0) continue;
    final had = by[p.key];
    if (had == null || p.from.compareTo(had.from) >= 0) by[p.key] = p;
  }
  return [
    for (final p in by.values)
      if (p.amountMinor > 0) StableNow(p.key, p.name, p.amountMinor),
  ]..sort((a, b) => a.amountMinor != b.amountMinor ? b.amountMinor - a.amountMinor : a.name.compareTo(b.name));
}

Standing standing({
  required List<StandingAccount> accounts,
  List<Pool> pools = const [],
  List<BalancePoint> points = const [],
  required List<StandingTx> txs,
  List<StablePart> stable = const [],
  List<ExpectedMoney> expected = const [],
  List<CashGroup> cash = const [],
  List<({int balanceMinor, bool sure, bool archived})> people = const [],
  required String asOf,

  /// the person's own day at that moment (YYYY-MM-DD), for stable debt; the UTC day when not given
  String? day,
}) {
  final live = [
    for (final a in accounts)
      if (!a.archived) a,
  ];
  final notExplained = <NotExplained>[];
  final out = <AccountStanding>[];
  for (final a in live) {
    final side = _sideOf(a);
    final owed = side != 'mine';
    final inPool = a.kind == 'card' && a.poolId != null ? pools.where((p) => p.id == a.poolId).firstOrNull : null;
    final limit = a.kind == 'card' ? (inPool != null ? null : a.creditLimitMinor) : null;
    final f = _figure(
      _pointsOf(a, points),
      limit,
      (after, [until]) => movedOn(a.id, txs, after, until),
      owed,
      asOf,
      (at, amount) => notExplained.add(NotExplained(a.id, at, amount)),
    );
    out.add(
      AccountStanding(
        id: a.id,
        name: a.name,
        kind: a.kind,
        side: side,
        nowMinor: f.nowMinor,
        movedMinor: f.movedMinor,
        known: f.known,
        stale: f.stale,
        limitMinor: inPool?.limitMinor ?? limit,
        freeMinor: limit != null && f.nowMinor != null ? limit - f.nowMinor! : null,
        poolId: inPool?.id,
        borrowed: a.holder,
      ),
    );
  }
  final poolsOut = <PoolStanding>[];
  for (final pool in pools) {
    final cards = [
      for (final a in live)
        if (a.kind == 'card' && a.poolId == pool.id && a.holder == null) a.id,
    ];
    final f = _figure(
      [
        for (final p in points)
          if (p.poolId == pool.id) p,
      ],
      pool.limitMinor,
      (after, [until]) => cards.fold(0, (s, id) => s + movedOn(id, txs, after, until)),
      true,
      asOf,
      (at, amount) => notExplained.add(NotExplained(pool.id, at, amount)),
    );
    final placed = out
        .where((a) => cards.contains(a.id))
        .fold(0, (s, a) => s + ((a.nowMinor ?? 0) > 0 ? a.nowMinor! : 0));
    poolsOut.add(
      PoolStanding(
        id: pool.id,
        name: pool.name,
        limitMinor: pool.limitMinor,
        usedMinor: f.nowMinor,
        freeMinor: f.nowMinor == null ? null : pool.limitMinor - f.nowMinor!,
        unplacedMinor: f.nowMinor == null ? 0 : (f.nowMinor! - placed > 0 ? f.nowMinor! - placed : 0),
        known: f.known,
        stale: f.stale,
        cards: cards,
      ),
    );
  }
  for (final pool in poolsOut) {
    for (final a in out) {
      if (pool.cards.contains(a.id)) a.freeMinor = pool.freeMinor;
    }
  }
  var mine = 0;
  var onCards = 0;
  var loans = 0;
  for (final a in out) {
    final n = a.nowMinor;
    if (n == null) continue;
    if (a.side == 'mine') {
      mine += n;
    } else if (a.side == 'loan') {
      loans += n;
    } else if (a.poolId == null) {
      onCards += n;
    }
  }
  for (final pool in poolsOut) {
    final cardsUsed = out.where((a) => pool.cards.contains(a.id)).fold(0, (s, a) => s + (a.nowMinor ?? 0));
    final used = pool.usedMinor;
    onCards += used == null ? cardsUsed : (used > cardsUsed ? used : cardsUsed);
  }
  final way = onTheWayAt(cash, txs, asOf);
  mine += way.fold(0, (s, w) => s + w.amountMinor);
  final st = stableOn(stable, day ?? asOf.substring(0, 10));
  final open = [
    for (final e in expected)
      if (e.doneAt == null) e,
  ];
  notExplained.sort((a, b) => b.at.compareTo(a.at));
  var withPeople = 0, withPeopleMaybe = 0, holdForOthers = 0;
  for (final p in people) {
    if (p.archived && p.balanceMinor == 0) continue;
    if (p.balanceMinor < 0) {
      holdForOthers -= p.balanceMinor;
    } else if (p.sure) {
      withPeople += p.balanceMinor;
    } else {
      withPeopleMaybe += p.balanceMinor;
    }
  }
  return Standing(
    withPeopleMinor: withPeople,
    withPeopleMaybeMinor: withPeopleMaybe,
    holdForOthersMinor: holdForOthers,
    myMoneyMinor: mine,
    onCardsMinor: onCards,
    stableDebtMinor: st.fold(0, (s, p) => s + p.amountMinor),
    expectedMinor: open.fold(0, (s, e) => s + e.amountMinor),
    loansMinor: loans,
    accounts: out,
    pools: poolsOut,
    stable: st,
    expected: open,
    notExplained: notExplained,
    onTheWay: way,
    unknown: [
      for (final a in out)
        if (a.nowMinor == null && a.poolId == null) a.name,
      for (final p in poolsOut)
        if (p.usedMinor == null && !p.cards.any((id) => out.firstWhere((a) => a.id == id).nowMinor != null)) p.name,
    ],
    anyKnown:
        way.isNotEmpty ||
        out.any((a) => a.nowMinor != null) ||
        poolsOut.any((p) => p.usedMinor != null) ||
        st.isNotEmpty,
  );
}

const _amount = r'(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)';
const _between =
    r'(?:\s+(?:in|of|for|on)\s+(?:your\s+)?(?:a\/?c\.?|account|card)(?:\s*no\.?)?(?:\s*[x*]*\d{3,6})?)?'
    r'[\s:.\-]*(?:is\s*|of\s*)?(?:now\s*)?';
final _free = RegExp(
  r'\b(?:avl\.?|avail(?:able)?)\.?\s*(?:cr(?:edit)?\.?\s*)?(?:lmt|limit)\b' + _between + _amount,
  caseSensitive: false,
);
final _bal = RegExp(
  r'\b(?:(?:avl|avail(?:able)?|clr|clear|closing)\.?\s*)?bal(?:ance)?\b\.?' + _between + _amount,
  caseSensitive: false,
);
final _overdrawn = RegExp(r'^\s*dr\b', caseSensitive: false);

/// The figure a bank message prints after a payment, or on its own: an account's balance, or a card's free limit.
/// Only the figure is read; the message stays on the phone (ADR-0012).
({String kind, int amountMinor})? readBalance(String text) {
  int toMinor(String v) => (double.parse(v.replaceAll(',', '')) * 100).round();
  final free = _free.firstMatch(text);
  if (free != null) return (kind: 'free', amountMinor: toMinor(free.group(1)!));
  final bal = _bal.firstMatch(text);
  if (bal == null) return null;
  final neg = _overdrawn.hasMatch(text.substring(bal.end));
  return (kind: 'balance', amountMinor: toMinor(bal.group(1)!) * (neg ? -1 : 1));
}

final _digits = RegExp(r'(?:a\/?c|account|card)\b[^\d\n]{0,20}?(?:[x*]+\s*)?(\d{3,6})\b', caseSensitive: false);

/// Which account a balance-only bank SMS is about ("Avl bal in A/c XX4417 is …"): its bank and digits, read the same
/// way as a payment's. Null when it names neither.
AccountHint? balanceHint(String text) {
  final bank = institutionOf(text);
  final digits = _digits.firstMatch(text)?.group(1);
  if (bank == null && digits == null) return null;
  final card = RegExp(r'\bcredit card\b|\bcard\b.*\b(?:lmt|limit)\b', caseSensitive: false).hasMatch(text);
  return AccountHint(institution: bank, last4: digits, kind: card ? 'card' : 'bank');
}
