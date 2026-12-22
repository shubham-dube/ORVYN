import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../design/theme.dart';
import '../money/days.dart';
import '../money/money.dart';
import '../money/standing.dart';
import 'money_now.dart' show signedMoney;
import 'money_ui.dart';
import 'sheets.dart';

/// History (spec 0034 §8): In hand at the end of each day, as the server keeps it at 23:55 the person's time. Any day
/// opens to where the money was, why In hand changed since the day before, and what was unusual. A day corrected
/// after a later import or edit says so. The old spreadsheet is brought in on the web.
class KeptDay {
  KeptDay(MoneyRow r)
    : day = r.data['day'] as String,
      known = DayFigures.fromJson(Map<String, dynamic>.from(r.data['known'] as Map)),
      corrected = DayFigures.fromJson(Map<String, dynamic>.from(r.data['corrected'] as Map)),
      correctedAt = r.data['correctedAt'] as String?,
      via = r.data['via'] as String? ?? 'night';
  final String day;
  final DayFigures known;
  final DayFigures corrected;
  final String? correctedAt;
  final String via;
}

/// Every kept day, oldest first.
final daysProvider = Provider<List<KeptDay>>((ref) {
  final rows = ref.watch(daysRowsProvider).value ?? const <MoneyRow>[];
  return [
    for (final r in rows)
      if (r.data['day'] is String && r.data['known'] is Map && r.data['corrected'] is Map) KeptDay(r),
  ]..sort((a, b) => a.day.compareTo(b.day));
});

DateTime _date(String day) => DateTime.parse('${day}T12:00:00');
const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _short(String day) {
  final d = _date(day);
  return '${_weekdays[d.weekday - 1]}, ${d.day} ${_months[d.month - 1]}';
}

String _change(int m) => m == 0 ? formatMoney(0) : '${m > 0 ? '+' : '−'}${formatMoney(m.abs())}';
String _localDay(String iso) {
  final d = DateTime.parse(iso).toLocal();
  return '${d.year}-${'${d.month}'.padLeft(2, '0')}-${'${d.day}'.padLeft(2, '0')}';
}

const _source = {
  'statement': 'Statement',
  'person': 'You said',
  'sheet': 'Your spreadsheet',
  'sms': 'Bank SMS',
  'mail': 'Bank email',
};

