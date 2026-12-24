import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../money/hand.dart';
import '../money/money.dart';
import '../design/theme.dart';
import 'money_history.dart' show daysProvider;
import 'money_import.dart' show SubTop;
import 'money_kit.dart';
import 'money_now_page.dart' show dayKey, dayOfIso;
import 'payment_sheet.dart' show openPayment;

/// History (boards PHistory and PDay): the year as net debt against stable debt, the gap between them In hand (or
/// short); then only the days something happened, newest first. A day opens to where the money was against the day
/// before, why In hand changed, and that day's payments.

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthsLong = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];
const _week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _weekLong = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
DateTime _date(String day) => DateTime.parse('${day}T12:00:00');
String _dShort(String day) {
  final d = _date(day);
  return '${_week[d.weekday - 1]} ${d.day} ${_months[d.month - 1]}';
}

String _dLong(String day) {
  final d = _date(day);
  return '${_weekLong[d.weekday - 1]} ${d.day} ${_monthsLong[d.month - 1]}';
}

/// One day's figures, kept or worked out live for today.
class Fig {
  const Fig({
    required this.day,
    required this.inHand,
    required this.myMoney,
    required this.onCards,
    required this.stable,
    this.cameIn = 0,
    this.spent = 0,
    this.cost = 0,
    this.notExplained = 0,
    this.where = const [],
  });
  final String day;
  final int inHand;
  final int myMoney;
  final int onCards;
  final int stable;
  final int cameIn;
  final int spent;
  final int cost;
  final int notExplained;

  /// (id, name, owed, amount)
  final List<(String, String, bool, int?)> where;
  int get net => onCards - myMoney;
}

final figsProvider = Provider<List<Fig>>((ref) {
  final now = ref.read(clockProvider)();
  final today = dayKey(now);
  final kept = [
    for (final d in ref.watch(daysProvider))
      if (d.day.compareTo(today) < 0)
        Fig(
          day: d.day,
          inHand: d.corrected.inHandMinor,
          myMoney: d.corrected.myMoneyMinor,
          onCards: d.corrected.onCardsMinor,
          stable: d.corrected.stableDebtMinor,
          cameIn: d.corrected.cameInMinor,
          spent: d.corrected.spentMinor + d.corrected.lentMinor,
          cost: d.corrected.costMinor,
          notExplained: d.corrected.notExplainedMinor,
          where: [
            for (final a in d.corrected.accounts)
              if (a.side != 'loan') (a.id, a.name, a.side == 'card', a.nowMinor),
          ],
        ),
  ];
  final s = ref.watch(standingProvider);
  if (!s.anyKnown) return kept;
  final m = ref.watch(standingDataProvider).movesBetween(today, today, dayOfIso);
  final pooled = {for (final p in s.pools) ...p.cards};
  return [
    ...kept,
    Fig(
      day: today,
      inHand: s.inHandMinor,
      myMoney: s.myMoneyMinor,
      onCards: s.onCardsMinor,
      stable: s.stableDebtMinor,
      cameIn: m.cameIn,
      spent: m.spent + m.lent,
      cost: m.cost,
      where: [
        for (final a in s.accounts)
          if (a.side == 'mine' || (a.side == 'card' && !pooled.contains(a.id)))
            (a.id, a.name, a.side == 'card', a.nowMinor),
        for (final p in s.pools)
          (p.id, '${p.name}, ${p.cards.length} card${p.cards.length == 1 ? '' : 's'}', true, p.usedMinor),
        if (s.onTheWayMinor > 0) ('way', 'On the way', false, s.onTheWayMinor),
      ],
    ),
  ];
});

