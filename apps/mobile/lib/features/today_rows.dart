import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/repeat.dart';
import '../app/state.dart';
import '../app/task_moves.dart' as moves;
import '../app/task_query.dart' show checklistProgress;
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'schedule.dart';
import 'sheets.dart';
import 'task_sheet.dart';
import 'today_calendar.dart' show EventDraft, EventSheet, labelColour;
import 'today_kit.dart';
import 'today_move.dart';

/// `8:30 PM`, or `20:30` when the phone uses 24 hours.
String clockWords(BuildContext context, DateTime d) =>
    MaterialLocalizations.of(context)
        .formatTimeOfDay(TimeOfDay.fromDateTime(d), alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context));

/// `8 PM` for a whole hour.
String hourWords(BuildContext context, DateTime d) => MediaQuery.alwaysUse24HourFormatOf(context)
    ? clockWords(context, d)
    : clockWords(context, d).replaceFirst(':00', '');

/// "once", "3 times"
String timesWords(int n) => n == 1 ? 'once' : '$n times';

/// Everything a tap can do to a task (spec 0033 §4), each with an Undo that puts back all it touched. Made before
/// anything is awaited, so it works after its row is gone.
class TaskActs {
  TaskActs(BuildContext context, WidgetRef ref, {bool quiet = false})
    : _toaster = quiet ? null : Toaster.of(context),
      _actions = ref.read(todayActionsProvider),
      _now = ref.read(clockProvider),
      _clock = ((d) => clockWords(context, d));
  final ToasterState? _toaster;
  final TodayActions _actions;
  final DateTime Function() _now;
  final String Function(DateTime) _clock;

  Future<VoidCallback> _change(TaskItem t, Map<String, dynamic> fields, String said) async {
    // for a repeating task this also brings this occurrence back
    final before = <String, dynamic>{
      for (final k in ['dueDate', 'dueAt', 'scheduledStart', 'completedAt', 'skipReason']) k: t.data[k],
      'moves': t.moves,
      'skipped': t.skipped,
      if (t.repeats) 'checklist': t.data['checklist'] ?? const <dynamic>[],
      if (fields.containsKey('durationMin')) 'durationMin': t.durationMin,
    };
    void undo() => unawaited(_actions.update(t.id, before));
    await _actions.update(t.id, fields);
    _toaster?.show(said, body: t.title, action: 'Undo', onAction: undo, low: true);
    return undo;
  }

  String _to(String day) {
    final w = dayWords(day, _now());
    return 'Moved to ${w == 'Today' || w == 'Tomorrow' ? w.toLowerCase() : w}';
  }

  Future<VoidCallback> finish(TaskItem t) {
    final now = _now();
    final day = t.day ?? t.deadline;
    final late = day != null && dayKey(now).compareTo(day) > 0;
    return _change(t, {
      'completedAt': now.toUtc().toIso8601String(),
      'skipped': false,
      'skipReason': null,
    }, late ? 'Done, a little late' : 'Done on time');
  }

  Future<void> reopen(TaskItem t) => _actions.complete(t.id, false);
  Future<void> toggleDone(TaskItem t) async {
    if (t.done) {
      await reopen(t);
    } else {
      await finish(t);
    }
  }

  Future<VoidCallback> moveTo(TaskItem t, String day) => _change(t, moves.onDay(t, day, _now()), _to(day));
  Future<VoidCallback> moveAt(TaskItem t, DateTime at) {
    final said = 'Moved to ${_clock(at)}';
    return _change(t, moves.atTime(at), said);
  }

  /// dropped on the calendar
  Future<VoidCallback> place(TaskItem t, DateTime at) {
    final said = 'Moved to ${_clock(at)}';
    return _change(t, {...moves.placeAt(t, at), 'durationMin': t.durationMin ?? 30}, said);
  }

  Future<VoidCallback> someday(TaskItem t) => _change(t, moves.someday, 'Waiting in your Inbox');
  Future<VoidCallback> skip(TaskItem t, String? reason) =>
      _change(t, skipFields(_now(), reason), 'Skipped. It counts in Review.');
}

