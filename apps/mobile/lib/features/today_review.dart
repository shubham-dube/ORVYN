import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../app/today.dart';
import '../app/today_review.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import 'today_arc.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';
import 'today_rows.dart';

Color outcomeColour(OrvLook l, Outcome o) => switch (o) {
  Outcome.onTime => l.c.onTime,
  Outcome.late => l.c.late,
  Outcome.skipped => l.c.skipped,
};

String _n(int count, String one) => '$count $one${count == 1 ? '' : 's'}';

String _date(String day) {
  final d = DateTime.parse(day);
  return '${dayNames[d.weekday - 1].substring(0, 3)} ${d.day} ${_months[d.month - 1]}';
}

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _parts = {
  'morning': ('Morning', 'In the morning'),
  'midday': ('Midday', 'Around midday'),
  'evening': ('Evening', 'In the evening'),
  'night': ('After 8 PM', 'After 8 PM'),
};

/// How tasks ended, how often I skip, when and why (spec 0033 §6).
class ReviewView extends ConsumerStatefulWidget {
  const ReviewView({super.key, required this.onOpen});
  final ValueChanged<TaskItem> onOpen;
  @override
  ConsumerState<ReviewView> createState() => _ReviewViewState();
}

class _ReviewViewState extends ConsumerState<ReviewView> {
  int _days = 28;
  Outcome? _out;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final review = ref.watch(reviewProvider);
    final data = review.value;
    if (data == null) {
      if (!review.hasError) return const GroupCard(children: [SkeletonRows(count: 5)]);
      return _Note(
        title: 'The Review didn’t load',
        body: 'It needs a connection the first time. Your tasks are all here in the List.',
        action: OrvButton(label: 'Try again', small: true, onPressed: () => ref.invalidate(reviewProvider)),
      );
    }
    if (data.isEmpty) {
      return const _Note(
        title: 'Nothing to review yet',
        body: 'Finish or skip a task and it shows up here: what gets done on time, what slips, and how often you skip.',
      );
    }
    final r = data.ranges.firstWhere((x) => x.days == _days, orElse: () => data.ranges.last);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 12,
      children: [
        _Headline(
          r: r,
          out: _out,
          onRange: (d) => setState(() => _days = d),
          onOut: (o) => setState(() => _out = _out == o ? null : o),
        ),
        _Field(key: ValueKey(_days), r: r, out: _out),
        _HowOften(r: r, weeks: data.weeks),
        _WhenYouSkip(data: data),
        _WhyYouSkip(r: r),
        if (r.projects.isNotEmpty) _ByProject(r: r),
        _KeepsMoving(moved: data.moved, onOpen: widget.onOpen),
        SizedBox(height: l.dark ? 2 : 4),
      ],
    );
  }
}

class _Note extends StatelessWidget {
  const _Note({required this.title, required this.body, this.action});
  final String title;
  final String body;
  final Widget? action;
  @override
  Widget build(BuildContext context) => _RCard(
    title: title,
    sub: body,
    child: action == null ? const SizedBox.shrink() : Align(alignment: Alignment.centerLeft, child: action),
  );
}