class HistoryPage extends ConsumerStatefulWidget {
  const HistoryPage({super.key});
  @override
  ConsumerState<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends ConsumerState<HistoryPage> {
  String? _picked;
  int _more = 0;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final now = ref.read(clockProvider)();
    final today = dayKey(now);
    final figs = ref.watch(figsProvider);
    final year = '${now.year}';
    final inYear = figs.where((f) => f.day.startsWith(year)).toList();
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final groups = ref.watch(groupsProvider).value ?? const <MoneyRow>[];

    // what happened on a day, in a few words (as the web)
    final happened = <String, List<String>>{};
    String nameOf(String? id) {
      final a = accounts.where((x) => x.id == id).firstOrNull;
      return a == null ? 'a card' : (a.kind == 'card' ? a.name : (a.institution ?? a.name));
    }

    for (final g in groups.where((g) => g.data['state'] != 'cancelled')) {
      final ids = [for (final x in (g.data['chargeIds'] as List?) ?? const []) '$x'];
      final ch = txs.where((t) => ids.contains(t.id)).toList();
      final amt = ch.fold(0, (a, t) => a + t.amountMinor);
      final exp = (g.data['expectedMinor'] as num?)?.toInt() ?? 0;
      (happened[dayOfIso(g.data['chargedAt'] as String)] ??= []).add(
        'Took ${money(amt)} from ${nameOf(ch.firstOrNull?.accountId)}, cost ${money(math.max(0, amt - exp))}',
      );
    }
    final spentBy = <String, Map<String, int>>{};
    for (final t in txs) {
      if (t.groupId != null) continue;
      final to = accounts.where((a) => a.id == t.toAccountId).firstOrNull;
      final d = dayKey(t.occurredAt);
      if (to?.kind == 'card') {
        (happened[d] ??= []).add('Paid ${to!.name} ${money(t.amountMinor)}');
      } else if (to != null) {
        (happened[d] ??= []).add('Moved ${money(t.amountMinor)} from ${nameOf(t.accountId)}');
      } else if (!t.credit && !t.transfer && t.counted) {
        final k = t.label.isNotEmpty ? t.label : 'a payment';
        final m = spentBy[d] ??= {};
        m[k] = (m[k] ?? 0) + t.amountMinor;
      }
    }
    String words(Fig f) {
      final w = happened[f.day];
      if (w != null && w.isNotEmpty) return w.take(2).join('. ');
      final s = spentBy[f.day];
      if (s != null && s.isNotEmpty) {
        return (s.entries.toList()..sort((a, b) => b.value.compareTo(a.value))).take(2).map((e) => e.key).join(', ');
      }
      return f.cameIn > 0 ? '${money(f.cameIn)} came in' : 'Balances changed';
    }

    // only the days something happened, newest first
    final rev = figs.reversed.toList();
    final busy = [
      for (var i = 0; i < rev.length; i++)
        if (rev[i].day == today ||
            i == rev.length - 1 ||
            rev[i].inHand != rev[i + 1].inHand ||
            rev[i].notExplained != 0 ||
            (happened[rev[i].day]?.isNotEmpty ?? false))
          rev[i],
    ];
    final rows = busy.take(12 + _more).toList();
    final shown = inYear.where((f) => f.day == _picked).firstOrNull ?? inYear.lastOrNull;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Panel(
          title: year,
          label: 'The year',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (shown != null && _picked != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: '${_dShort(shown.day)}   ',
                          style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                        ),
                        TextSpan(text: '${shown.inHand < 0 ? 'Short' : 'In hand'} '),
                        TextSpan(
                          text: money(shown.inHand.abs()),
                          style: TextStyle(
                            fontWeight: FontWeight.w600,
                            color: shown.inHand < 0 ? l.c.danger : l.c.accentInk,
                          ),
                        ),
                      ],
                    ),
                    style: OrvText.small(l).copyWith(fontSize: 14.5),
                  ),
                ),
              if (inYear.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 20),
                  child: Text(
                    'Each night at 23:55 the day is kept. Bring in your Excel snapshots on Import to fill the days before.',
                    style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
                  ),
                )
              else
                Semantics(
                  label: 'Net debt against stable debt in $year',
                  child: GestureDetector(
                    onHorizontalDragUpdate: (e) => _pick(e.localPosition.dx, context, inYear, int.parse(year)),
                    onTapDown: (e) => _pick(e.localPosition.dx, context, inYear, int.parse(year)),
                    onHorizontalDragEnd: (_) => setState(() => _picked = null),
                    child: SizedBox(
                      height: 300,
                      child: CustomPaint(
                        size: Size.infinite,
                        painter: _YearChart(
                          figs: inYear,
                          year: int.parse(year),
                          picked: shown?.day,
                          net: ink.cards,
                          stable: l.c.text2,
                          hand: ink.hand,
                          bad: ink.bad,
                          grid: l.c.line,
                          text: l.c.text2,
                          surface: l.c.surface,
                          style: OrvText.small(l).copyWith(fontSize: 13),
                        ),
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 20,
                runSpacing: 8,
                children: [
                  _LegendLine(colour: ink.cards, label: 'Net debt'),
                  _LegendLine(colour: l.c.text2, label: 'Stable debt', dashed: true),
                  KeyDot(colour: ink.hand.withValues(alpha: 0.45), label: 'In hand'),
                  KeyDot(colour: ink.bad.withValues(alpha: 0.45), label: 'Short'),
                ],
              ),
            ],
          ),
        ),
        Panel(
          title: 'Every day',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (i, f) in rows.indexed)
                () {
                  final at = figs.indexWhere((x) => x.day == f.day);
                  final before = at > 0 ? figs[at - 1] : null;
                  final change = before == null ? null : f.inHand - before.inHand;
                  return MRow(
                    key: Key('day-${f.day}'),
                    first: i == 0,
                    title: f.day == today ? 'Today' : _dShort(f.day),
                    sub: f.notExplained != 0 ? '${money(f.notExplained.abs())} not explained' : words(f),
                    subColour: f.notExplained != 0 ? l.c.danger : null,
                    value: money(f.inHand),
                    valueColour: f.inHand < 0 ? l.c.danger : null,
                    valueSub: change == null ? null : signed(change),
                    onTap: () {
                      unawaited(HapticFeedback.selectionClick());
                      Navigator.of(
                        context,
                        rootNavigator: true,
                      ).push(MaterialPageRoute<void>(builder: (_) => DayScreen(day: f.day)));
                    },
                  );
                }(),
              if (busy.length > rows.length) ...[
                const SizedBox(height: 10),
                MButton('Show more days', onTap: () => setState(() => _more += 30)),
              ],
            ],
          ),
        ),
      ],
    );
  }

  void _pick(double dx, BuildContext context, List<Fig> figs, int year) {
    final box = context.findRenderObject() as RenderBox?;
    final w = (box?.size.width ?? 360) - 2 * 36;
    final start = DateTime(year).millisecondsSinceEpoch;
    final end = DateTime(year, 12, 31).millisecondsSinceEpoch;
    Fig? best;
    var bestD = double.infinity;
    for (final f in figs) {
      final x = 44 + (_date(f.day).millisecondsSinceEpoch - start) / (end - start) * (w - 44 - 8);
      final d = (x - dx).abs();
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    if (best != null && best.day != _picked) {
      unawaited(HapticFeedback.selectionClick());
      setState(() => _picked = best!.day);
    }
  }
}

