import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/day_timeline.dart';
import '../app/state.dart';
import '../app/task_moves.dart' show onDay, someday;
import '../app/task_query.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'clickup.dart' show TimerPill;
import 'connections.dart';
import 'quick_add.dart';
import 'schedule.dart';
import 'sheets.dart';
import 'task_board.dart';
import 'task_sheet.dart';
import 'task_tools.dart';
import 'today_arc.dart';
import 'today_calendar.dart';
import 'today_header.dart';
import 'today_kit.dart';
import 'today_review.dart';
import 'today_rows.dart';
import 'today_settle.dart';
import 'tools.dart';

export 'task_sheet.dart' show openTaskSheet;

/// Today (spec 0033): the day as an arc, then List · Board · Calendar · Review. The List holds what is overdue, the
/// day itself, and everything else under it. The title and the date live in the shell's top band ([TodayTitle]);
/// quick add is pinned above the dock.
class TodayScreen extends ConsumerStatefulWidget {
  const TodayScreen({super.key});
  @override
  ConsumerState<TodayScreen> createState() => _TodayScreenState();
}

class _TodayScreenState extends ConsumerState<TodayScreen> {
  /// one of [todayViews]
  String _view = todayViews.first;
  bool _viewTouched = false;
  TaskQuery _query = TaskQuery.empty;
  bool _selecting = false;
  bool _searching = false;

  /// every closed task by day, instead of the List
  bool _history = false;

  /// ended meetings are folded until asked for
  bool _earlier = false;