class HistorySheet extends ConsumerWidget {
  const HistorySheet({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final days = ref.watch(daysProvider);
    final shown = days.length > 90 ? days.sublist(days.length - 90) : days;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHead(title: 'History', subtitle: 'In hand at the end of each day, kept at 23:55.'),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            children: [
              if (days.isEmpty)
                Text(
                  'Nothing kept yet. Tonight at 23:55 the first day is written. Your old spreadsheet can fill the days '
                  'before: bring it in on the web, in Money › History.',
                  style: OrvText.muted(l),
                )
              else ...[
                Semantics(
                  label:
                      'In hand from ${_short(shown.first.day)}, ${signedMoney(shown.first.corrected.inHandMinor)}, '
                      'to ${_short(shown.last.day)}, ${signedMoney(shown.last.corrected.inHandMinor)}',
                  child: ExcludeSemantics(
                    child: SizedBox(
                      height: 140,
                      child: CustomPaint(
                        painter: _Line(
                          [for (final d in shown) d.corrected.inHandMinor],
                          [for (final d in shown) d.correctedAt != null],
                          line: l.accent,
                          base: l.c.line,
                          mark: l.c.warning,
                        ),
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.only(top: 4, bottom: 10),
                  child: Row(
                    children: [
                      Text(_short(shown.first.day), style: OrvText.muted(l).copyWith(fontSize: 11)),
                      const Spacer(),
                      Text(_short(shown.last.day), style: OrvText.muted(l).copyWith(fontSize: 11)),
                    ],
                  ),
                ),
                SheetCard(
                  children: [
                    for (final (i, d) in days.reversed.take(120).indexed) ...[
                      if (i > 0) const SheetRule(),
                      _DayRow(d: d, before: _before(days, d)),
                    ],
                  ],
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

KeptDay? _before(List<KeptDay> days, KeptDay d) {
  final i = days.indexOf(d);
  return i > 0 ? days[i - 1] : null;
}

class _DayRow extends StatelessWidget {
  const _DayRow({required this.d, required this.before});
  final KeptDay d;
  final KeptDay? before;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final moved = before == null ? 0 : d.corrected.inHandMinor - before!.corrected.inHandMinor;
    final note = d.correctedAt != null
        ? 'corrected on ${_short(_localDay(d.correctedAt!))}'
        : d.via == 'sheet'
        ? 'from your spreadsheet'
        : null;
    return InkWell(
      key: Key('day-${d.day}'),
      onTap: () => showGlassSheet<void>(context, (_) => DaySheet(day: d.day)),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_short(d.day), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14.5)),
                  if (note != null)
                    Text(
                      note,
                      style: OrvText.muted(l).copyWith(fontSize: 12, color: d.correctedAt != null ? l.c.warning : null),
                    ),
                ],
              ),
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  signedMoney(d.corrected.inHandMinor),
                  style: OrvText.body(l)
                      .copyWith(fontWeight: FontWeight.w700, fontFeatures: const [FontFeature.tabularFigures()]),
                ),
                if (moved != 0)
                  Text(
                    _change(moved),
                    style: OrvText.muted(l).copyWith(fontSize: 12, color: moved < 0 ? l.c.danger : null),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// One day: where the money was, why it changed since the day before, and what was unusual.
class DaySheet extends ConsumerStatefulWidget {
  const DaySheet({super.key, required this.day});
  final String day;
  @override
  ConsumerState<DaySheet> createState() => _DaySheetState();
}

class _DaySheetState extends ConsumerState<DaySheet> {
  bool known = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final days = ref.watch(daysProvider);
    final d = days.where((x) => x.day == widget.day).firstOrNull;
    if (d == null) return const SizedBox.shrink();
    final f = known ? d.known : d.corrected;
    final before = _before(days, d);
    final why = before == null ? null : whyChanged(before.corrected, f, [f]);
    final txs = [
      for (final t in ref.watch(transactionsProvider).value ?? const <TxItem>[])
        StandingTx.fromJson({...t.data, 'id': t.id}),
    ];
    final odd = unusual(f, txs, _localDay);
    final dt = _date(d.day);
    Widget line(String label, int minor) => minor == 0
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              children: [
                Expanded(child: Text(label, style: OrvText.muted(l))),
                Text(
                  _change(minor),
                  style: OrvText.body(
                    l,
                  ).copyWith(color: minor < 0 ? l.c.danger : null, fontFeatures: const [FontFeature.tabularFigures()]),
                ),
              ],
            ),
          );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: MaterialLocalizations.of(context).formatFullDate(dt),
          subtitle: d.correctedAt != null
              ? 'Corrected on ${_short(_localDay(d.correctedAt!))}, after a later import or edit.'
              : d.via == 'sheet'
              ? 'From your old spreadsheet.'
              : 'As it stood at the end of the day.',
        ),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            children: [
              Text('IN HAND', style: OrvText.label(l)),
              Text(
                signedMoney(f.inHandMinor),
                semanticsLabel: 'In hand: ${signedMoney(f.inHandMinor)}',
                style: OrvText.title(l).copyWith(color: f.inHandMinor < 0 ? l.c.danger : null),
              ),
              if (d.correctedAt != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: SegmentedButton<bool>(
                    segments: const [
                      ButtonSegment(value: false, label: Text('Corrected')),
                      ButtonSegment(value: true, label: Text('As known that night')),
                    ],
                    selected: {known},
                    onSelectionChanged: (v) => setState(() => known = v.first),
                  ),
                ),
              if (why != null) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(2, 16, 2, 6),
                  child: Text('SINCE THE DAY BEFORE: ${_change(why.changeMinor)}', style: OrvText.label(l)),
                ),
                line('Came in', why.cameInMinor),
                line('Spent', -why.spentMinor),
                line('Cost of debt', -why.costMinor),
                line('Lent', -why.lentMinor),
                line('Stable debt', why.stableChangeMinor),
                line('Not explained', why.notExplainedMinor),
              ],
              if (odd.isNotEmpty)
                Container(
                  margin: const EdgeInsets.only(top: 12),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: l.c.warning.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final u in odd)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 2),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(LucideIcons.triangleAlert, size: 14, color: l.c.warning),
                              const SizedBox(width: 8),
                              Expanded(child: Text(u.text, style: OrvText.body(l).copyWith(fontSize: 13.5))),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(2, 16, 2, 6),
                child: Text('WHERE IT WAS', style: OrvText.label(l)),
              ),
              SheetCard(
                children: [
                  for (final (i, a) in f.accounts.indexed) ...[
                    if (i > 0) const SheetRule(),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 9),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(a.name, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                                Text(
                                  a.source == null
                                      ? 'Not known'
                                      : [
                                          _source[a.source] ?? 'Known',
                                          if (a.at != null && _localDay(a.at!) != d.day) _short(_localDay(a.at!)),
                                        ].join(', '),
                                  style: OrvText.muted(l).copyWith(fontSize: 12),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            a.nowMinor == null ? '—' : signedMoney(a.side == 'mine' ? a.nowMinor! : -a.nowMinor!),
                            style: OrvText.body(
                              l,
                            ).copyWith(fontWeight: FontWeight.w700, fontFeatures: const [FontFeature.tabularFigures()]),
                          ),
                        ],
                      ),
                    ),
                  ],
                  for (final s in f.stable) ...[
                    const SheetRule(),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 9),
                      child: Row(
                        children: [
                          Expanded(child: Text('${s.name} · stable debt', style: OrvText.body(l))),
                          Text(
                            signedMoney(s.amountMinor),
                            style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// In hand as one line, from zero (or the lowest day) up; a corrected day is ringed.
class _Line extends CustomPainter {
  _Line(this.values, this.corrected, {required this.line, required this.base, required this.mark});
  final List<int> values;
  final List<bool> corrected;
  final Color line;
  final Color base;
  final Color mark;
  @override
  void paint(Canvas canvas, Size size) {
    if (values.isEmpty) return;
    final lo = [0, ...values].reduce((a, b) => a < b ? a : b);
    final hi = [1, ...values].reduce((a, b) => a > b ? a : b);
    double x(int i) => values.length == 1 ? size.width / 2 : i / (values.length - 1) * size.width;
    double y(int v) => 6 + (1 - (v - lo) / ((hi - lo) == 0 ? 1 : hi - lo)) * (size.height - 12);
    canvas.drawLine(Offset(0, y(lo)), Offset(size.width, y(lo)), Paint()..color = base);
    final p = Path()..moveTo(x(0), y(values[0]));
    for (var i = 1; i < values.length; i++) {
      p.lineTo(x(i), y(values[i]));
    }
    canvas.drawPath(
      p,
      Paint()
        ..color = line
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round,
    );
    for (var i = 0; i < values.length; i++) {
      if (corrected[i]) {
        canvas.drawCircle(
          Offset(x(i), y(values[i])),
          3,
          Paint()
            ..color = mark
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.5,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_Line old) => old.values != values || old.corrected != corrected;
}
