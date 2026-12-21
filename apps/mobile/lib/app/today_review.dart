import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'state.dart';
import 'today.dart';

/// Review (spec 0033 §6): how closed tasks ended. The server counts; the phone draws the numbers it last read.
enum Outcome {
  onTime('On time', 'done on time'),
  late('Late', 'done late'),
  skipped('Skipped', 'skipped');

  const Outcome(this.label, this.caption);
  final String label;
  final String caption;
}

class Tally {
  const Tally(this.onTime, this.late, this.skipped);
  factory Tally.of(Object? j) {
    final m = (j as Map?) ?? const {};
    int n(String k) => (m[k] as num?)?.toInt() ?? 0;
    return Tally(n('on_time'), n('late'), n('skipped'));
  }
  final int onTime;
  final int late;
  final int skipped;
  int get total => onTime + late + skipped;
  int operator [](Outcome o) => switch (o) {
    Outcome.onTime => onTime,
    Outcome.late => late,
    Outcome.skipped => skipped,
  };
}

int _i(Object? v) => (v as num?)?.toInt() ?? 0;
List<Map<String, dynamic>> _rows(Object? v) => [
  for (final x in (v as List?) ?? const []) (x as Map).cast<String, dynamic>(),
];

class RangeReview {
  RangeReview.of(Map<String, dynamic> j)
    : days = _i(j['days']),
      total = _i(j['total']),
      tally = Tally.of(j['tally']),
      pct = Tally.of(j['pct']),
      previousOnTime = (j['previousOnTime'] as num?)?.toInt(),
      skipsPerWeek = (j['skipsPerWeek'] as num?)?.toDouble() ?? 0,
      oneIn = (j['oneIn'] as num?)?.toInt(),
      longestRun = _i(j['longestRun']),
      perDay = [for (final d in _rows(j['perDay'])) (day: d['day'] as String, tally: Tally.of(d['tally']))],
      reasons = [for (final r in _rows(j['reasons'])) (reason: r['reason'] as String?, count: _i(r['count']))],
      projects = [
        for (final p in _rows(j['projects'])) (projectId: p['projectId'] as String?, tally: Tally.of(p['tally'])),
      ];
  final int days;
  final int total;
  final Tally tally;
  final Tally pct;
  final int? previousOnTime;
  final double skipsPerWeek;
  final int? oneIn;
  final int longestRun;
  final List<({String day, Tally tally})> perDay;
  final List<({String? reason, int count})> reasons;
  final List<({String? projectId, Tally tally})> projects;
}

class TodayReview {
  TodayReview.of(Map<String, dynamic> j)
    : ranges = [for (final r in _rows(j['ranges'])) RangeReview.of(r)],
      weeks = [
        for (final w in _rows(j['weeks']))
          (
            from: w['from'] as String,
            to: w['to'] as String,
            total: _i(w['total']),
            skipped: _i(w['skipped']),
            pct: _i(w['pct']),
          ),
      ],
      heat = [
        for (final h in _rows(j['heat'])) (part: h['part'] as String, days: [for (final d in h['days'] as List) _i(d)]),
      ],
      insight = switch (j['insight']) {
        final Map<dynamic, dynamic> m => (part: m['part'] as String, pct: _i(m['pct']), restPct: _i(m['restPct'])),
        _ => null,
      },
      moved = [
        for (final m in _rows(j['moved']))
          (taskId: m['taskId'] as String, title: m['title'] as String, moves: _i(m['moves'])),
      ];
  final List<RangeReview> ranges;
  final List<({String from, String to, int total, int skipped, int pct})> weeks;
  final List<({String part, List<int> days})> heat;
  final ({String part, int pct, int restPct})? insight;
  final List<({String taskId, String title, int moves})> moved;
  bool get isEmpty => (ranges.isEmpty || ranges.last.total == 0) && moved.isEmpty;
}

const reviewCacheKey = 'orvyn.today.review';

/// The Review: what was read last time at once (also offline), then the server's numbers; read again shortly after
/// any task changes.
final reviewProvider = AsyncNotifierProvider.autoDispose<ReviewNotifier, TodayReview>(ReviewNotifier.new);

class ReviewNotifier extends AsyncNotifier<TodayReview> {
  Timer? _again;

  @override
  Future<TodayReview> build() async {
    ref.onDispose(() => _again?.cancel());
    ref.listen(tasksProvider, (was, now) {
      if (was?.value == null) return;
      // the change has to reach the server first
      _again?.cancel();
      _again = Timer(const Duration(milliseconds: 1500), () => unawaited(reload().catchError((Object _) {})));
    });
    final store = ref.read(storeProvider);
    final kept = await store.read(reviewCacheKey);
    if (kept != null) {
      try {
        final r = TodayReview.of(jsonDecode(kept) as Map<String, dynamic>);
        unawaited(reload().catchError((Object _) {}));
        return r;
      } catch (_) {
        await store.write(reviewCacheKey, null);
      }
    }
    return _read();
  }

  Future<TodayReview> _read() async {
    final store = ref.read(storeProvider);
    final j = await ref.read(apiProvider).get<Map<String, dynamic>>('/today/review');
    await store.write(reviewCacheKey, jsonEncode(j));
    return TodayReview.of(j);
  }

  Future<void> reload() async {
    final r = await _read();
    if (ref.mounted) state = AsyncData(r);
  }
}
