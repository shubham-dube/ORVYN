import 'package:flutter/semantics.dart' show CustomSemanticsAction;
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/day_timeline.dart' show tasksPerDay, weekDays;
import '../app/state.dart';
import '../app/today.dart';
import '../app/today_settings.dart';
import '../core/api.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'connections.dart' show openMeetingSheet;
import 'schedule.dart';
import 'sheets.dart';
import 'today_kit.dart';
import 'today_rows.dart';

/// one hour on the day grid
const hourPx = 54.0;

Color labelColour(OrvLook l, String? key) {
  final c = OrvTokens.labels[key ?? 'sky'] ?? OrvTokens.labels['sky']!;
  return l.dark ? c.dark : c.light;
}

String _hm(BuildContext context, DateTime d) =>
    MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(d));
DateTime _at(String day, int minutes) {
  final d = DateTime.parse(day);
  return DateTime(d.year, d.month, d.day, minutes ~/ 60, minutes % 60);
}

String _shift(String day, int n) {
  final d = DateTime.parse(day);
  return dayKey(DateTime(d.year, d.month, d.day + n));
}

/// Today's calendar on the phone (spec 0033 §5): the week to pick a day from, the day by the hour under it, then what
/// still needs a time. Tap a free hour to write a task there; hold it for an event.
class TodayCalendar extends ConsumerStatefulWidget {
  const TodayCalendar({
    super.key,
    required this.day,
    required this.onDay,
    required this.onOpenTask,
    required this.onPlanAt,
  });
  final String day;
  final ValueChanged<String> onDay;
  final void Function(TaskItem) onOpenTask;

  /// a free moment was tapped: quick add starts there
  final void Function(DateTime) onPlanAt;
  @override
  ConsumerState<TodayCalendar> createState() => _TodayCalendarState();
}

class _TodayCalendarState extends ConsumerState<TodayCalendar> {
  /// a day inside the week shown, when swiped away from the picked day's week
  String? _week;

  @override
  void didUpdateWidget(TodayCalendar old) {
    super.didUpdateWidget(old);
    if (old.day != widget.day) _week = null;
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _WeekStrip(
        week: _week ?? widget.day,
        picked: widget.day,
        onPick: widget.onDay,
        onWeek: (n) => setState(() => _week = _shift(_week ?? widget.day, 7 * n)),
      ),
      const SizedBox(height: 12),
      DayGrid(day: widget.day, onOpenTask: widget.onOpenTask, onPlanAt: widget.onPlanAt),
    ],
  );
}