/// What every row needs to know, passed down once.
class RowCtx {
  const RowCtx({
    required this.now,
    required this.selecting,
    required this.picked,
    required this.onOpen,
    required this.onHold,
  });
  final DateTime now;
  final bool selecting;
  final Set<String> picked;
  final ValueChanged<TaskItem> onOpen;
  final ValueChanged<TaskItem> onHold;
}

/// A card with a title row and rows under hairlines. Overdue differs by its border alone (spec 0033 §3).
class DaySection extends StatelessWidget {
  const DaySection({
    super.key,
    required this.title,
    required this.icon,
    required this.count,
    required this.children,
    this.warning = false,
    this.extra,
    this.empty,
  });
  final String title;
  final IconData icon;
  final int count;
  final bool warning;
  final Widget? extra;
  final List<Widget> children;
  final String? empty;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final ink = warning ? c.warning : c.text;
    final side = warning ? BorderSide(color: c.warningLine, width: 1.5) : BorderSide(color: c.line);
    return Semantics(
      container: true,
      label: '$title list',
      explicitChildNodes: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        decoration: ShapeDecoration(color: c.surface, shape: smoothShape(OrvTokens.radiusLg)),
        // the border is drawn over the rows, so a swiped one slides under it
        foregroundDecoration: ShapeDecoration(shape: smoothShape(OrvTokens.radiusLg, side: side)),
        child: ClipRSuperellipse(
          borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
          child: Material(
            type: MaterialType.transparency,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: OrvTokens.sizeTouch),
                  child: Padding(
                    padding: const EdgeInsets.only(left: 14, right: 4),
                    child: Row(
                      children: [
                        Icon(icon, size: 17, color: ink),
                        const SizedBox(width: 9),
                        Expanded(
                          child: Row(
                            children: [
                              Flexible(
                                child: Semantics(
                                  header: true,
                                  child: Text(
                                    title,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: OrvText.body(l)
                                        .copyWith(fontSize: 15, fontWeight: FontWeight.w600, color: ink),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 9),
                              if (count > 0) Text('$count', style: OrvText.small(l)),
                            ],
                          ),
                        ),
                        // with large text it gets smaller rather than run off the card
                        if (extra != null)
                          Flexible(
                            fit: FlexFit.tight,
                            child: Align(
                              alignment: Alignment.centerRight,
                              child: FittedBox(fit: BoxFit.scaleDown, child: extra),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                for (final w in children)
                  // a Container keeps the hairline clear of the row, whose own surface would cover it
                  Container(
                    decoration: BoxDecoration(
                      border: Border(top: BorderSide(color: c.line)),
                    ),
                    child: w,
                  ),
                if (count == 0 && empty != null)
                  Container(
                    decoration: BoxDecoration(
                      border: Border(top: BorderSide(color: c.line)),
                    ),
                    padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
                    child: Text(empty!, style: OrvText.small(l)),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The small text button at the right of a section's title.
class SectionButton extends StatelessWidget {
  const SectionButton({super.key, required this.label, required this.onTap, this.icon, this.after, this.tone});
  final String label;
  final VoidCallback onTap;
  final IconData? icon;
  final IconData? after;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = tone ?? l.c.text2;
    return Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        customBorder: smoothShape(OrvTokens.radiusSm),
        onTap: onTap,
        child: SizedBox(
          height: OrvTokens.sizeTouch,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (icon != null) ...[Icon(icon, size: 15, color: c), const SizedBox(width: 6)],
                Text(
                  label,
                  style: OrvText.small(l)
                      .copyWith(color: c, fontWeight: tone == null ? FontWeight.w500 : FontWeight.w600),
                ),
                if (after != null) ...[const SizedBox(width: 5), Icon(after, size: 15, color: c)],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

const _few = 8;

/// A long group shows its first rows; the rest is one tap away.
class MoreRows extends StatefulWidget {
  const MoreRows({super.key, required this.count, required this.builder});
  final int count;
  final Widget Function(List<Widget> Function(List<Widget> rows) cut) builder;
  @override
  State<MoreRows> createState() => _MoreRowsState();
}

class _MoreRowsState extends State<MoreRows> {
  bool _all = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final rest = widget.count - _few;
    return widget.builder(
      (rows) => [
        ...(_all || rest <= 2 ? rows : rows.take(_few)),
        if (rest > 2)
          InkWell(
            onTap: () => setState(() => _all = !_all),
            child: SizedBox(
              height: OrvTokens.sizeTouch,
              child: Center(
                child: Text(
                  _all ? 'Show fewer' : 'Show $rest more',
                  style: OrvText.small(l).copyWith(fontWeight: FontWeight.w500),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// Upcoming, a day at a time (spec 0033 §3): a quiet heading per day, then that day's tasks, which don't say their
/// day again. The first days show until there are about eight tasks; the rest is one tap away. Not shown when empty.
class UpcomingSection extends StatefulWidget {
  const UpcomingSection({super.key, required this.tasks, required this.row});
  final List<TaskItem> tasks;
  final RowCtx row;
  @override
  State<UpcomingSection> createState() => _UpcomingSectionState();
}

class _UpcomingSectionState extends State<UpcomingSection> {
  bool _all = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    if (widget.tasks.isEmpty) return const SizedBox.shrink();
    final days = <String, List<TaskItem>>{};
    for (final t in widget.tasks) {
      (days[t.day ?? t.deadline ?? ''] ??= []).add(t);
    }
    final groups = days.entries.toList();
    var cut = groups.length;
    var n = 0;
    for (var i = 0; i < groups.length; i++) {
      n += groups[i].value.length;
      if (n >= _few) {
        cut = i + 1;
        break;
      }
    }
    final rest = groups.skip(cut).toList();
    final restCount = rest.fold<int>(0, (n, e) => n + e.value.length);
    final shown = _all ? groups : groups.take(cut);
    return DaySection(
      title: 'Upcoming',
      icon: LucideIcons.calendarDays,
      count: widget.tasks.length,
      children: [
        for (final g in shown) ...[
          DayHeading(key: ValueKey('day-${g.key}'), day: g.key, now: widget.row.now, count: g.value.length),
          for (final t in g.value) TaskRow(key: ValueKey(t.id), task: t, row: widget.row, day: g.key),
        ],
        if (restCount > 0)
          InkWell(
            onTap: () => setState(() => _all = !_all),
            child: SizedBox(
              height: OrvTokens.sizeTouch,
              child: Center(
                child: Text(
                  _all
                      ? 'Show fewer days'
                      : 'Show $restCount more, through ${dayHeading(rest.last.key, widget.row.now).$1}',
                  style: OrvText.small(l).copyWith(fontWeight: FontWeight.w500),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// A day's heading inside Upcoming: "Tomorrow  Wed 23 Dec" on a faint wash, and how many tasks it has.
class DayHeading extends StatelessWidget {
  const DayHeading({super.key, required this.day, required this.now, required this.count});
  final String day;
  final DateTime now;
  final int count;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final (name, sub) = dayHeading(day, now);
    return Semantics(
      header: true,
      label: '$name, $sub, $count ${count == 1 ? 'task' : 'tasks'}',
      excludeSemantics: true,
      child: Container(
        color: c.text.withValues(alpha: 0.05),
        constraints: const BoxConstraints(minHeight: 36),
        padding: const EdgeInsets.fromLTRB(16, 7, 16, 7),
        child: Row(
          children: [
            Text(
              name,
              style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: c.text),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: OrvText.small(l)),
            ),
            Text('$count', style: OrvText.caption(l).copyWith(color: c.text3)),
          ],
        ),
      ),
    );
  }
}

/// The words under a task's title: its project's dot, then when, how long and where, joined by commas; quiet facts
/// follow with a gap.
class TaskMeta extends ConsumerWidget {
  const TaskMeta({super.key, required this.task, required this.now, this.day});
  final TaskItem task;
  final DateTime now;

  /// the day being shown: it isn't said again
  final String? day;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final t = task;
    final project = (ref.watch(projectsProvider).value ?? const <ProjectItem>[])
        .where((p) => p.id == t.projectId)
        .firstOrNull;
    final today = dayKey(now);
    final late = !t.done && t.day != null && t.day!.compareTo(today) < 0;
    final tone = late ? c.warning : c.text2;
    final style = OrvText.small(l).copyWith(color: tone);
    final main = [
      if (t.day != null && t.day != (day ?? today)) dayWords(t.day!, now),
      if (t.moment != null) clockWords(context, t.moment!),
      if (t.durationMin != null) hm(t.durationMin!),
      if (project != null) project.name,
    ].join(', ');
    final dl = deadlineTone(t.deadline, now);
    final prog = checklistProgress(t);
    final spec = t.rrule == null ? null : parseRepeat(t.rrule!);
    Widget fact(IconData? i, String s, {Color? tone, String? label}) => Semantics(
      label: label,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (i != null) Icon(i, size: 12, color: tone ?? c.text3),
          if (i != null && s.isNotEmpty) const SizedBox(width: 3),
          if (s.isNotEmpty)
            Flexible(
              child: Text(s, style: OrvText.small(l).copyWith(color: tone)),
            ),
        ],
      ),
    );
    final facts = <Widget>[
      if (main.isNotEmpty)
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 7,
              height: 7,
              margin: const EdgeInsets.only(right: 7),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: project == null ? c.lineStrong : labelColour(l, project.colour),
              ),
            ),
            Flexible(child: Text(main, style: style)),
          ],
        ),
      if (t.status == 'doing') fact(null, 'Doing', tone: c.accentInk),
      if (t.repeats) fact(LucideIcons.repeat, '', label: spec == null ? 'Repeats' : 'Repeats: ${describeSpec(spec)}'),
      if (t.moves > 0) fact(null, 'Moved ${timesWords(t.moves)}'),
      if (t.deadline != null)
        fact(
          LucideIcons.flagTriangleRight,
          'by ${dayWords(t.deadline!, now)}',
          tone: dl == 'past' ? c.danger : (dl == 'near' ? c.warning : null),
        ),
      if (prog.total > 0) fact(LucideIcons.listChecks, '${prog.done}/${prog.total}'),
      if (t.notes.trim().isNotEmpty) fact(LucideIcons.stickyNote, '', label: 'Has notes'),
      if (t.priority > 0)
        fact(
          LucideIcons.flag,
          '',
          tone: [null, c.text3, c.warning, c.danger][t.priority.clamp(0, 3)],
          label: ['', 'Low priority', 'Medium priority', 'High priority'][t.priority.clamp(0, 3)],
        ),
      for (final tag in t.tags.take(2)) fact(null, '#$tag'),
    ];
    if (facts.isEmpty) return const SizedBox.shrink();
    return Wrap(spacing: 9, runSpacing: 1, crossAxisAlignment: WrapCrossAlignment.center, children: facts);
  }
}

/// One task (spec 0033 §3): the box, the title and its facts, and Move or skip. Swipe right: done. Swipe left: Move
/// or skip. Hold: select.
class TaskRow extends ConsumerWidget {
  const TaskRow({super.key, required this.task, required this.row, this.day, this.warning = false});
  final TaskItem task;
  final RowCtx row;
  final String? day;
  final bool warning;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final t = task;
    final selected = row.picked.contains(t.id);
    final body = Material(
      color: selected ? c.selected : c.surface,
      child: InkWell(
        onTap: () => row.onOpen(t),
        onLongPress: () {
          HapticFeedback.mediumImpact();
          row.onHold(t);
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 58),
          child: Row(
            children: [
              const SizedBox(width: 2),
              AnimatedSwitcher(
                duration: OrvTokens.durationFast,
                transitionBuilder: (w, a) => ScaleTransition(scale: a, child: w),
                child: row.selecting
                    ? SelectBox(key: const ValueKey('box'), on: selected, onTap: () => row.onOpen(t))
                    : CompleteCircle(
                        key: const ValueKey('circle'),
                        done: false,
                        size: 22,
                        doing: t.status == 'doing',
                        tone: warning ? c.warning : null,
                        label: 'Complete ${t.title}',
                        onTap: () => TaskActs(context, ref).finish(t),
                      ),
              ),
              const SizedBox(width: 2),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        t.title,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500, height: 1.35),
                      ),
                      TaskMeta(task: t, now: row.now, day: day),
                    ],
                  ),
                ),
              ),
              if (row.selecting)
                const SizedBox(width: 14)
              else
                OrvIconButton(
                  icon: LucideIcons.skipForward,
                  label: 'Move or skip ${t.title}',
                  bare: true,
                  onTap: () => openMoveSheet(context, t),
                ),
            ],
          ),
        ),
      ),
    );
    if (row.selecting) return body;
    Widget under(Alignment a, Color fill, List<Widget> children) => Container(
      color: fill,
      alignment: a,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      child: IconTheme(
        data: IconThemeData(size: 20, color: c.onInverse),
        child: DefaultTextStyle(
          style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, color: c.onInverse),
          child: Row(mainAxisSize: MainAxisSize.min, spacing: 8, children: children),
        ),
      ),
    );
    return Dismissible(
      key: ValueKey('swipe-${t.id}'),
      dismissThresholds: const {DismissDirection.startToEnd: 0.25, DismissDirection.endToStart: 0.25},
      background: under(Alignment.centerLeft, c.onTime, const [Icon(LucideIcons.check), Text('Done')]),
      secondaryBackground: under(Alignment.centerRight, c.skipped, const [
        Text('Move or skip'),
        Icon(LucideIcons.skipForward),
      ]),
      // the row moves by itself when the data changes
      confirmDismiss: (dir) async {
        unawaited(HapticFeedback.mediumImpact());
        if (dir == DismissDirection.startToEnd) {
          await TaskActs(context, ref).finish(t);
        } else {
          unawaited(openMoveSheet(context, t));
        }
        return false;
      },
      child: body,
    );
  }
}

/// A closed task: how it ended, and Reopen.
class ClosedRow extends ConsumerWidget {
  const ClosedRow({super.key, required this.task, required this.row});
  final TaskItem task;
  final RowCtx row;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final how = howEnded(task);
    final tone = task.skipped ? c.skipped : (how == 'Late' ? c.late : c.onTime);
    return InkWell(
      onTap: () => row.onOpen(task),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 52),
        child: Row(
          children: [
            SizedBox(
              width: 48,
              child: Icon(task.skipped ? LucideIcons.skipForward : LucideIcons.check, size: 19, color: tone),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      task.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.callout(l).copyWith(height: 1.35),
                    ),
                    Text('$how, ${clockWords(context, task.completedAt!)}', style: OrvText.small(l)),
                  ],
                ),
              ),
            ),
            if (!row.selecting)
              Semantics(
                container: true,
                label: 'Reopen ${task.title}',
                button: true,
                excludeSemantics: true,
                child: SectionButton(label: 'Reopen', onTap: () => TaskActs(context, ref).reopen(task)),
              ),
          ],
        ),
      ),
    );
  }
}

String _service(String link) => switch (link) {
  _ when link.contains('meet.google') => 'Google Meet',
  _ when link.contains('zoom.us') => 'Zoom',
  _ when link.contains('teams.') => 'Teams',
  _ when link.contains('webex') => 'Webex',
  _ => 'Call',
};

/// A meeting among the day's tasks: when, how long, where, and Join. Hold it for a follow-up or its link.
class DayMeetingRow extends ConsumerWidget {
  const DayMeetingRow({super.key, required this.meeting, required this.now, required this.day});
  final Meeting meeting;
  final DateTime now;
  final String day;

