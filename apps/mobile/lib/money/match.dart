import 'brain.dart' show merchantKey;

/// One payment, many sightings (spec 0027 §B), the Dart twin of `packages/money/src/match.ts`, tested against the
/// same fixtures (packages/money/fixtures/match.json). The bank SMS, the UPI app's notification, the alert mail, a
/// statement row, a recurring "add" and a hand-typed entry for the same payment end up as one row.
class Sighting2 {
  const Sighting2({
    required this.id,
    required this.source,
    required this.direction,
    required this.amountMinor,
    required this.occurredAt,
    this.refNo,
    this.dedupeKey,
    this.last4,
    this.merchant,
    this.title,
    this.seenIn = const [],
  });

  final String id;

  /// a TX_SOURCES value ('sms', 'notification', 'email', 'statement', 'recurring', 'manual', …)
  final String source;
  final String direction;
  final int amountMinor;
  final DateTime occurredAt;

  /// UPI / RRN / UTR reference
  final String? refNo;

  /// `ref:<refNo>` or an import key
  final String? dedupeKey;

  /// the account's last digits, when the sighting knows them
  final String? last4;
  final String? merchant;

  /// a recurring row's title
  final String? title;

  /// sources this row already absorbed
  final List<String> seenIn;

  factory Sighting2.fromJson(Map<String, dynamic> j) => Sighting2(
    id: j['id'] as String,
    source: j['source'] as String,
    direction: j['direction'] as String,
    amountMinor: (j['amountMinor'] as num).toInt(),
    occurredAt: DateTime.parse(j['occurredAt'] as String),
    refNo: j['refNo'] as String?,
    dedupeKey: j['dedupeKey'] as String?,
    last4: j['last4'] as String?,
    merchant: j['merchant'] as String?,
    title: j['title'] as String?,
    seenIn: [for (final s in (j['seenIn'] as List?) ?? const []) s as String],
  );
}

const _captured = {'sms', 'notification', 'email', 'statement'};
const _byHand = {'manual', 'drop', 'receipt', 'voice', 'assistant'};

String? _refOf(Sighting2 s) {
  final r = s.refNo?.trim() ?? '';
  if (r.isNotEmpty) return r;
  final k = s.dedupeKey;
  if (k != null && k.startsWith('ref:') && k.length > 4) return k.substring(4);
  return null;
}

/// How far apart in time two sightings of one payment can be, by the kinds of source; null = never the same.
Duration? matchWindow(String a, String b) {
  final pair = {a, b};
  if (pair.contains('recurring')) return const Duration(days: 3);
  if (pair.contains('statement')) return const Duration(hours: 36);
  if (pair.contains('email')) return const Duration(hours: 6);
  if ((_byHand.contains(a) && _captured.contains(b)) || (_byHand.contains(b) && _captured.contains(a))) {
    return const Duration(hours: 2);
  }
  if (pair.contains('sms') && pair.contains('notification')) return const Duration(minutes: 10);
  return null;
}

/// Loosely the same payee: one key holds the other, or they share a word of 3+ letters.
bool _looselySame(String a, String b) {
  final x = merchantKey(a);
  final y = merchantKey(b);
  if (x.isEmpty || y.isEmpty) return false;
  if (x.contains(y) || y.contains(x)) return true;
  final ws = x.split(' ').where((w) => w.length >= 3).toSet();
  return y.split(' ').any((w) => w.length >= 3 && ws.contains(w));
}

/// The id of the recorded payment this sighting is, or null. Same direction, then:
///  1. both have a reference: equal → the same; different → never;
///  2. the same amount (within 2 % against a recurring add), the same last 4 when both know it, and within the
///     window for the pair of sources (a recurring add also needs the payee to match loosely);
///  3. the closest in time wins; a row that already absorbed a sighting from this source is skipped.
String? matchPayment(Sighting2 candidate, Iterable<Sighting2> recent) {
  final cRef = _refOf(candidate);
  String? best;
  Duration? bestGap;
  for (final r in recent) {
    if (r.id == candidate.id || r.direction != candidate.direction) continue;
    final rRef = _refOf(r);
    if (cRef != null && rRef != null) {
      if (cRef == rRef) return r.id;
      continue;
    }
    if (candidate.dedupeKey != null && r.dedupeKey != null && candidate.dedupeKey == r.dedupeKey) return r.id;
    if ({r.source, ...r.seenIn}.contains(candidate.source)) continue;
    final recurring = candidate.source == 'recurring' || r.source == 'recurring';
    final amountOk = recurring
        ? (r.amountMinor - candidate.amountMinor).abs() <=
              (r.amountMinor > candidate.amountMinor ? r.amountMinor : candidate.amountMinor) * 0.02
        : r.amountMinor == candidate.amountMinor;
    if (!amountOk) continue;
    if (candidate.last4 != null && r.last4 != null && candidate.last4 != r.last4) continue;
    // the row carries the time of its first sighting, so its own source sets the window
    final window = matchWindow(candidate.source, r.source);
    if (window == null) continue;
    final gap = r.occurredAt.difference(candidate.occurredAt).abs();
    if (gap > window) continue;
    if (recurring) {
      List<String> names(Sighting2 s) => [
        for (final n in [s.merchant, s.title])
          if (n != null && n.trim().isNotEmpty) n,
      ];
      if (!names(candidate).any((a) => names(r).any((b) => _looselySame(a, b)))) continue;
    }
    if (bestGap == null || gap < bestGap) {
      best = r.id;
      bestGap = gap;
    }
  }
  return best;
}

/// What the recorded row gains from another sighting of it: the source in `seenIn`, and the reference, key, raw
/// merchant and account it lacked. A category or note is only filled on a row nobody has looked at yet — what the
/// person chose is never overwritten. Only changed fields are in the patch ({} = nothing to write). Both sides are
/// money.transaction fields (`source`, `seenIn`, `refNo`, `dedupeKey`, `rawMerchant`, `merchant`, `accountId`,
/// `categoryId`, `note`, `reviewed`).
Map<String, dynamic> mergeSighting(Map<String, dynamic> existing, Map<String, dynamic> candidate) {
  List<String> list(Object? v) => [for (final s in (v as List?) ?? const []) s as String];
  String? str(Map<String, dynamic> m, String k) {
    final v = m[k] as String?;
    return v == null || v.isEmpty ? null : v;
  }

  final patch = <String, dynamic>{};
  final before = list(existing['seenIn']);
  final had = before.isNotEmpty ? before : [existing['source'] as String];
  final seen = <String>{
    ...had,
    existing['source'] as String,
    ...list(candidate['seenIn']),
    candidate['source'] as String,
  }.toList();
  if (seen.length != before.length || seen.any((s) => !before.contains(s))) patch['seenIn'] = seen;
  for (final k in ['refNo', 'dedupeKey', 'rawMerchant', 'merchant', 'accountId']) {
    if (str(existing, k) == null && str(candidate, k) != null) patch[k] = candidate[k];
  }
  if (existing['reviewed'] != true) {
    for (final k in ['categoryId', 'note']) {
      if (str(existing, k) == null && str(candidate, k) != null) patch[k] = candidate[k];
    }
  }
  return patch;
}