  /// the arc has scrolled away
  bool _slim = false;
  final _picked = <String>{};
  final _quick = GlobalKey<QuickAddState>();
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      final slim = _scroll.offset > 170;
      if (slim != _slim) setState(() => _slim = slim);
    });
    ref.read(storeProvider).read(todayViewKey).then((v) {
      if (mounted && v != null && !_viewTouched) setState(() => _view = readTodayView(v));
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _setView(String v) {
    _viewTouched = true;
    setState(() {
      _view = v;
      _history = false;
    });
    ref.read(storeProvider).write(todayViewKey, v);
  }

  void _setSelecting(bool v, {String? first}) {
    unawaited(HapticFeedback.selectionClick());
    setState(() {
      _selecting = v;
      _picked.clear();
      if (v && first != null) _picked.add(first);
    });
  }

  void _toggle(TaskItem t) {
    HapticFeedback.selectionClick();
    setState(() => _picked.contains(t.id) ? _picked.remove(t.id) : _picked.add(t.id));
  }

  void _search() {
    if (_view != 'list' && _view != 'board') {
      _setView('list');
      setState(() => _searching = true);
      return;
    }
    setState(() {
      if (_searching) _query = TaskQuery.empty;
      _searching = !_searching;
    });
  }

  @override
  Widget build(BuildContext context) {
    final now = ref.watch(clockProvider)();
    final today = dayKey(now);
    final day = ref.watch(pickedDayProvider) ?? today;
    final isToday = day == today;
    final tasks = ref.watch(tasksProvider);
    final all = tasks.value ?? const <TaskItem>[];
    final bottom = MediaQuery.paddingOf(context).bottom;
    final listing = _view == 'list' && !_history;
    ref.listen(pickedDayProvider, (_, _) {
      setState(() {
        _picked.clear();
        _selecting = false;
        _history = false;
        _earlier = false;
      });
    });
    return OrvModule(
      module: 'today',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          return PopScope(
            canPop: !_selecting && !_history && isToday,
            onPopInvokedWithResult: (didPop, _) {
              if (didPop) return;
              if (_selecting) {
                _setSelecting(false);
              } else if (_history) {
                setState(() => _history = false);
              } else {
                ref.read(pickedDayProvider.notifier).pick(null);
              }
            },
            child: Stack(
              children: [
                RefreshIndicator(
                  color: l.c.accentFill,
                  edgeOffset: 48,
                  onRefresh: () async {
                    ref.invalidate(clickupTasksProvider);
                    await ref.read(syncProvider).sync().catchError((Object _) {});
                  },
                  child: ListView(
                    controller: _scroll,
                    padding: EdgeInsets.fromLTRB(14, 56, 14, bottom + (_view == 'review' ? 24 : 84)),
                    children: [
                      if (listing) ...[
                        DayArcCard(day: day, left: tasksForDay(all, day).open.length),
                        const SizedBox(height: 12),
                      ],
                      Row(
                        children: [
                          Expanded(
                            child: Segmented<String>(
                              value: _view,
                              expand: true,
                              options: const [
                                ('list', 'List', null),
                                ('board', 'Board', null),
                                ('calendar', 'Calendar', null),
                                ('review', 'Review', null),
                              ],
                              onChanged: _setView,
                            ),
                          ),
                          const SizedBox(width: 4),
                          OrvIconButton(
                            icon: _searching ? LucideIcons.x : LucideIcons.search,
                            label: _searching ? 'Close search' : 'Search and filter',
                            bare: true,
                            selected: !_query.isEmpty,
                            onTap: _search,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      const Align(alignment: Alignment.centerLeft, child: TimerPill()),
                      switch (tasks) {
                        AsyncData(:final value) => _content(context, l, value, now, day, isToday),
                        AsyncError() => Text('Couldn’t read your tasks.', style: OrvText.muted(l)),
                        _ => const GroupCard(children: [SkeletonRows(count: 3)]),
                      },
                    ],
                  ),
                ),
                // the arc, folded, once it has scrolled away
                Positioned(
                  top: 60,
                  left: 14,
                  right: 14,
                  child: IgnorePointer(
                    ignoring: !(listing && _slim),
                    child: AnimatedSlide(
                      offset: listing && _slim ? Offset.zero : const Offset(0, -0.4),
                      duration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
                      curve: Curves.easeOut,
                      child: AnimatedOpacity(
                        opacity: listing && _slim ? 1 : 0,
                        duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
                        child: listing && _slim ? DaySlimBar(day: day) : const SizedBox(height: 52),
                      ),
                    ),
                  ),
                ),
                // quick add, pinned just above the dock; it rises with the keyboard (spec 0026 §5). While selecting,
                // the floating action bar takes its place. The band behind it is paper down to the screen's edge, so
                // the list ends cleanly above it.
                if (_view != 'review')
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: 0,
                    child: Container(
                      color: l.c.bg,
                      padding: EdgeInsets.fromLTRB(16, 8, 16, bottom + 8),
                      child: AnimatedSwitcher(
                        duration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
                        switchInCurve: springSmooth,
                        transitionBuilder: (c, a) => SlideTransition(
                          position: Tween(begin: const Offset(0, 0.4), end: Offset.zero).animate(a),
                          child: FadeTransition(opacity: a, child: c),
                        ),
                        child: _selecting
                            ? _SelectBar(
                                key: const ValueKey('select'),
                                picked: [
                                  for (final t in all)
                                    if (_picked.contains(t.id)) t,
                                ],
                                onDone: () => _setSelecting(false),
                              )
                            : QuickAdd(
                                key: _quick,
                                // "+" on the home-screen widget opens Today ready to type
                                focus: GoRouterState.of(context).uri.queryParameters['add'] == '1',
                                day: isToday ? null : day,
                              ),
                      ),
                    ),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _content(BuildContext context, OrvLook l, List<TaskItem> all, DateTime now, String day, bool isToday) {
    void open(TaskItem t) => _selecting ? _toggle(t) : openTaskSheet(context, t);
    if (_view == 'review') return ReviewView(onOpen: open);
    if (_view == 'calendar') {
      return TodayCalendar(
        day: day,
        onDay: ref.read(pickedDayProvider.notifier).pick,
        onOpenTask: (t) => openTaskSheet(context, t),
        onPlanAt: (at) => _quick.currentState?.prefill(atWords(at)),
      );
    }
    final row = RowCtx(
      now: now,
      selecting: _selecting,
      picked: _picked,
      onOpen: open,
      onHold: (t) => _selecting ? _toggle(t) : _setSelecting(true, first: t.id),
    );
    final filtering = !_query.isEmpty;
    final filtered = filtering ? all.where((t) => taskMatches(t, _query, now)).toList() : all;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_selecting) ...[
          _SelectHeader(
            count: _picked.length,
            onAll: () => setState(() {
              final open = filtered.where((t) => !t.done).map((t) => t.id);
              _picked.length >= open.length ? _picked.clear() : _picked.addAll(open);
            }),
            onClose: () => _setSelecting(false),
          ),
          const SizedBox(height: 12),
        ] else if (_searching) ...[
          TaskFilterBar(query: _query, onChanged: (q) => setState(() => _query = q), tasks: all, searching: true),
          Row(
            children: [
              OrvChip(
                label: 'Filters',
                icon: LucideIcons.slidersHorizontal,
                selected: filterCount(_query) > 0,
                count: filterCount(_query) > 0 ? filterCount(_query) : null,
                onTap: () => showGlassSheet<void>(
                  context,
                  (_) => TaskFilterSheet(query: _query, tasks: all, onChanged: (q) => setState(() => _query = q)),
                ),
              ),
              const SizedBox(width: 8),
              OrvChip(
                label: 'Select tasks',
                icon: LucideIcons.listChecks,
                selected: false,
                onTap: () => _setSelecting(true),
              ),
            ],
          ),
          const SizedBox(height: 12),
        ],
        if (_view == 'board')
          TaskBoard(
            tasks: isToday
                ? filtered
                : [
                    for (final t in filtered)
                      if (t.done || t.day == day) t,
                  ],
            row: row,
            day: day,
          )
        else if (_history)
          _ClosedHistory(
            tasks: filtered.where((t) => t.done).toList(),
            row: row,
            onBack: () => setState(() => _history = false),
          )
        else
          ..._list(context, filtered, row, day, isToday, filtering),
      ],
    );
  }

  /// Overdue, the day, then everything else (spec 0033 §3).
  List<Widget> _list(BuildContext context, List<TaskItem> tasks, RowCtx row, String day, bool isToday, bool filtering) {
    final l = context.orv;
    final now = row.now;
    final g = groupTasks(tasks, now);
    final that = tasksForDay(tasks, day);
    final m = ref.watch(dayMeetingsProvider(day));
    final holidayIds = {
      for (final c in ref.watch(calendarsProvider).value ?? const <CalendarItem>[])
        if (c.holiday) c.id,
    };
    final ended = isToday ? m.timed.where((x) => x.stateAt(now) == MeetingState.ended).toList() : const <Meeting>[];
    final meetings = filtering
        ? const <Meeting>[]
        : [
            for (final x in m.timed)
              if (_earlier || !ended.contains(x)) x,
          ];
    // meetings and timed tasks read as one list; anything without a time comes after
    const never = 1 << 62;
    final items = <(int, int, Widget)>[
      for (final x in meetings)
        (
          x.start.millisecondsSinceEpoch,
          -9,
          DayMeetingRow(
            key: ValueKey('e-${x.instance.eventId}-${x.instance.occurrence}'),
            meeting: x,
            now: now,
            day: day,
          ),
        ),
      for (final t in isToday ? g.today : that.open)
        (
          t.moment?.millisecondsSinceEpoch ?? never,
          -t.priority,
          TaskRow(key: ValueKey(t.id), task: t, row: row, day: day),
        ),
    ]..sort((a, b) => a.$1 != b.$1 ? a.$1.compareTo(b.$1) : a.$2.compareTo(b.$2));
    final closed = isToday ? g.doneToday : that.done;
    return [
      if (isToday && g.overdue.isNotEmpty)
        DaySection(
          title: 'Overdue',
          icon: LucideIcons.alarmClock,
          count: g.overdue.length,
          warning: true,
          extra: _selecting
              ? null
              : SectionButton(
                  label: 'Settle them',
                  after: LucideIcons.chevronRight,
                  tone: l.c.warning,
                  onTap: () => openSettle(context),
                ),
          children: [for (final t in g.overdue) TaskRow(key: ValueKey(t.id), task: t, row: row, warning: true)],
        ),
      DaySection(
        title: isToday ? 'Today' : dayWords(day, now),
        icon: isToday ? LucideIcons.sun : LucideIcons.calendarDays,
        count: items.length,
        empty: filtering
            ? 'Nothing matches ${isToday ? 'today' : 'that day'}.'
            : isToday
            ? 'Nothing left today. Add something below, or enjoy it.'
            : 'Nothing planned for that day yet.',
        extra: filtering || ended.isEmpty
            ? null
            : SectionButton(
                label: _earlier ? 'Hide earlier' : '${ended.length} earlier',
                after: _earlier ? LucideIcons.chevronUp : LucideIcons.chevronDown,
                onTap: () => setState(() => _earlier = !_earlier),
              ),
        children: [
          if (!filtering && m.allDay.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [for (final a in m.allDay) AllDayChip(a, holiday: holidayIds.contains(a.calendarId))],
              ),
            ),
          for (final x in items) x.$3,
        ],
      ),
      if (isToday) ...[
        MoreRows(
          count: g.upcoming.length,
          builder: (cut) => DaySection(
            title: 'Upcoming',
            icon: LucideIcons.calendarDays,
            count: g.upcoming.length,
            empty: filtering ? 'Nothing matches.' : 'Nothing coming up.',
            children: cut([for (final t in g.upcoming) TaskRow(key: ValueKey(t.id), task: t, row: row)]),
          ),
        ),
        MoreRows(
          count: g.inbox.length,
          builder: (cut) => DaySection(
            title: 'Inbox',
            icon: LucideIcons.inbox,
            count: g.inbox.length,
            empty: filtering ? 'Nothing matches in the Inbox.' : 'Everything has a day.',
            children: cut([for (final t in g.inbox) TaskRow(key: ValueKey(t.id), task: t, row: row)]),
          ),
        ),
      ],
      if (isToday || closed.isNotEmpty)
        MoreRows(
          count: closed.length,
          builder: (cut) => DaySection(
            title: isToday ? 'Closed today' : 'Closed',
            icon: LucideIcons.checkCheck,
            count: closed.length,
            empty: 'Finished and skipped tasks land here.',
            extra: !isToday
                ? null
                : SectionButton(
                    label: 'Earlier days',
                    icon: LucideIcons.history,
                    onTap: () => setState(() => _history = true),
                  ),
            children: cut([for (final t in closed) ClosedRow(key: ValueKey(t.id), task: t, row: row)]),
          ),
        ),
      if (isToday && !filtering) ...[const WorkingOnGroup(), const FromYourToolsSection()],
    ];
  }
}

/// Everything closed, by day, newest first, a month at a time (spec 0012 A1).
class _ClosedHistory extends StatefulWidget {
  const _ClosedHistory({required this.tasks, required this.row, required this.onBack});
  final List<TaskItem> tasks;
  final RowCtx row;
  final VoidCallback onBack;
  @override
  State<_ClosedHistory> createState() => _ClosedHistoryState();
}

class _ClosedHistoryState extends State<_ClosedHistory> {
  int _days = 30;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = widget.row.now;
    final since = now.subtract(Duration(days: _days));
    final all = [...widget.tasks]..sort((a, b) => b.completedAt!.compareTo(a.completedAt!));
    final shown = all.where((t) => t.completedAt!.isAfter(since)).toList();
    final groups = <String, List<TaskItem>>{};
    for (final t in shown) {
      (groups[doneDayHeader(t.completedAt!, now)] ??= []).add(t);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerLeft,
          child: SectionButton(label: 'Back to the list', icon: LucideIcons.chevronLeft, onTap: widget.onBack),
        ),
        const SizedBox(height: 4),
        if (all.isEmpty)
          const DaySection(
            title: 'Closed tasks',
            icon: LucideIcons.checkCheck,
            count: 0,
            empty: 'Nothing closed yet. It’ll all be here, by day.',
            children: [],
          ),
        for (final e in groups.entries)
          DaySection(
            title: e.key,
            icon: LucideIcons.checkCheck,
            count: e.value.length,
            children: [for (final t in e.value) ClosedRow(key: ValueKey(t.id), task: t, row: widget.row)],
          ),
        if (shown.length < all.length)
          Center(
            child: TextButton.icon(
              icon: const Icon(LucideIcons.history, size: 16),
              label: Text('Show older (${all.length - shown.length})', style: OrvText.callout(l)),
              onPressed: () => setState(() => _days += 60),
            ),
          ),
      ],
    );
  }
}

Widget _iconButton(OrvLook l, IconData i, String label, bool on, VoidCallback tap, {int badge = 0}) =>
    OrvIconButton(icon: i, label: label, onTap: tap, bare: !on, selected: on, badge: badge, size: OrvTokens.sizeSm);

/// While selecting, the toolbar becomes "3 selected · Select all · ✕".
class _SelectHeader extends StatelessWidget {
  const _SelectHeader({required this.count, required this.onAll, required this.onClose});
  final int count;
  final VoidCallback onAll;
  final VoidCallback onClose;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Container(
      height: 46,
      padding: const EdgeInsets.only(left: 4),
      decoration: ShapeDecoration(color: l.c.accentSoft, shape: smoothShape(OrvTokens.radiusMd)),
      child: Row(
        children: [
          _iconButton(l, LucideIcons.x, 'Stop selecting', false, onClose),
          const SizedBox(width: 4),
          Expanded(
            child: AnimatedSwitcher(
              duration: OrvTokens.durationFast,
              transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
              child: Text(
                count == 0 ? 'Tap tasks to select' : '$count selected',
                key: ValueKey(count),
                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, color: count == 0 ? l.c.text2 : l.c.text),
              ),
            ),
          ),
          TextButton(onPressed: onAll, child: const Text('Select all')),
        ],
      ),
    );
  }
}