class _LegendLine extends StatelessWidget {
  const _LegendLine({required this.colour, required this.label, this.dashed = false});
  final Color colour;
  final String label;
  final bool dashed;
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      SizedBox(
        width: 22,
        height: 3,
        child: dashed
            ? Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [for (var i = 0; i < 3; i++) Container(width: 5, height: 3, color: colour)],
              )
            : Container(color: colour),
      ),
      const SizedBox(width: 8),
      Text(label, style: OrvText.small(context.orv).copyWith(fontSize: 15)),
    ],
  );
}

class _YearChart extends CustomPainter {
  _YearChart({
    required this.figs,
    required this.year,
    required this.picked,
    required this.net,
    required this.stable,
    required this.hand,
    required this.bad,
    required this.grid,
    required this.text,
    required this.surface,
    required this.style,
  });
  final TextStyle style;
  final List<Fig> figs;
  final int year;
  final String? picked;
  final Color net, stable, hand, bad, grid, text, surface;

  static double _nice(double raw) {
    if (raw <= 0) return 1e7;
    final p = math.pow(10, (math.log(raw) / math.ln10).floor()).toDouble();
    final n = raw / p;
    return (n <= 1
            ? 1
            : n <= 2
            ? 2
            : n <= 2.5
            ? 2.5
            : n <= 5
            ? 5
            : 10) *
        p;
  }

  static String _lakh(double m) {
    final r = m / 100;
    if (r.abs() >= 100000) {
      final v = r / 100000;
      return '${v == v.roundToDouble() ? v.round() : v.toStringAsFixed(1)}L';
    }
    if (r.abs() >= 1000) return '${(r / 1000).round()}k';
    return '₹${r.round()}';
  }

