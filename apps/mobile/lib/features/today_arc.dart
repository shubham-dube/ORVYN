import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/day_arc.dart';
import '../app/day_timeline.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../design/theme.dart';
import 'schedule.dart';
import 'today_calendar.dart' show labelColour, planDay;
import 'today_kit.dart';
import 'today_rows.dart';

/// Something with a time on the day: a meeting or a task.
class DayItem extends ArcItem {
  const DayItem({
    required super.key,
    required super.title,
    required super.start,
    required super.end,
    required this.colour,
    super.closed,
    this.task,
    this.link,
  });
  final TaskItem? task;
  final String? link;

  /// a label colour's name
  final String colour;
}

/// Everything with a time on [day]: meetings, timed tasks, and the timed ones already done.
List<DayItem> dayItems(WidgetRef ref, String day) {
  final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
  return [
    for (final m in ref.watch(dayMeetingsProvider(day)).timed)
      DayItem(
        key: 'e-${m.instance.eventId}-${m.instance.occurrence}',
        title: m.instance.title,
        start: m.start,
        end: m.end,
        colour: m.colour,
        link: m.join,
      ),
    for (final t in ref.watch(tasksProvider).value ?? const <TaskItem>[])
      if (t.moment != null && t.day == day && !t.skipped)
        DayItem(
          key: 't-${t.id}',
          title: t.title,
          start: t.moment!,
          end: t.moment!.add(Duration(minutes: taskLength(t))),
          colour: projects.where((p) => p.id == t.projectId).firstOrNull?.colour ?? 'slate',
          closed: t.done,
          task: t,
          link: joinLinkIn('', t.notes),
        ),
  ]..sort((a, b) => a.start.compareTo(b.start));
}

/// One stroke of an arc, between two fractions of the half circle.
typedef ArcStroke = ({double from, double to, Color colour, double width});

/// Draws strokes on a half circle, each pulled in by its round cap so neighbours keep a gap.
class ArcPainter extends CustomPainter {
  ArcPainter({
    required this.centre,
    required this.radius,
    required this.strokes,
    this.capGap = true,
    this.labels = const [],
    this.labelStyle,
    this.now,
    this.nowFill = Colors.transparent,
    this.nowRing = Colors.transparent,
  });
  final Offset centre;
  final double radius;
  final List<ArcStroke> strokes;
  final bool capGap;

  /// words just inside the arc
  final List<({double at, String text})> labels;
  final TextStyle? labelStyle;
  final double? now;
  final Color nowFill;
  final Color nowRing;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Rect.fromCircle(center: centre, radius: radius);
    for (final s in strokes) {
      final whole = s.from == 0 && !capGap;
      final inset = whole ? 0.0 : (s.width / 2 + 1) / (math.pi * radius);
      var a = s.from + inset;
      var b = s.to - inset;
      if (b - a < 0.0008) {
        final m = (s.from + s.to) / 2;
        a = m - 0.0004;
        b = m + 0.0004;
      }
      canvas.drawArc(
        rect,
        math.pi * (1 + a),
        math.pi * (b - a),
        false,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeCap = StrokeCap.round
          ..strokeWidth = s.width
          ..color = s.colour,
      );
    }
    for (final w in labels) {
      final p = TextPainter(
        text: TextSpan(text: w.text, style: labelStyle),
        textDirection: TextDirection.ltr,
      )..layout();
      p.paint(canvas, arcPoint(centre, radius - 18, w.at) - Offset(p.width / 2, p.height / 2));
      p.dispose();
    }
    if (now != null) {
      final p = arcPoint(centre, radius, now!);
      canvas
        ..drawCircle(p, 11.5, Paint()..color = nowRing)
        ..drawCircle(p, 7.5, Paint()..color = nowFill);
    }
  }

  @override
  bool shouldRepaint(ArcPainter old) => true;
}

/// The day's shape right now, shared by the arc and the slim bar it folds into.
class DayNow {
  DayNow(this.items, this.day, this.now, {String? picked})
    : isToday = dayKey(now) == day,
      start = dayStart(day),
      hours = arcHours(items, dayStart(day)) {
    final next = isToday ? upNext(items, now) : items.where((i) => !i.closed).firstOrNull;
    current = items.where((i) => i.key == picked).firstOrNull ?? next;
  }
  final List<DayItem> items;
  final String day;
  final DateTime now;
  final bool isToday;
  final DateTime start;
  final ({int from, int to}) hours;
  late final DayItem? current;

  double at(DateTime t) => arcFraction(t, start, hours);
  bool gone(DayItem i) => isToday && !i.end.isAfter(now) && !i.start.isAfter(now);
  String big(BuildContext context) => switch (current) {
    null => 'All clear',
    final i => isToday ? bigWords(i, now) : clockWords(context, i.start),
  };
  String get title => current?.title ?? (isToday ? 'Nothing else on the clock' : 'Nothing with a time');
  bool get canJoin => current?.link != null && !current!.closed && !(isToday && !current!.end.isAfter(now));
  bool get canFinish => !canJoin && current?.task != null && !current!.closed;
}