/// Seven days, Monday first; the picked one is ink. Swipe for another week.
class _WeekStrip extends ConsumerWidget {
  const _WeekStrip({required this.week, required this.picked, required this.onPick, required this.onWeek});
  final String week;
  final String picked;
  final ValueChanged<String> onPick;
  final ValueChanged<int> onWeek;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final loc = MaterialLocalizations.of(context);
    final today = dayKey(ref.watch(clockProvider)());
    final planned = tasksPerDay(ref.watch(tasksProvider).value ?? const []);
    return Semantics(
      container: true,
      label: 'Week of ${loc.formatShortMonthDay(DateTime.parse(weekDays(week).first))}',
      explicitChildNodes: true,
      customSemanticsActions: {
        const CustomSemanticsAction(label: 'Previous week'): () => onWeek(-1),
        const CustomSemanticsAction(label: 'Next week'): () => onWeek(1),
      },
      child: GestureDetector(
        onHorizontalDragEnd: (e) {
          final v = e.primaryVelocity ?? 0;
          if (v.abs() < 200) return;
          HapticFeedback.selectionClick();
          onWeek(v < 0 ? 1 : -1);
        },
        child: MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.15,
          child: Row(
            spacing: 2,
            children: [
              for (final d in weekDays(week))
                Expanded(
                  child: Builder(
                    builder: (context) {
                      final date = DateTime.parse(d);
                      final on = d == picked;
                      return Semantics(
                        container: true,
                        button: true,
                        selected: on,
                        label:
                            '${loc.formatFullDate(date)}${d == today ? ', today' : ''}, '
                            '${(planned[d] ?? 0) == 0 ? 'nothing planned' : '${planned[d]} planned'}',
                        excludeSemantics: true,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () {
                            HapticFeedback.selectionClick();
                            onPick(d);
                          },
                          child: AnimatedContainer(
                            duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
                            height: 58,
                            decoration: ShapeDecoration(
                              color: on ? c.inverse : c.inverse.withValues(alpha: 0),
                              shape: smoothShape(OrvTokens.radiusMd),
                            ),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Text(
                                  const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][date.weekday - 1],
                                  style: OrvText.caption(l).copyWith(
                                    fontWeight: FontWeight.w400,
                                    color: on ? c.onInverse.withValues(alpha: 0.72) : c.text2,
                                  ),
                                ),
                                Text(
                                  '${date.day}',
                                  style: OrvText.body(l).copyWith(
                                    fontSize: 16,
                                    height: 1.2,
                                    fontWeight: FontWeight.w600,
                                    color: on ? c.onInverse : (d == today ? c.accentInk : c.text),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Plan my day" (spec 0002 M5, 0026 §1): the server proposes times for untimed tasks in the free gaps of [day];
/// nothing changes until the person accepts the preview.
Future<void> planDay(BuildContext context, WidgetRef ref, String day) async {
  final toaster = Toaster.of(context);
  try {
    final p = await ref.read(calendarActionsProvider).preview(day);
    if (!context.mounted) return;
    await showGlassSheet<void>(context, (_) => PlanSheet(plan: p));
  } on ApiError catch (e) {
    toaster.show(
      e.code == 'no_working_hours' ? 'Set your working hours first' : 'Couldn’t plan right now',
      body: e.code == 'no_working_hours' ? 'Settings → Working hours & reminders.' : null,
      tone: ToastTone.danger,
    );
  } catch (_) {
    toaster.show('Planning needs a connection', tone: ToastTone.danger);
  }
}

// ================================================================== the day by the hour

class DayGrid extends ConsumerStatefulWidget {
  const DayGrid({super.key, required this.day, required this.onOpenTask, required this.onPlanAt});
  final String day;
  final void Function(TaskItem) onOpenTask;
  final void Function(DateTime) onPlanAt;
  @override
  ConsumerState<DayGrid> createState() => _DayGridState();
}

class _Block {
  _Block(this.key, this.title, this.start, this.end, this.colour, {this.task, this.instance, this.join});
  final String key;
  final String title;
  final int start;
  final int end;
  final Color colour;
  final TaskItem? task;
  final Instance? instance;
  final String? join;
  int col = 0;
  int cols = 1;

  /// the least room a block takes on the grid, so two short ones after each other don't overlap
  int get drawnEnd => end - start < 34 ? start + 34 : end;
}

List<_Block> _layout(List<_Block> blocks) {
  blocks.sort((a, b) => a.start != b.start ? a.start.compareTo(b.start) : b.end.compareTo(a.end));
  var cluster = <_Block>[];
  var clusterEnd = -1;
  void flush() {
    final ends = <int>[];
    for (final b in cluster) {
      var col = ends.indexWhere((e) => e <= b.start);
      if (col == -1) {
        ends.add(b.drawnEnd);
        col = ends.length - 1;
      } else {
        ends[col] = b.drawnEnd;
      }
      b.col = col;
    }
    for (final b in cluster) {
      b.cols = ends.length;
    }
    cluster = [];
  }

  for (final b in blocks) {
    if (b.start >= clusterEnd && cluster.isNotEmpty) flush();
    cluster.add(b);
    if (b.drawnEnd > clusterEnd) clusterEnd = b.drawnEnd;
  }
  if (cluster.isNotEmpty) flush();
  return blocks;
}

/// The free stretch the grid offers: after the last thing of the day, else the first gap of an hour.
({int start, int end})? offerIn(List<({int start, int end})> busy, int from, int until) {
  final last = busy.fold(from, (m, b) => b.end > m ? b.end : m);
  // on the half hour, so the box starts clear of a short task's block
  final start = (last + 29) ~/ 30 * 30;
  if (until - start >= 60) return (start: start, end: start + 90 > until ? until : start + 90);
  final gap = freeRanges([(start: from, end: until)], busy, from: from).where((f) => f.end - f.start >= 60).firstOrNull;
  return gap == null ? null : (start: gap.start, end: gap.start + 90 > gap.end ? gap.end : gap.start + 90);
}

const _gutter = 52.0;

class _DayGridState extends ConsumerState<DayGrid> with Ticking {
  final _grid = GlobalKey();
  bool _whole = false;

  @override
  void didUpdateWidget(DayGrid old) {
    super.didUpdateWidget(old);
    if (old.day != widget.day) _whole = false;
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final day = widget.day;
    final now = ref.watch(clockProvider)();
    final tasks = ref.watch(tasksProvider).value ?? const <TaskItem>[];
    final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
    final events = ref.watch(eventsProvider).value ?? const <EventItem>[];
    final meetings = ref.watch(dayMeetingsProvider(day));
    final holidayIds = {
      for (final x in ref.watch(calendarsProvider).value ?? const <CalendarItem>[])
        if (x.holiday) x.id,
    };
    final isToday = dayKey(now) == day;
    final past = day.compareTo(dayKey(now)) < 0;
    final minute = now.hour * 60 + now.minute;
    final blocks = _layout([
      for (final m in meetings.timed)
        if (spanOn(m.instance, day) case final s?)
          _Block(
            'e-${m.instance.eventId}-${m.instance.occurrence}',
            m.instance.title,
            s.start,
            s.end,
            m.join != null ? c.onTime : labelColour(l, m.colour),
            instance: m.instance,
            join: m.join,
          ),
      for (final t in tasks)
        if (!t.done && t.moment != null && t.day == day)
          _Block(
            't-${t.id}',
            t.title,
            t.moment!.hour * 60 + t.moment!.minute,
            (t.moment!.hour * 60 + t.moment!.minute + (t.durationMin ?? 30)).clamp(0, 24 * 60),
            labelColour(l, projects.where((p) => p.id == t.projectId).firstOrNull?.colour ?? 'slate'),
            task: t,
          ),
    ]);
    final busy = [for (final b in blocks) (start: b.start, end: b.end)];
    // today starts at the hour that is on (or at what is still going on); the morning is one tap away
    final first = blocks.fold(isToday ? 24 * 60 : 7 * 60, (m, b) => b.start < m ? b.start : m) ~/ 60;
    final running = blocks
        .where((b) => b.end > minute && b.start < minute)
        .fold(minute, (m, b) => b.start < m ? b.start : m);
    final from = isToday && !_whole ? running ~/ 60 : (first < 7 ? first : 7);
    final folded = isToday && !_whole && now.hour > 7;
    final last = blocks.fold(23 * 60, (m, b) => b.drawnEnd > m ? b.drawnEnd : m);
    final to = ((last + 59) ~/ 60).clamp(from + 1, 24);
    final offer = past ? null : offerIn(busy, isToday ? minute : 9 * 60, to * 60);
    final unplaced = [
      for (final t in tasks)
        if (!t.done && t.moment == null && t.day != null && t.day!.compareTo(day) <= 0) t,
    ];
    double y(num m) => (m / 60 - from) * hourPx;
    int minuteAt(double dy) => ((dy / hourPx + from) * 60 ~/ 15 * 15).clamp(0, 24 * 60 - 15);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (meetings.allDay.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final a in meetings.allDay)
                  GestureDetector(
                    onTap: () => _openEvent(events, a),
                    child: AllDayChip(a, holiday: holidayIds.contains(a.calendarId)),
                  ),
              ],
            ),
          ),
        Container(
          padding: const EdgeInsets.fromLTRB(14, 6, 14, 6),
          decoration: ShapeDecoration(
            color: c.surface,
            shape: smoothShape(OrvTokens.radiusLg, side: BorderSide(color: c.line)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (folded)
                Align(
                  alignment: Alignment.centerLeft,
                  child: SectionButton(
                    label: 'Earlier today',
                    icon: LucideIcons.chevronUp,
                    onTap: () => setState(() => _whole = true),
                  ),
                )
              else
                const SizedBox(height: 10),
              MediaQuery.withClampedTextScaling(
                maxScaleFactor: 1.2,
                child: DragTarget<TaskItem>(
                  onAcceptWithDetails: (d) {
                    HapticFeedback.mediumImpact();
                    final box = _grid.currentContext!.findRenderObject()! as RenderBox;
                    TaskActs(context, ref).place(d.data, _at(day, minuteAt(box.globalToLocal(d.offset).dy)));
                  },
                  builder: (context, hover, _) => GestureDetector(
                    key: _grid,
                    behavior: HitTestBehavior.opaque,
                    onTapUp: (d) => widget.onPlanAt(_at(day, minuteAt(d.localPosition.dy))),
                    onLongPressStart: (d) {
                      HapticFeedback.mediumImpact();
                      showGlassSheet<void>(
                        context,
                        (_) => EventSheet(draft: EventDraft.blank(day, minuteAt(d.localPosition.dy))),
                      );
                    },
                    child: SizedBox(
                      height: (to - from) * hourPx + 12,
                      child: LayoutBuilder(
                        builder: (context, box) => Stack(
                          clipBehavior: Clip.none,
                          children: [
                            for (var h = from; h <= to; h++) ...[
                              Positioned(
                                top: y(h * 60),
                                left: _gutter - 14,
                                right: 0,
                                child: Container(height: 1, color: c.line),
                              ),
                              if (h < 24)
                                Positioned(
                                  top: y(h * 60) - 9,
                                  left: 0,
                                  child: Container(
                                    color: c.surface,
                                    padding: const EdgeInsets.only(right: 8),
                                    child: Text(
                                      hourWords(context, _at(day, h * 60)),
                                      style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400, height: 1.5),
                                    ),
                                  ),
                                ),
                            ],
                            if (offer != null)
                              Positioned(
                                top: y(offer.start) + 2,
                                height: (offer.end - offer.start) / 60 * hourPx - 4,
                                left: _gutter,
                                right: 0,
                                child: _Offer(
                                  words:
                                      'Free from ${clockWords(context, _at(day, offer.start))}. Tap to plan something.',
                                  hover: hover.isNotEmpty,
                                  onTap: () => widget.onPlanAt(_at(day, offer.start)),
                                ),
                              ),
                            for (final b in blocks)
                              if (b.drawnEnd > from * 60)
                                Positioned(
                                  top: y(b.start),
                                  height: (b.drawnEnd - b.start) / 60 * hourPx - 3,
                                  left: _gutter + b.col * (box.maxWidth - _gutter) / b.cols,
                                  width: (box.maxWidth - _gutter) / b.cols - (b.col < b.cols - 1 ? 4 : 0),
                                  child: _BlockTile(
                                    block: b,
                                    day: day,
                                    onTap: () =>
                                        b.task != null ? widget.onOpenTask(b.task!) : _openEvent(events, b.instance!),
                                  ),
                                ),
                            if (isToday)
                              Positioned(
                                top: y(minute) - 1,
                                left: _gutter - 6,
                                right: 0,
                                child: IgnorePointer(
                                  child: Semantics(
                                    label: 'Now, ${clockWords(context, now)}',
                                    child: Stack(
                                      clipBehavior: Clip.none,
                                      children: [
                                        Container(height: 2, color: c.danger),
                                        Positioned(
                                          left: -4,
                                          top: -3,
                                          child: Container(
                                            width: 8,
                                            height: 8,
                                            decoration: BoxDecoration(shape: BoxShape.circle, color: c.danger),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (unplaced.isNotEmpty)
          DaySection(
            title: 'Needs a time',
            icon: LucideIcons.clock,
            count: unplaced.length,
            children: [
              for (final t in unplaced)
                LongPressDraggable<TaskItem>(
                  data: t,
                  hapticFeedbackOnStart: true,
                  feedback: _Lifted(t.title),
                  child: _Unplaced(
                    task: t,
                    now: now,
                    onOpen: () => widget.onOpenTask(t),
                    onPlace: () {
                      final len = t.durationMin ?? 30;
                      final gap = freeRanges(
                        [(start: isToday ? (minute + 14) ~/ 15 * 15 : 9 * 60, end: 23 * 60)],
                        busy,
                        from: 0,
                      ).where((f) => f.end - f.start >= len).firstOrNull;
                      if (gap == null) {
                        Toaster.of(context).show('No free time left that day', low: true);
                      } else {
                        TaskActs(context, ref).place(t, _at(day, gap.start));
                      }
                    },
                  ),
                ),
            ],
          ),
        Row(
          spacing: 8,
          children: [
            Expanded(
              child: OrvButton(
                label: 'New event',
                variant: ButtonVariant.secondary,
                icon: LucideIcons.calendarPlus,
                onPressed: () => showGlassSheet<void>(
                  context,
                  (_) => EventSheet(
                    draft: EventDraft.blank(day, isToday ? (minute ~/ 60 + 1).clamp(0, 23) * 60 : 10 * 60),
                  ),
                ),
              ),
            ),
            Expanded(
              child: OrvButton(
                label: 'New meeting',
                semanticLabel: 'Schedule a meeting',
                variant: ButtonVariant.secondary,
                icon: LucideIcons.video,
                onPressed: () => openMeetingSheet(context),
              ),
            ),
          ],
        ),
      ],
    );
  }

  void _openEvent(List<EventItem> events, Instance i) =>
      showGlassSheet<void>(context, (_) => EventSheet(draft: EventDraft.from(events, i)));
}

/// A dashed free stretch that says what a tap does.
class _Offer extends StatelessWidget {
  const _Offer({required this.words, required this.hover, required this.onTap});
  final String words;
  final bool hover;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      button: true,
      label: words,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: CustomPaint(
          painter: _Dashed(hover ? l.c.accentFill : l.c.lineStrong, l.c.surface),
          child: Center(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              child: Text(
                words,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: OrvText.callout(l).copyWith(color: l.c.text2),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Dashed extends CustomPainter {
  _Dashed(this.colour, this.fill);
  final Color colour;

  /// covers the hour lines, so they don't run through the words
  final Color fill;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = colour
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    final path = Path()
      ..addRRect(RRect.fromRectAndRadius((Offset.zero & size).deflate(0.75), const Radius.circular(12)));
    canvas.drawPath(path, Paint()..color = fill);
    for (final m in path.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 8) {
        canvas.drawPath(m.extractPath(d, d + 4.5), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_Dashed old) => old.colour != colour;
}

/// What a task looks like under a finger.
class _Lifted extends StatelessWidget {
  const _Lifted(this.title);
  final String title;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Material(
      type: MaterialType.transparency,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 260),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: ShapeDecoration(
          color: l.dark ? l.c.raised : l.c.surface,
          shape: smoothShape(12, side: BorderSide(color: l.c.lineStrong)),
          shadows: OrvDepth.float(l),
        ),
        child: Text(
          title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
        ),
      ),
    );
  }
}

class _Unplaced extends StatelessWidget {
  const _Unplaced({required this.task, required this.now, required this.onOpen, required this.onPlace});
  final TaskItem task;
  final DateTime now;
  final VoidCallback onOpen;
  final VoidCallback onPlace;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return InkWell(
      onTap: onOpen,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 58),
        child: Row(
          children: [
            const SizedBox(width: 16),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      task.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.body(l).copyWith(fontWeight: FontWeight.w500, height: 1.35),
                    ),
                    TaskMeta(task: task, now: now),
                  ],
                ),
              ),
            ),
            Semantics(
              container: true,
              button: true,
              label: 'Place ${task.title}',
              excludeSemantics: true,
              child: SectionButton(label: 'Place', tone: l.c.accentInk, onTap: onPlace),
            ),
          ],
        ),
      ),
    );
  }
}

class _BlockTile extends ConsumerWidget {
  const _BlockTile({required this.block, required this.day, required this.onTap});
  final _Block block;
  final String day;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final b = block;
    final s = _hm(context, _at(day, b.start));
    final e = _hm(context, _at(day, b.end));
    final style = OrvText.callout(l).copyWith(color: b.colour, fontWeight: FontWeight.w500, height: 1.3);
    final tall = b.drawnEnd - b.start >= 55;
    final tile = Material(
      color: Color.alphaBlend(b.colour.withValues(alpha: l.dark ? 0.2 : 0.13), l.c.surface),
      shape: smoothShape(12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: EdgeInsets.fromLTRB(12, tall ? 8 : 0, 12, tall ? 6 : 0),
          child: Row(
            crossAxisAlignment: tall ? CrossAxisAlignment.start : CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Text(b.title, maxLines: tall ? 2 : 1, overflow: TextOverflow.ellipsis, style: style),
              ),
              if (b.cols < 3) ...[
                const SizedBox(width: 8),
                if (b.join != null)
                  Semantics(
                    container: true,
                    button: true,
                    label: 'Join ${b.title}',
                    excludeSemantics: true,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => ref.read(urlOpenerProvider)(Uri.parse(b.join!)),
                      child: Padding(
                        padding: const EdgeInsets.only(left: 14, top: 4, bottom: 4),
                        child: Text('Join', style: style.copyWith(fontSize: 13, fontWeight: FontWeight.w600)),
                      ),
                    ),
                  )
                else
                  Text(hm(b.end - b.start), style: style.copyWith(fontSize: 13, fontWeight: FontWeight.w400)),
              ],
            ],
          ),
        ),
      ),
    );
    final said = Semantics(
      container: true,
      button: true,
      label: '${b.title}, $s to $e${b.task != null ? ', task' : ''}',
      excludeSemantics: b.join == null,
      child: tile,
    );
    if (b.task == null) return said;
    // hold a task and drag it to another time
    return LongPressDraggable<TaskItem>(
      data: b.task,
      hapticFeedbackOnStart: true,
      feedback: OrvTheme(look: l, child: _Lifted(b.title)),
      childWhenDragging: Opacity(opacity: 0.4, child: said),
      child: said,
    );
  }
}

// ================================================================== event sheet

class EventDraft {
  EventDraft({
    required this.id,
    required this.seriesId,
    required this.occurrence,
    required this.isOverride,
    required this.title,
    required this.allDay,
    required this.day,
    required this.lastDay,
    required this.start,
    required this.end,
    required this.rrule,
    required this.location,
    required this.calendarId,
  });

  factory EventDraft.blank(String day, int minutes) => EventDraft(
    id: null,
    seriesId: null,
    occurrence: null,
    isOverride: false,
    title: '',
    allDay: false,
    day: day,
    lastDay: day,
    start: TimeOfDay(hour: minutes ~/ 60, minute: minutes % 60),
    end: TimeOfDay(hour: ((minutes + 60) ~/ 60).clamp(0, 23), minute: (minutes + 60) >= 24 * 60 ? 59 : minutes % 60),
    rrule: null,
    location: '',
    calendarId: null,
  );

  factory EventDraft.from(List<EventItem> events, Instance i) {
    final row = events.firstWhere((e) => e.id == i.eventId);
    final series = i.seriesId == null ? row : events.where((e) => e.id == i.seriesId).firstOrNull ?? row;
    return EventDraft(
      id: row.id,
      seriesId: i.seriesId,
      occurrence: i.occurrence,
      isOverride: row.recurringEventId != null,
      title: row.title,
      allDay: row.allDay,
      day: i.allDay ? i.startDate! : dayKey(i.start!),
      lastDay: i.allDay ? _shift(i.endDate!, -1) : dayKey(i.start!),
      start: i.start == null ? const TimeOfDay(hour: 9, minute: 0) : TimeOfDay.fromDateTime(i.start!),
      end: i.end == null ? const TimeOfDay(hour: 10, minute: 0) : TimeOfDay.fromDateTime(i.end!),
      rrule: series.rrule,
      location: row.location,
      calendarId: row.calendarId,
    );
  }

  final String? id;
  final String? seriesId;
  final String? occurrence;
  final bool isOverride;
  String title;
  bool allDay;
  String day;
  String lastDay;
  TimeOfDay start;
  TimeOfDay end;
  String? rrule;
  String location;
  String? calendarId;

  Map<String, dynamic> fields(String timeZone) {
    final d = DateTime.parse(day);
    final s = DateTime(d.year, d.month, d.day, start.hour, start.minute);
    var e = DateTime(d.year, d.month, d.day, end.hour, end.minute);
    if (!e.isAfter(s)) e = e.add(const Duration(days: 1)); // ends after midnight
    final last = lastDay.compareTo(day) < 0 ? day : lastDay;
    return {
      'title': title.trim(),
      'allDay': allDay,
      'start': allDay ? null : s.toUtc().toIso8601String(),
      'end': allDay ? null : e.toUtc().toIso8601String(),
      'startDate': allDay ? day : null,
      'endDate': allDay ? _shift(last, 1) : null,
      'location': location,
      'calendarId': calendarId,
      'timeZone': timeZone,
    };
  }
}

List<(String?, String)> repeatPresets(String day) {
  const codes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  final wd = codes[DateTime.parse(day).weekday - 1];
  return [
    (null, 'Doesn’t repeat'),
    ('FREQ=DAILY', 'Every day'),
    ('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday'),
    ('FREQ=WEEKLY;BYDAY=$wd', 'Every week'),
    ('FREQ=MONTHLY', 'Every month'),
    ('FREQ=YEARLY', 'Every year'),
  ];
}

class EventSheet extends ConsumerStatefulWidget {
  const EventSheet({super.key, required this.draft});
  final EventDraft draft;
  @override
  ConsumerState<EventSheet> createState() => _EventSheetState();
}

class _EventSheetState extends ConsumerState<EventSheet> {
  late final EventDraft _d = widget.draft;
  late final _title = TextEditingController(text: _d.title);
  late final _where = TextEditingController(text: _d.location);
  bool _all = false; // for a repeating event: change only this one (false) or all of them

  bool get _inSeries => _d.seriesId != null;

  @override
  void dispose() {
    _title.dispose();
    _where.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    _d
      ..title = _title.text
      ..location = _where.text;
    if (_d.title.trim().isEmpty) return;
    final tz = (ref.read(todaySettingsProvider).value?['timeZone'] as String?) ?? DateTime.now().timeZoneName;
    final f = _d.fields(tz);
    final actions = ref.read(calendarActionsProvider);
    final events = ref.read(eventsProvider).value ?? const <EventItem>[];
    if (_d.id == null) {
      await actions.addEvent({...f, 'rrule': _d.rrule});
    } else if (!_inSeries) {
      await actions.updateEvent(_d.id!, {...f, 'rrule': _d.rrule});
    } else if (!_all) {
      if (_d.isOverride) {
        await actions.updateEvent(_d.id!, f);
      } else {
        await actions.addEvent({...f, 'rrule': null, 'recurringEventId': _d.seriesId, 'originalStart': _d.occurrence});
      }
    } else {
      final series = events.firstWhere((e) => e.id == _d.seriesId);
      final patch = <String, dynamic>{
        'title': f['title'],
        'location': f['location'],
        'calendarId': f['calendarId'],
        'rrule': _d.rrule,
      };
      if (!series.allDay && _d.occurrence != null && series.start != null && f['start'] != null) {
        final delta = DateTime.parse(f['start'] as String).difference(DateTime.parse(_d.occurrence!));
        final len = DateTime.parse(f['end'] as String).difference(DateTime.parse(f['start'] as String));
        final s = series.start!.add(delta);
        patch['start'] = s.toUtc().toIso8601String();
        patch['end'] = s.add(len).toUtc().toIso8601String();
      }
      await actions.updateEvent(series.id, patch);
    }
    if (mounted) Navigator.of(context).pop();
  }

  Future<void> _delete() async {
    final actions = ref.read(calendarActionsProvider);
    final events = ref.read(eventsProvider).value ?? const <EventItem>[];
    if (_inSeries && !_all) {
      final series = events.firstWhere((e) => e.id == _d.seriesId);
      await actions.removeOccurrence(
        series,
        _d.occurrence!,
        override: _d.isOverride ? events.firstWhere((e) => e.id == _d.id) : null,
      );
    } else {
      await actions.removeSeries(_d.seriesId ?? _d.id!, events);
    }
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final calendars = [
      for (final c in ref.watch(calendarsProvider).value ?? const <CalendarItem>[])
        if (c.writable) c,
    ];
    ChoiceChip chip(String label, bool on, VoidCallback tap) => ChoiceChip(
      label: Text(label),
      selected: on,
      showCheckmark: false,
      onSelected: (_) => setState(tap),
      selectedColor: l.c.accentSoft,
      side: BorderSide(color: on ? l.c.accentFill : l.c.line),
      backgroundColor: Colors.transparent,
    );
    Future<void> pickDate(bool last) async {
      final cur = DateTime.parse(last ? _d.lastDay : _d.day);
      final d = await showDatePicker(
        context: context,
        initialDate: cur,
        firstDate: DateTime(cur.year - 5),
        lastDate: DateTime(cur.year + 10),
      );
      if (d != null) setState(() => last ? _d.lastDay = dayKey(d) : _d.day = dayKey(d));
    }

    Future<void> pickTime(bool end) async {
      final t = await showTimePicker(context: context, initialTime: end ? _d.end : _d.start);
      if (t == null) return;
      setState(() {
        if (end) {
          _d.end = t;
        } else {
          final len = (_d.end.hour * 60 + _d.end.minute) - (_d.start.hour * 60 + _d.start.minute);
          final e = (t.hour * 60 + t.minute + (len > 15 ? len : 60)).clamp(0, 24 * 60 - 1);
          _d
            ..start = t
            ..end = TimeOfDay(hour: e ~/ 60, minute: e % 60);
        }
      });
    }

    return StickySheet(
      title: _d.id == null ? 'New event' : 'Event',
      footer: Row(
        children: [
          if (_d.id != null)
            OrvButton(
              label: 'Delete',
              small: true,
              variant: ButtonVariant.danger,
              icon: LucideIcons.trash2,
              onPressed: _delete,
            ),
          const Spacer(),
          OrvButton(label: 'Save', variant: ButtonVariant.primary, onPressed: _save),
        ],
      ),
      children: [
        OrvField(label: 'Title', controller: _title),
        OrvSwitchRow(label: 'All day', value: _d.allDay, onChanged: (v) => setState(() => _d.allDay = v)),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            OrvButton(
              label: loc.formatMediumDate(DateTime.parse(_d.day)),
              small: true,
              variant: ButtonVariant.secondary,
              icon: LucideIcons.calendar,
              onPressed: () => pickDate(false),
            ),
            if (_d.allDay)
              OrvButton(
                label: 'until ${loc.formatMediumDate(DateTime.parse(_d.lastDay))}',
                small: true,
                variant: ButtonVariant.secondary,
                onPressed: () => pickDate(true),
              )
            else ...[
              OrvButton(
                label: 'Starts ${_d.start.format(context)}',
                small: true,
                variant: ButtonVariant.secondary,
                onPressed: () => pickTime(false),
              ),
              OrvButton(
                label: 'Ends ${_d.end.format(context)}',
                small: true,
                variant: ButtonVariant.secondary,
                onPressed: () => pickTime(true),
              ),
            ],
          ],
        ),
        const SizedBox(height: 12),
        Text('Repeat', style: OrvText.label(l)),
        const SizedBox(height: 4),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final (v, name) in repeatPresets(_d.day))
              if (!_inSeries || _all || v == _d.rrule) chip(name, _d.rrule == v, () => _d.rrule = v),
            if (_d.rrule != null && !repeatPresets(_d.day).any((p) => p.$1 == _d.rrule)) chip('Custom', true, () {}),
          ],
        ),
        if (calendars.isNotEmpty) ...[
          const SizedBox(height: 12),
          Text('Calendar', style: OrvText.label(l)),
          const SizedBox(height: 4),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              chip('ORVYN', _d.calendarId == null, () => _d.calendarId = null),
              for (final c in calendars) chip(c.name, _d.calendarId == c.id, () => _d.calendarId = c.id),
            ],
          ),
        ],
        const SizedBox(height: 12),
        OrvField(label: 'Where', controller: _where),
        if (_inSeries) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 6,
            children: [chip('Only this one', !_all, () => _all = false), chip('All of them', _all, () => _all = true)],
          ),
        ],
      ],
    );
  }
}

// ================================================================== plan preview

class PlanSheet extends ConsumerWidget {
  const PlanSheet({super.key, required this.plan});
  final DayPlan plan;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final placed = plan.placed;
    final unplaced = plan.unplaced;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 18, 20, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Your plan', style: OrvText.heading(l)),
          const SizedBox(height: 4),
          Text(
            'Inside your working hours, around your events, with your gaps. Nothing changes until you accept.',
            style: OrvText.muted(l),
          ),
          const SizedBox(height: 12),
          if (placed.isEmpty) Text('Nothing to place for this day.', style: OrvText.muted(l)),
          for (final p in placed)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Glass(
                padding: const EdgeInsets.all(12),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 72,
                      child: Text(_hm(context, p.start), style: OrvText.body(l).copyWith(color: l.accent)),
                    ),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(p.title, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                          Text(p.reason, style: OrvText.muted(l)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (unplaced.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text('Didn’t fit', style: OrvText.label(l)),
            for (final u in unplaced) Text('${u.title} — ${u.reason}', style: OrvText.muted(l)),
          ],
          const SizedBox(height: 16),
          Row(
            children: [
              OrvButton(
                label: 'Not now',
                small: true,
                variant: ButtonVariant.ghost,
                onPressed: () => Navigator.of(context).pop(),
              ),
              const Spacer(),
              OrvButton(
                label: 'Accept plan',
                variant: ButtonVariant.primary,
                icon: LucideIcons.sparkles,
                onPressed: placed.isEmpty
                    ? null
                    : () async {
                        final toaster = Toaster.of(context);
                        final nav = Navigator.of(context);
                        await ref.read(calendarActionsProvider).accept(plan);
                        toaster.show(
                          'Planned ${placed.length} task${placed.length == 1 ? '' : 's'}',
                          tone: ToastTone.success,
                        );
                        nav.pop();
                      },
              ),
            ],
          ),
        ],
      ),
    );
  }
}