  void _open(BuildContext context, WidgetRef ref) {
    final events = ref.read(eventsProvider).value ?? const <EventItem>[];
    showGlassSheet<void>(context, (_) => EventSheet(draft: EventDraft.from(events, meeting.instance)));
  }

  Future<void> _more(BuildContext context, WidgetRef ref) async {
    unawaited(HapticFeedback.mediumImpact());
    final toaster = Toaster.of(context);
    final link = meeting.join;
    final v = await pickOne<String>(context, meeting.instance.title, [
      const PickOption('open', 'Open the event', icon: LucideIcons.calendar),
      const PickOption('follow', 'Make a follow-up task', icon: LucideIcons.listPlus),
      if (link != null) const PickOption('copy', 'Copy the link', icon: LucideIcons.copy),
    ]);
    if (!context.mounted) return;
    if (v == 'open') _open(context, ref);
    if (v == 'follow') {
      await openTaskSheet(context, null, initial: {'title': 'Follow up: ${meeting.instance.title}', 'dueDate': day});
    }
    if (v == 'copy') {
      await Clipboard.setData(ClipboardData(text: link!));
      toaster.show('Link copied', tone: ToastTone.success);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final m = meeting;
    final st = m.stateAt(now);
    final ended = st == MeetingState.ended;
    final place = m.join != null ? _service(m.join!) : (m.event?.location ?? '');
    final status = switch (st) {
      MeetingState.now => 'Now, ends in ${hm(m.end.difference(now).inMinutes + 1)}',
      MeetingState.soon => 'In ${m.start.difference(now).inMinutes < 1 ? 1 : m.start.difference(now).inMinutes} min',
      MeetingState.ended => 'Ended',
      MeetingState.upcoming => null,
    };
    return Opacity(
      opacity: ended ? 0.55 : 1,
      child: Semantics(
        onLongPressHint: 'more choices',
        child: InkWell(
          onTap: () => _open(context, ref),
          onLongPress: () => _more(context, ref),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 58),
            child: Row(
              children: [
                SizedBox(
                  width: 48,
                  child: Icon(m.join != null ? LucideIcons.video : LucideIcons.calendar, size: 20, color: c.onTime),
                ),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          m.instance.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500, height: 1.35),
                        ),
                        Text(
                          [clockWords(context, m.start), hm(m.minutes), if (place.isNotEmpty) place].join(', '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: OrvText.small(l),
                        ),
                        if (status != null)
                          Text(
                            status,
                            style: OrvText.small(
                              l,
                            ).copyWith(fontWeight: ended ? null : FontWeight.w600, color: ended ? null : c.accentInk),
                          ),
                      ],
                    ),
                  ),
                ),
                if (m.join != null && !ended)
                  Padding(
                    padding: const EdgeInsets.only(left: 8, right: 12),
                    child: JoinButton(link: m.join!, title: m.instance.title, strong: st != MeetingState.upcoming),
                  )
                else
                  const SizedBox(width: 14),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Opens the call. Quiet blue ahead of time, filled when it is about to start or on.
class JoinButton extends ConsumerWidget {
  const JoinButton({super.key, required this.link, required this.title, this.strong = false});
  final String link;
  final String title;
  final bool strong;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    return Semantics(
      container: true,
      button: true,
      label: 'Join $title',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => ref.read(urlOpenerProvider)(Uri.parse(link)),
        child: SizedBox(
          height: OrvTokens.sizeTouch,
          child: Center(
            child: Container(
              height: 36,
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: ShapeDecoration(
                color: strong ? c.onTime : l.tint(c.onTime),
                shape: smoothShape(OrvTokens.radiusSm + 2),
              ),
              child: Text(
                'Join',
                style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, color: strong ? c.onInverse : c.onTime),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class SelectBox extends StatelessWidget {
  const SelectBox({super.key, required this.on, required this.onTap});
  final bool on;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      checked: on,
      button: true,
      label: on ? 'Selected' : 'Not selected',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox.square(
          dimension: OrvTokens.sizeTouch,
          child: Center(
            child: OrvCheck(on: on, size: 22, tone: on ? l.c.accentFill : null),
          ),
        ),
      ),
    );
  }
}