  @override
  void paint(Canvas canvas, Size size) {
    const l = 44.0, r = 8.0, t = 12.0, b = 30.0;
    final w = size.width, h = size.height;
    final start = DateTime(year).millisecondsSinceEpoch;
    final end = DateTime(year, 12, 31).millisecondsSinceEpoch;
    double x(String d) => l + (_date(d).millisecondsSinceEpoch - start) / (end - start) * (w - l - r);
    final vals = [
      for (final f in figs) ...[f.net.toDouble(), f.stable.toDouble()],
    ];
    final mn = vals.reduce(math.min);
    final mx = math.max(vals.reduce(math.max), mn + 1);
    final step = _nice((mx - mn) * 1.25 / 3);
    final lo = ((mn - (mx - mn) * 0.15) / step).floor() * step;
    final hi = ((mx + (mx - mn) * 0.1) / step).ceil() * step;
    double y(num m) => t + (1 - (m - lo) / (hi - lo)) * (h - t - b);
    TextPainter label(String s) => TextPainter(
      text: TextSpan(
        text: s,
        style: style.copyWith(color: text),
      ),
      textDirection: TextDirection.ltr,
    )..layout();

    final gridPaint = Paint()
      ..color = grid
      ..strokeWidth = 1;
    for (var v = lo + step; v < hi; v += step) {
      canvas.drawLine(Offset(l + 6, y(v)), Offset(w - r, y(v)), gridPaint);
      final tp = label(_lakh(v));
      tp.paint(canvas, Offset(l - 4 - tp.width, y(v) - tp.height / 2));
    }
    for (var m = 2; m <= 12; m += 2) {
      final tp = label(_months[m - 1]);
      tp.paint(canvas, Offset(x('$year-${m.toString().padLeft(2, '0')}-15') - tp.width / 2, h - tp.height));
    }
    // the gap between net and stable: In hand above, short below
    for (var i = 1; i < figs.length; i++) {
      final a = figs[i - 1], f = figs[i];
      final short = (a.net - a.stable + f.net - f.stable) / 2 > 0;
      final p = Path()
        ..moveTo(x(a.day), y(a.net))
        ..lineTo(x(f.day), y(f.net))
        ..lineTo(x(f.day), y(f.stable))
        ..lineTo(x(a.day), y(a.stable))
        ..close();
      canvas.drawPath(p, Paint()..color = (short ? bad : hand).withValues(alpha: 0.26));
    }
    // stable, dashed
    final dash = Paint()
      ..color = stable
      ..strokeWidth = 2.2
      ..style = PaintingStyle.stroke;
    final sp = Path();
    for (final (i, f) in figs.indexed) {
      i == 0 ? sp.moveTo(x(f.day), y(f.stable)) : sp.lineTo(x(f.day), y(f.stable));
    }
    for (final m in sp.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 10) {
        canvas.drawPath(m.extractPath(d, d + 6), dash);
      }
    }
    // net debt
    final np = Path();
    for (final (i, f) in figs.indexed) {
      i == 0 ? np.moveTo(x(f.day), y(f.net)) : np.lineTo(x(f.day), y(f.net));
    }
    if (figs.length == 1) {
      np
        ..moveTo(x(figs.first.day) - 16, y(figs.first.net))
        ..lineTo(x(figs.first.day) + 16, y(figs.first.net));
    }
    canvas.drawPath(
      np,
      Paint()
        ..color = net
        ..strokeWidth = 2.6
        ..style = PaintingStyle.stroke
        ..strokeJoin = StrokeJoin.round,
    );
    final at = figs.where((f) => f.day == picked).firstOrNull ?? figs.last;
    final c = Offset(x(at.day), y(at.net));
    canvas.drawCircle(c, 7, Paint()..color = surface);
    canvas.drawCircle(c, 5.5, Paint()..color = net);
  }

  @override
  bool shouldRepaint(_YearChart old) => old.figs != figs || old.picked != picked || old.net != net;
}

// ------------------------------------------------------------------ one day