class _RCard extends StatelessWidget {
  const _RCard({required this.title, required this.sub, required this.child});
  final String title;
  final String sub;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      explicitChildNodes: true,
      child: Container(
        padding: const EdgeInsets.all(18),
        decoration: ShapeDecoration(
          color: l.c.surface,
          shape: smoothShape(22, side: BorderSide(color: l.c.line)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(header: true, child: Text(title, style: OrvText.heading(l))),
            const SizedBox(height: 2),
            Text(sub, style: OrvText.small(l)),
            const SizedBox(height: 14),
            child,
          ],
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ the gauge

class _Headline extends StatelessWidget {
  const _Headline({required this.r, required this.out, required this.onRange, required this.onOut});
  final RangeReview r;
  final Outcome? out;
  final ValueChanged<int> onRange;
  final ValueChanged<Outcome> onOut;

  static const _centre = Offset(165, 158);
  static const _r = 144.0;

  @override
  Widget build(BuildContext context) {
    final shown = out ?? Outcome.onTime;
    final change = r.previousOnTime == null ? null : r.pct.onTime - r.previousOnTime!;
    final sub = out == Outcome.skipped && r.oneIn != null
        ? '1 in every ${_n(r.oneIn!, 'task')}'
        : out == null && change != null && change != 0
        ? '${_n(r.total, 'task')} closed, ${change > 0 ? 'up' : 'down'} ${change.abs()} points'
        : '${_n(r.total, 'task')} closed';
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.2,
      child: Semantics(
        container: true,
        label: 'How tasks ended',
        explicitChildNodes: true,
        child: InkCard(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Builder(
              builder: (context) {
                final l = context.orv;
                final c = l.c;
                var from = 0.0;
                final strokes = <ArcStroke>[
                  if (r.total == 0) (from: 0, to: 1, colour: c.lineStrong, width: 17),
                  for (final o in Outcome.values)
                    if (r.tally[o] > 0)
                      (
                        from: from,
                        to: from += r.tally[o] / r.total,
                        colour: Color.lerp(c.surface, outcomeColour(l, o), out == null || out == o ? 1 : 0.4)!,
                        width: out == o ? 23.0 : 17.0,
                      ),
                ];
                return Column(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(3),
                      decoration: ShapeDecoration(color: c.raised, shape: smoothShape(OrvTokens.radiusMd)),
                      child: Row(
                        spacing: 4,
                        children: [
                          for (final (d, name) in const [(7, '7 days'), (28, '4 weeks'), (56, '8 weeks')])
                            Expanded(
                              child: Semantics(
                                container: true,
                                button: true,
                                selected: r.days == d,
                                label: name,
                                excludeSemantics: true,
                                child: GestureDetector(
                                  behavior: HitTestBehavior.opaque,
                                  onTap: () {
                                    HapticFeedback.selectionClick();
                                    onRange(d);
                                  },
                                  child: Container(
                                    height: 38,
                                    alignment: Alignment.center,
                                    decoration: ShapeDecoration(
                                      color: r.days == d ? c.inverse : Colors.transparent,
                                      shape: smoothShape(11),
                                    ),
                                    child: Text(
                                      name,
                                      style: OrvText.small(l).copyWith(
                                        fontWeight: FontWeight.w500,
                                        color: r.days == d ? c.onInverse : c.text2,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 20),
                    SizedBox(
                      height: 176,
                      child: Stack(
                        alignment: Alignment.topCenter,
                        children: [
                          Semantics(
                            label: [for (final o in Outcome.values) '${o.label} ${r.pct[o]}%'].join(', '),
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTapUp: (e) {
                                final v = e.localPosition - _centre;
                                if ((v.distance - _r).abs() > 26 || r.total == 0) return;
                                final f = 1 - math.atan2(-v.dy, v.dx) / math.pi;
                                var end = 0.0;
                                for (final o in Outcome.values) {
                                  end += r.tally[o] / r.total;
                                  if (f <= end) return onOut(o);
                                }
                              },
                              child: CustomPaint(
                                size: const Size(330, 170),
                                painter: ArcPainter(centre: _centre, radius: _r, strokes: strokes),
                              ),
                            ),
                          ),
                          Positioned(
                            top: 62,
                            child: IgnorePointer(
                              child: Column(
                                children: [
                                  Text(
                                    '${r.pct[shown]}%',
                                    style: OrvText.display(l).copyWith(fontSize: 58, height: 1, letterSpacing: -2.6),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    shown.caption,
                                    style: OrvText.body(l).copyWith(fontWeight: FontWeight.w500, height: 1.3),
                                  ),
                                  Text(sub, style: OrvText.small(l)),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    Row(
                      spacing: 6,
                      children: [
                        for (final o in Outcome.values)
                          Expanded(
                            child: Semantics(
                              container: true,
                              button: true,
                              selected: out == o,
                              label: '${o.label}, ${r.pct[o]}%, ${_n(r.tally[o], 'task')}',
                              excludeSemantics: true,
                              child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  HapticFeedback.selectionClick();
                                  onOut(o);
                                },
                                child: Container(
                                  padding: const EdgeInsets.fromLTRB(12, 10, 6, 10),
                                  decoration: ShapeDecoration(
                                    color: out == o ? c.lineStrong : c.raised,
                                    shape: smoothShape(OrvTokens.radiusMd),
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          _Dot(outcomeColour(l, o), 9),
                                          const SizedBox(width: 6),
                                          Flexible(
                                            child: Text(
                                              o.label,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: OrvText.small(l),
                                            ),
                                          ),
                                        ],
                                      ),
                                      Text('${r.pct[o]}%', style: OrvText.title2(l).copyWith(fontSize: 22)),
                                      Text(_n(r.tally[o], 'task'), style: OrvText.small(l)),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot(this.colour, this.size);
  final Color colour;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(shape: BoxShape.circle, color: colour),
  );
}

// ------------------------------------------------------------------ one dot per task

class _Field extends StatefulWidget {
  const _Field({super.key, required this.r, required this.out});
  final RangeReview r;
  final Outcome? out;
  @override
  State<_Field> createState() => _FieldState();
}

class _FieldState extends State<_Field> {
  static const _height = 92.0;
  int? _day;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final r = widget.r;
    final top = math.max(1, r.perDay.fold(0, (m, d) => math.max(m, d.tally.total)));
    String words(int i) {
      final d = r.perDay[i];
      final parts = [
        for (final o in Outcome.values)
          if (d.tally[o] > 0) '${d.tally[o]} ${o.label.toLowerCase()}',
      ];
      return '${i == r.perDay.length - 1 ? 'Today' : _date(d.day)}: '
          '${parts.isEmpty ? 'nothing closed' : parts.join(', ')}';
    }

    return _RCard(
      title: 'Every task you closed',
      sub: _day == null ? 'Each dot is one task. Slide to read a day.' : words(_day!),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          LayoutBuilder(
            builder: (context, box) {
              void read(double x) {
                final i = (x / box.maxWidth * r.perDay.length).floor().clamp(0, r.perDay.length - 1);
                if (i == _day) return;
                HapticFeedback.selectionClick();
                setState(() => _day = i);
              }

              return Semantics(
                label:
                    '${_n(r.total, 'task')} closed: '
                    '${[for (final o in Outcome.values) '${r.tally[o]} ${o.label.toLowerCase()}'].join(', ')}',
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTapDown: (e) => read(e.localPosition.dx),
                  onHorizontalDragStart: (e) => read(e.localPosition.dx),
                  onHorizontalDragUpdate: (e) => read(e.localPosition.dx),
                  child: CustomPaint(
                    size: Size(box.maxWidth, _height),
                    painter: _DotsPainter(
                      days: [for (final d in r.perDay) d.tally],
                      top: top,
                      colours: [for (final o in Outcome.values) outcomeColour(l, o)],
                      surface: l.c.surface,
                      band: l.c.sunken,
                      out: widget.out,
                      picked: _day,
                    ),
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 8),
          Divider(color: l.c.line, height: 1),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(_date(r.perDay.first.day), style: OrvText.small(l)),
              Text('Today', style: OrvText.small(l)),
            ],
          ),
        ],
      ),
    );
  }
}

class _DotsPainter extends CustomPainter {
  _DotsPainter({
    required this.days,
    required this.top,
    required this.colours,
    required this.surface,
    required this.band,
    required this.out,
    required this.picked,
  });
  final List<Tally> days;
  final int top;
  final List<Color> colours;
  final Color surface;
  final Color band;
  final Outcome? out;
  final int? picked;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width / days.length;
    final step = math.min(math.min(w, 14.0), size.height / top);
    final d = math.max(2.5, step - (step > 8 ? 3 : 1.2));
    for (final (i, t) in days.indexed) {
      final x = (i + 0.5) * w;
      if (picked == i) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(x - w / 2, 0, w, size.height),
            const Radius.circular(OrvTokens.radiusXs),
          ),
          Paint()..color = band,
        );
      }
      var y = size.height - step / 2;
      for (final o in Outcome.values) {
        final paint = Paint()..color = Color.lerp(surface, colours[o.index], out == null || out == o ? 1 : 0.18)!;
        for (var k = 0; k < t[o]; k++) {
          canvas.drawCircle(Offset(x, y), d / 2, paint);
          y -= step;
        }
      }
    }
  }

  @override
  bool shouldRepaint(_DotsPainter old) => true;
}

// ------------------------------------------------------------------ how often

class _HowOften extends StatelessWidget {
  const _HowOften({required this.r, required this.weeks});
  final RangeReview r;
  final List<({String from, String to, int total, int skipped, int pct})> weeks;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final often = r.tally.skipped == 0
        ? ('Never', 'you skipped nothing')
        : (
            r.skipsPerWeek < 1.5 ? 'Once' : '${r.skipsPerWeek.round()} times',
            r.skipsPerWeek < 0.75 ? 'every week or two you skip one' : 'a week you skip one',
          );
    final top = math.max(1, weeks.fold(0, (m, w) => math.max(m, w.pct)));
    Widget fact(String big, String small) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(big, style: OrvText.title2(l).copyWith(letterSpacing: -0.4)),
          Text(small, style: OrvText.small(l)),
        ],
      ),
    );
    return _RCard(
      title: 'How often you skip',
      sub: 'Share of closed tasks you skipped, week by week',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: 8,
            children: [
              fact(often.$1, often.$2),
              if (r.oneIn != null) fact('1 in ${r.oneIn}', 'tasks ends up skipped'),
              fact(_n(r.longestRun, 'day'), 'longest run without'),
            ],
          ),
          const SizedBox(height: 18),
          SizedBox(
            height: 104,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                for (final (i, w) in weeks.indexed)
                  Expanded(
                    child: Semantics(
                      label: '${_date(w.from)} to ${_date(w.to)}: ${w.skipped} of ${w.total} skipped',
                      excludeSemantics: true,
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              w.total == 0 ? '–' : '${w.pct}%',
                              style: OrvText.caption(l).copyWith(
                                fontWeight: i == weeks.length - 1 ? FontWeight.w600 : FontWeight.w400,
                                color: i == weeks.length - 1 ? c.text : null,
                              ),
                            ),
                          ),
                          const SizedBox(height: 6),
                          Container(
                            width: 24,
                            height: math.max(4, w.pct / top * 66),
                            decoration: BoxDecoration(
                              color: Color.lerp(c.surface, c.skipped, i == weeks.length - 1 ? 1 : 0.4),
                              borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('8 weeks ago', style: OrvText.small(l)),
              Text('This week', style: OrvText.small(l)),
            ],
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ when

const _steps = [0.0, 0.22, 0.42, 0.68, 1.0];

class _WhenYouSkip extends ConsumerWidget {
  const _WhenYouSkip({required this.data});
  final TodayReview data;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final i = data.insight;
    // something of mine that sits in the part of the day I lose, and still has an earlier evening ahead of it
    final now = ref.watch(clockProvider)();
    DateTime six(TaskItem t) => DateTime(t.moment!.year, t.moment!.month, t.moment!.day, 18);
    final late =
        i?.part != 'night'
              ? <TaskItem>[]
              : [
                  for (final t in ref.watch(tasksProvider).value ?? const <TaskItem>[])
                    if (!t.done && t.moment != null && t.moment!.hour >= 20 && six(t).isAfter(now)) t,
                ]
          ..sort((a, b) => a.moment!.compareTo(b.moment!));
    final next = late.firstOrNull;
    return _RCard(
      title: 'When you skip',
      sub: 'Number skipped, last 8 weeks',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            spacing: 4,
            children: [
              const SizedBox(width: 76),
              for (final d in dayNames)
                Expanded(
                  child: ExcludeSemantics(
                    child: Text(
                      d.substring(0, 2),
                      textAlign: TextAlign.center,
                      style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          for (final h in data.heat)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                spacing: 4,
                children: [
                  SizedBox(width: 76, child: Text(_parts[h.part]?.$1 ?? h.part, maxLines: 1, style: OrvText.small(l))),
                  for (final (k, n) in h.days.indexed)
                    Expanded(
                      child: Semantics(
                        label: '${dayNames[k]}, ${_parts[h.part]?.$1.toLowerCase()}: $n skipped',
                        excludeSemantics: true,
                        child: Container(
                          height: 34,
                          alignment: Alignment.center,
                          decoration: ShapeDecoration(
                            color: n == 0 ? c.bg : Color.lerp(c.surface, c.skipped, _steps[math.min(4, n)]),
                            shape: smoothShape(9),
                          ),
                          child: Text(
                            n == 0 ? '' : '$n',
                            style: OrvText.caption(l)
                                .copyWith(fontWeight: FontWeight.w600, color: n >= 4 ? c.surface : c.text),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          if (i != null)
            Container(
              margin: const EdgeInsets.only(top: 8),
              padding: const EdgeInsets.all(14),
              decoration: ShapeDecoration(color: c.skippedSoft, shape: smoothShape(16)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: '${_parts[i.part]?.$2} you skip '),
                        TextSpan(
                          text: '${i.pct}%',
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                        const TextSpan(text: ' of tasks. The rest of the day, only '),
                        TextSpan(
                          text: '${i.restPct}%',
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                        const TextSpan(text: '.'),
                      ],
                    ),
                    style: OrvText.body(l),
                  ),
                  if (next != null) ...[
                    const SizedBox(height: 12),
                    Material(
                      color: c.skippedInk,
                      shape: smoothShape(OrvTokens.radiusMd),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () => TaskActs(context, ref).moveAt(next, six(next)),
                        child: Container(
                          height: 44,
                          alignment: Alignment.center,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          child: Text(
                            'Move “${next.title.length > 22 ? '${next.title.substring(0, 21).trim()}…' : next.title}” '
                            'to ${hourWords(context, six(next))}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, color: c.surface),
                          ),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ why

class _WhyYouSkip extends StatelessWidget {
  const _WhyYouSkip({required this.r});
  final RangeReview r;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final top = r.reasons.isEmpty ? 1 : r.reasons.first.count;
    return _RCard(
      title: 'Why you skip',
      sub: 'Reasons you gave',
      child: r.reasons.isEmpty
          ? Text('Nothing skipped in this time.', style: OrvText.small(l))
          : Column(
              spacing: 12,
              children: [
                for (final x in r.reasons)
                  Semantics(
                    label: '${skipLabels[x.reason] ?? 'No reason'}: ${_n(x.count, 'task')}',
                    excludeSemantics: true,
                    child: Column(
                      children: [
                        Row(
                          children: [
                            Expanded(child: Text(skipLabels[x.reason] ?? 'No reason', style: OrvText.callout(l))),
                            Text('${(x.count / math.max(1, r.tally.skipped) * 100).round()}%', style: OrvText.small(l)),
                          ],
                        ),
                        const SizedBox(height: 6),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                          child: Container(
                            height: 8,
                            color: c.sunken,
                            alignment: Alignment.centerLeft,
                            child: FractionallySizedBox(
                              widthFactor: x.count / top,
                              child: Container(
                                decoration: BoxDecoration(
                                  color: c.skipped,
                                  borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                                ),
                              ),
                            ),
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

// ------------------------------------------------------------------ by project

class _ByProject extends ConsumerWidget {
  const _ByProject({required this.r});
  final RangeReview r;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
    return _RCard(
      title: 'By project',
      sub: 'Where tasks get done, and where they don’t',
      child: Column(
        spacing: 14,
        children: [
          for (final x in r.projects.take(8))
            Builder(
              builder: (context) {
                final p = projects.where((p) => p.id == x.projectId).firstOrNull;
                return Semantics(
                  label:
                      '${p?.name ?? 'No project'}: '
                      '${[for (final o in Outcome.values) '${x.tally[o]} ${o.label.toLowerCase()}'].join(', ')}',
                  excludeSemantics: true,
                  child: Column(
                    children: [
                      Row(
                        children: [
                          _Dot(labelColour(l, p?.colour ?? 'slate'), 8),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              p?.name ?? 'No project',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                            ),
                          ),
                          Text(
                            '${(x.tally.skipped / math.max(1, x.tally.total) * 100).round()}% skipped',
                            style: OrvText.small(l),
                          ),
                        ],
                      ),
                      const SizedBox(height: 7),
                      Row(
                        spacing: 2,
                        children: [
                          for (final o in Outcome.values)
                            if (x.tally[o] > 0)
                              Expanded(
                                flex: x.tally[o],
                                child: Container(
                                  height: 10,
                                  decoration: BoxDecoration(
                                    color: outcomeColour(l, o),
                                    borderRadius: BorderRadius.circular(4),
                                  ),
                                ),
                              ),
                        ],
                      ),
                    ],
                  ),
                );
              },
            ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ keeps getting moved

/// A task that keeps moving, as hops along a line: one per time it was pushed to a later day.
class _KeepsMoving extends ConsumerWidget {
  const _KeepsMoving({required this.moved, required this.onOpen});
  final List<({String taskId, String title, int moves})> moved;
  final ValueChanged<TaskItem> onOpen;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final tasks = ref.watch(tasksProvider).value ?? const <TaskItem>[];
    return _RCard(
      title: 'Keeps getting moved',
      sub: 'Each hop is a time you pushed it to a later day',
      child: moved.isEmpty
          ? Text('Nothing open has been pushed back.', style: OrvText.small(l))
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final m in moved)
                  Builder(
                    builder: (context) {
                      final t = tasks.where((t) => t.id == m.taskId && !t.done).firstOrNull;
                      return InkWell(
                        onTap: t == null ? null : () => onOpen(t),
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            border: Border(top: BorderSide(color: l.c.line)),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 11),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  m.title,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                                ),
                                Text('Moved ${m.moves == 2 ? 'twice' : timesWords(m.moves)}', style: OrvText.small(l)),
                                const SizedBox(height: 4),
                                CustomPaint(
                                  size: const Size(170, 40),
                                  painter: _HopsPainter(m.moves, l.c.skipped, l.c.line, l.c.surface),
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
              ],
            ),
    );
  }
}

class _HopsPainter extends CustomPainter {
  _HopsPainter(this.moves, this.colour, this.line, this.surface);
  final int moves;
  final Color colour;
  final Color line;
  final Color surface;
  @override
  void paint(Canvas canvas, Size size) {
    const y = 32.0;
    final hops = math.min(6, moves);
    final w = 146 / math.max(3, hops);
    double x(int k) => 160 - (hops - k) * w;
    Paint stroke(Color c) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round
      ..color = c;
    canvas.drawLine(const Offset(4, y), const Offset(166, y), stroke(line));
    final high = math.min(24.0, w * 0.55);
    for (var k = 0; k < hops; k++) {
      canvas
        ..drawArc(Rect.fromLTRB(x(k), y - high, x(k + 1), y + high), math.pi, math.pi, false, stroke(colour))
        ..drawCircle(Offset(x(k), y), 3.5, Paint()..color = colour);
    }
    canvas
      ..drawCircle(Offset(x(hops), y), 5, Paint()..color = surface)
      ..drawCircle(Offset(x(hops), y), 5, stroke(colour));
  }

  @override
  bool shouldRepaint(_HopsPainter old) => old.moves != moves || old.colour != colour || old.surface != surface;
}