/// The white button in the middle of the ink: Join, or Done.
class _Act extends ConsumerWidget {
  const _Act({required this.d, this.small = false});
  final DayNow d;
  final bool small;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!d.canJoin && !d.canFinish) return const SizedBox.shrink();
    final l = context.orv;
    final i = d.current!;
    final word = d.canJoin ? 'Join' : 'Done';
    return Semantics(
      container: true,
      button: true,
      label: d.canJoin ? 'Join ${i.title}' : 'Complete ${i.title}',
      excludeSemantics: true,
      child: Material(
        color: l.c.inverse,
        shape: smoothShape(OrvTokens.radiusMd),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () {
            HapticFeedback.mediumImpact();
            if (d.canJoin) {
              ref.read(urlOpenerProvider)(Uri.parse(i.link!));
            } else {
              TaskActs(context, ref).finish(i.task!);
            }
          },
          child: SizedBox(
            height: small ? 40 : 44,
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: small ? 14 : 22),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (!small) ...[
                    Icon(d.canJoin ? LucideIcons.video : LucideIcons.check, size: 18, color: l.c.onInverse),
                    const SizedBox(width: 8),
                  ],
                  Text(
                    word,
                    style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: l.c.onInverse),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Ink in both themes: what is inside wears the dark palette.
class InkCard extends StatelessWidget {
  const InkCard({super.key, required this.child, this.radius = OrvTokens.radiusXl, this.shadow = false});
  final Widget child;
  final double radius;
  final bool shadow;
  @override
  Widget build(BuildContext context) {
    final look = context.orv;
    final ink = OrvLook(dark: true, module: look.module);
    return OrvTheme(
      look: ink,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: ShapeDecoration(
          color: ink.c.surface,
          shape: smoothShape(radius, side: look.dark ? BorderSide(color: ink.c.line) : BorderSide.none),
          shadows: shadow ? OrvDepth.float(look) : null,
        ),
        child: child,
      ),
    );
  }
}

/// The day as the sun's path (spec 0033 §2): meetings and timed tasks on a half circle, now as a white dot, the next
/// thing in the middle. Tap something on the arc to read it.
class DayArcCard extends ConsumerStatefulWidget {
  const DayArcCard({super.key, required this.day, required this.left});
  final String day;

  /// open tasks planned for the day
  final int left;
  @override
  ConsumerState<DayArcCard> createState() => _DayArcCardState();
}

class _DayArcCardState extends ConsumerState<DayArcCard> with Ticking {
  static const _centre = Offset(165, 154);
  static const _r = 138.0;
  String? _picked;

  @override
  void didUpdateWidget(DayArcCard old) {
    super.didUpdateWidget(old);
    if (old.day != widget.day) _picked = null;
  }

  void _tap(Offset p, DayNow d) {
    String? hit;
    var best = 26.0;
    for (final i in d.items) {
      final a = d.at(i.start);
      final b = d.at(i.end);
      for (var k = 0; k <= 6; k++) {
        final gap = (arcPoint(_centre, _r, a + (b - a) * k / 6) - p).distance;
        if (gap < best) {
          best = gap;
          hit = i.key;
        }
      }
    }
    if (hit == null && _picked == null) return;
    HapticFeedback.selectionClick();
    setState(() => _picked = hit == _picked ? null : hit);
  }

  @override
  Widget build(BuildContext context) {
    final now = ref.watch(clockProvider)();
    final d = DayNow(dayItems(ref, widget.day), widget.day, now, picked: _picked);
    final past = widget.day.compareTo(dayKey(now)) < 0;
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.15,
      child: Semantics(
        container: true,
        label: 'Your day',
        explicitChildNodes: true,
        child: InkCard(
          child: SizedBox(
            height: 222,
            child: Builder(
              builder: (context) {
                final l = context.orv;
                final c = l.c;
                final dim = Color.lerp(c.surface, c.text3, 0.45)!;
                final span = d.hours.to - d.hours.from;
                final free = freeMinutes(
                  widget.day,
                  const [(start: 7 * 60, end: 23 * 60)],
                  [
                    for (final i in d.items)
                      if (!i.closed) (start: i.start, end: i.end),
                  ],
                  d.isToday ? now : d.start,
                );
                final cur = d.current;
                return Stack(
                  children: [
                    Positioned(
                      top: 14,
                      left: 0,
                      right: 0,
                      child: Center(
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTapUp: (e) => _tap(e.localPosition, d),
                          child: CustomPaint(
                            size: const Size(330, 170),
                            painter: ArcPainter(
                              centre: _centre,
                              radius: _r,
                              capGap: false,
                              strokes: [
                                (from: 0, to: 1, colour: c.lineStrong, width: 13),
                                if (d.isToday && d.at(now) > 0) (from: 0, to: d.at(now), colour: dim, width: 13),
                                for (final i in d.items)
                                  (
                                    from: d.at(i.start) == 0 ? 0.0001 : d.at(i.start),
                                    to: d.at(i.end),
                                    colour: Color.lerp(
                                      dim,
                                      labelColour(l, i.colour),
                                      i.closed || d.gone(i) ? 0.55 : 1,
                                    )!,
                                    width: _picked == i.key ? 19 : 13,
                                  ),
                              ],
                              labels: [
                                for (final h in const [3, 6, 9, 12, 15, 18, 21])
                                  if (h - d.hours.from >= 1.5 && d.hours.to - h >= 1.5)
                                    (at: (h - d.hours.from) / span, text: '${h % 12 == 0 ? 12 : h % 12}'),
                              ],
                              labelStyle: OrvText.caption(l).copyWith(fontSize: 11, fontWeight: FontWeight.w400),
                              now: d.isToday ? d.at(now) : null,
                              nowFill: c.inverse,
                              nowRing: c.surface,
                            ),
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      top: 73,
                      left: 76,
                      right: 76,
                      child: IgnorePointer(
                        child: Semantics(
                          liveRegion: true,
                          child: Column(
                            children: [
                              FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  d.big(context),
                                  maxLines: 1,
                                  style: OrvText.title(l).copyWith(fontSize: 28, height: 1.15, letterSpacing: -0.84),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                d.title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                textAlign: TextAlign.center,
                                style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500, height: 1.2),
                              ),
                              if (cur != null)
                                Text(
                                  cur.end.isAfter(cur.start)
                                      ? '${clockWords(context, cur.start)} to ${clockWords(context, cur.end)}'
                                      : clockWords(context, cur.start),
                                  maxLines: 1,
                                  style: OrvText.small(l),
                                ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      left: 18,
                      right: 10,
                      bottom: 10,
                      height: 44,
                      child: Row(
                        children: [
                          Expanded(
                            child: Text.rich(
                              TextSpan(
                                children: [
                                  TextSpan(
                                    text: d.isToday
                                        ? '${widget.left} left today'
                                        : '${widget.left} ${widget.left == 1 ? 'task' : 'tasks'}',
                                    style: TextStyle(color: c.text),
                                  ),
                                  if (!past) TextSpan(text: '\n${free >= 15 ? '${hm(free)} free' : 'No free time'}'),
                                ],
                              ),
                              maxLines: 2,
                              style: OrvText.small(l).copyWith(height: 1.35),
                            ),
                          ),
                          _Act(d: d),
                          Expanded(
                            child: past
                                ? const SizedBox.shrink()
                                : Align(
                                    alignment: Alignment.centerRight,
                                    child: Semantics(
                                      container: true,
                                      button: true,
                                      label: 'Plan my day',
                                      excludeSemantics: true,
                                      child: InkWell(
                                        customBorder: smoothShape(OrvTokens.radiusMd),
                                        onTap: () => planDay(context, ref, widget.day),
                                        child: SizedBox(
                                          height: 44,
                                          child: Padding(
                                            padding: const EdgeInsets.symmetric(horizontal: 8),
                                            child: Row(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                Icon(LucideIcons.sparkles, size: 16, color: c.skipped),
                                                const SizedBox(width: 7),
                                                Text(
                                                  'Plan',
                                                  style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                          ),
                        ],
                      ),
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

/// The arc once it has scrolled away: what is next, its button, and how far the day is along the bottom edge.
class DaySlimBar extends ConsumerStatefulWidget {
  const DaySlimBar({super.key, required this.day});
  final String day;
  @override
  ConsumerState<DaySlimBar> createState() => _DaySlimBarState();
}

class _DaySlimBarState extends ConsumerState<DaySlimBar> with Ticking {
  @override
  Widget build(BuildContext context) {
    final now = ref.watch(clockProvider)();
    final d = DayNow(dayItems(ref, widget.day), widget.day, now);
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.2,
      child: InkCard(
        radius: 16,
        shadow: true,
        child: SizedBox(
          height: 52,
          child: Builder(
            builder: (context) {
              final l = context.orv;
              return Stack(
                children: [
                  Positioned.fill(
                    child: Padding(
                      padding: const EdgeInsets.only(left: 16, right: 6),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text.rich(
                              TextSpan(
                                children: [
                                  TextSpan(
                                    text: d.title,
                                    style: const TextStyle(fontWeight: FontWeight.w600),
                                  ),
                                  if (d.current != null)
                                    TextSpan(
                                      text: '  ${d.big(context)}',
                                      style: TextStyle(color: l.c.text2),
                                    ),
                                ],
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.callout(l),
                            ),
                          ),
                          const SizedBox(width: 10),
                          _Act(d: d, small: true),
                        ],
                      ),
                    ),
                  ),
                  if (d.isToday)
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: 0,
                      child: FractionallySizedBox(
                        alignment: Alignment.centerLeft,
                        widthFactor: d.at(now),
                        child: Container(height: 3, color: l.c.onTime),
                      ),
                    ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