class DayScreen extends ConsumerWidget {
  const DayScreen({super.key, required this.day});
  final String day;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final figs = ref.watch(figsProvider);
    final i = figs.indexWhere((f) => f.day == day);
    if (i < 0) {
      return Scaffold(
        backgroundColor: l.c.bg,
        body: const Column(children: [SubTop('Day')]),
      );
    }
    final f = figs[i];
    final before = i > 0 ? figs[i - 1] : null;
    final change = before == null ? null : f.inHand - before.inHand;
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final that = [
      for (final t in ref.watch(transactionsProvider).value ?? const <TxItem>[])
        if (dayKey(t.occurredAt) == day) t,
    ];
    final why = [
      if (f.spent > 0) '${money(f.spent)} spent',
      if (f.cost > 0) '${money(f.cost)} to get cash',
      if (f.cameIn > 0) '${money(f.cameIn)} came in',
    ];
    final sentence = change == null
        ? 'The first day kept.'
        : '${change == 0 ? 'Same as the day before' : '${money(change.abs())} ${change < 0 ? 'less' : 'more'} than the day before'}'
              '${why.isEmpty ? '.' : ': ${why.join(' and ')}.'} '
              '${f.notExplained != 0 ? '${money(f.notExplained.abs())} is not explained yet.' : 'Everything is explained.'}';
    final where = [...f.where]..sort((a, b) => (a.$3 ? 1 : 0).compareTo(b.$3 ? 1 : 0));
    String sign((String, String, bool, int?) w, int? m) => m == null ? '—' : (w.$3 ? '−${money(m)}' : money(m));
    final d0 = before == null ? null : _date(before.day);
    final d1 = _date(day);

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(_dLong(day)),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(context).bottom + 40),
              children: [
                Panel(
                  label: 'In hand',
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(f.inHand < 0 ? 'Short' : 'In hand', style: OrvText.small(l).copyWith(fontSize: 14.5)),
                      Text(
                        money(f.inHand),
                        style: OrvText.display(l).copyWith(
                          fontSize: 32,
                          fontWeight: FontWeight.w600,
                          letterSpacing: -0.9,
                          color: f.inHand < 0 ? l.c.danger : null,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(sentence, style: OrvText.small(l).copyWith(fontSize: 15, height: 1.5)),
                    ],
                  ),
                ),
                if (where.isNotEmpty)
                  Panel(
                    child: Column(
                      children: [
                        _WhereRow(
                          name: 'Where',
                          was: d0 == null ? 'Before' : '${_week[d0.weekday - 1]} ${d0.day}',
                          now: '${_week[d1.weekday - 1]} ${d1.day}',
                          head: true,
                        ),
                        for (final w in where)
                          () {
                            final p = before?.where.where((x) => x.$1 == w.$1).firstOrNull;
                            return _WhereRow(
                              name: w.$2,
                              was: sign(w, p?.$4),
                              now: sign(w, w.$4),
                              changed: p?.$4 != w.$4,
                            );
                          }(),
                      ],
                    ),
                  ),
                Panel(
                  title: 'That day',
                  child: Column(
                    children: [
                      if (that.isEmpty) Text('No payments that day.', style: OrvText.small(l)),
                      for (final (j, t) in that.indexed)
                        MRow(
                          first: j == 0,
                          title: t.label.isNotEmpty ? t.label : 'Payment',
                          sub: t.transfer || t.toAccountId != null
                              ? 'My transfer'
                              : (cats.where((c) => c.id == t.categoryId).firstOrNull?.name ??
                                    (t.credit ? 'Came in' : 'Not filed')),
                          value: '${t.credit ? '+' : '−'}${money(t.amountMinor)}',
                          valueColour: t.credit ? l.c.success : null,
                          onTap: () => openPayment(context, tx: t),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _WhereRow extends StatelessWidget {
  const _WhereRow({required this.name, required this.was, required this.now, this.head = false, this.changed = false});
  final String name, was, now;
  final bool head, changed;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final base = head ? OrvText.small(l).copyWith(fontSize: 14.5) : OrvText.body(l).copyWith(fontSize: 15);
    const tab = [FontFeature.tabularFigures()];
    return Container(
      padding: EdgeInsets.fromLTRB(head ? 10 : 6, head ? 6 : 14, 6, 14),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: head ? l.c.lineStrong : l.c.line)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: base),
          ),
          SizedBox(
            width: 94,
            child: Text(
              was,
              textAlign: TextAlign.right,
              style: head ? base : base.copyWith(color: l.c.text2, fontFeatures: tab),
            ),
          ),
          SizedBox(
            width: 100,
            child: Text(
              now,
              textAlign: TextAlign.right,
              style: head
                  ? base
                  : base.copyWith(
                      fontWeight: changed ? FontWeight.w600 : FontWeight.w400,
                      color: changed ? l.c.text : l.c.text2,
                      fontFeatures: tab,
                    ),
            ),
          ),
        ],
      ),
    );
  }
}