/// The floating bar while selecting: Done · Skip · When · Project · Priority · Delete.
class _SelectBar extends ConsumerWidget {
  const _SelectBar({super.key, required this.picked, required this.onDone});
  final List<TaskItem> picked;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final actions = ref.read(todayActionsProvider);
    final toaster = Toaster.of(context);
    final none = picked.isEmpty;
    Future<void> each(Future<void> Function(TaskItem t) fn, String said) async {
      final n = picked.length;
      for (final t in [...picked]) {
        await fn(t);
      }
      onDone();
      toaster.show('$said $n', tone: ToastTone.success);
    }

    Widget act(IconData i, String label, VoidCallback? tap, {Color? tone}) => Expanded(
      child: Semantics(
        container: true,
        button: true,
        enabled: tap != null,
        label: label,
        excludeSemantics: true,
        child: InkWell(
          borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
          onTap: tap == null
              ? null
              : () {
                  HapticFeedback.selectionClick();
                  tap();
                },
          child: AnimatedOpacity(
            duration: OrvTokens.durationFast,
            opacity: tap == null ? 0.4 : 1,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(i, size: 20, color: tone ?? l.c.text),
                  const SizedBox(height: 3),
                  Text(label, style: OrvText.muted(l).copyWith(fontSize: 11, color: tone ?? l.c.text)),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    return Glass(
      level: GlassLevel.float,
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      child: Row(
        children: [
          act(LucideIcons.circleCheck, 'Done', none ? null : () => each((t) => actions.complete(t.id, true), 'Done:')),
          act(
            LucideIcons.skipForward,
            'Skip',
            none
                ? null
                : () async {
                    final v = await pickOne<String>(context, 'Skip ${picked.length}, why?', [
                      for (final e in skipLabels.entries) PickOption(e.key, e.value),
                      const PickOption('', 'No reason'),
                    ]);
                    if (v != null) await each((t) => actions.skip(t.id, v.isEmpty ? null : v), 'Skipped');
                  },
          ),
          act(
            LucideIcons.calendar,
            'When',
            none
                ? null
                : () async {
                    final now = ref.read(clockProvider)();
                    String plus(int n) => dayKey(now.add(Duration(days: n)));
                    final v = await pickOne<String>(context, 'Move ${picked.length} to…', [
                      PickOption(plus(0), 'Today', icon: LucideIcons.sun),
                      PickOption(plus(1), 'Tomorrow', icon: LucideIcons.sunrise),
                      PickOption(plus(7), 'In a week', icon: LucideIcons.calendarRange, sub: dayWords(plus(7), now)),
                      const PickOption('pick', 'Pick a date…', icon: LucideIcons.calendarSearch),
                      const PickOption('', 'No day (Inbox)', icon: LucideIcons.inbox),
                    ]);
                    if (v == null || !context.mounted) return;
                    var day = v;
                    if (v == 'pick') {
                      final d = await showDatePicker(
                        context: context,
                        initialDate: now,
                        firstDate: now.subtract(const Duration(days: 365)),
                        lastDate: now.add(const Duration(days: 365 * 5)),
                      );
                      if (d == null) return;
                      day = dayKey(d);
                    }
                    await each(
                      // a timed task keeps its time of day
                      (t) => actions.update(t.id, day.isEmpty ? someday : onDay(t, day, now)),
                      'Moved',
                    );
                  },
          ),
          act(
            LucideIcons.folder,
            'Project',
            none
                ? null
                : () async {
                    final projects = ref.read(projectsProvider).value ?? const <ProjectItem>[];
                    final v = await pickOne<String>(context, 'Move to project', [
                      for (final p in projects) PickOption(p.id, p.name, colour: labelColour(l, p.colour)),
                      const PickOption('', 'No project', icon: LucideIcons.circleSlash),
                    ]);
                    if (v != null) {
                      await each((t) => actions.update(t.id, {'projectId': v.isEmpty ? null : v}), 'Moved');
                    }
                  },
          ),
          act(
            LucideIcons.flag,
            'Priority',
            none
                ? null
                : () async {
                    final v = await pickOne<int>(context, 'Priority', [
                      PickOption(3, 'High', colour: l.c.danger),
                      PickOption(2, 'Medium', colour: l.c.warning),
                      PickOption(1, 'Low', colour: l.c.text3),
                      const PickOption(0, 'None', icon: LucideIcons.circleSlash),
                    ]);
                    if (v != null) await each((t) => actions.update(t.id, {'priority': v}), 'Updated');
                  },
          ),
          act(
            LucideIcons.trash2,
            'Delete',
            none
                ? null
                : () async {
                    final ok = await showDialog<bool>(
                      context: context,
                      builder: (ctx) => AlertDialog(
                        title: Text('Delete ${picked.length} ${picked.length == 1 ? 'task' : 'tasks'}?'),
                        actions: [
                          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Keep')),
                          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Delete')),
                        ],
                      ),
                    );
                    if (ok == true) await each((t) => actions.remove(t.id), 'Deleted');
                  },
            tone: l.c.danger,
          ),
        ],
      ),
    );
  }
}
