import 'dart:async';

import 'package:flutter/semantics.dart' show CustomSemanticsAction;
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/day_timeline.dart';
import '../app/state.dart';
import '../app/task_query.dart';
import '../app/today.dart';
import '../app/today_settings.dart';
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
import 'today_calendar.dart';
import 'today_kit.dart';
import 'tools.dart';

export 'task_sheet.dart' show openTaskSheet;

/// Today (spec 0002 M1, refined in 0012, v2 in 0026): a header with the day's summary, progress and Plan my day;
/// a week strip to pick a day; Day (a timeline) · List · Board · Calendar, remembered; quick add pinned above the
/// dock; select mode with a floating action bar.
class TodayScreen extends ConsumerStatefulWidget {
  const TodayScreen({super.key});
  @override
  ConsumerState<TodayScreen> createState() => _TodayScreenState();
}

class _TodayScreenState extends ConsumerState<TodayScreen> {
  /// 'day' | 'list' | 'board' | 'calendar'
  String _view = 'day';
  bool _viewTouched = false;

  /// the picked day; null = today (it follows the clock past midnight)
  String? _pickedDay;

  /// a day inside the week the strip shows, when swiped away from the picked day's week
  String? _stripWeek;
  TaskQuery _query = TaskQuery.empty;
  String _scope = 'all';
  bool _selecting = false;
  bool _searching = false;
  final _picked = <String>{};
  final _quick = GlobalKey<QuickAddState>();

  @override
  void initState() {
    super.initState();
    ref.read(storeProvider).read(todayViewKey).then((v) {
      if (mounted && v != null && !_viewTouched) setState(() => _view = readTodayView(v));
    });
  }

  void _setView(String v) {
    _viewTouched = true;
    setState(() => _view = v);
    ref.read(storeProvider).write(todayViewKey, v);
  }

  void _pickDay(String? d, String today) => setState(() {
    _pickedDay = d == today ? null : d;
    _stripWeek = null;
    _picked.clear();
    _selecting = false;
  });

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

  @override
  Widget build(BuildContext context) {
    final now = ref.watch(clockProvider)();
    final today = dayKey(now);
    final day = _pickedDay ?? today;
    final isToday = day == today;
    final tasks = ref.watch(tasksProvider);
    final all = tasks.value ?? const <TaskItem>[];
    final settings = ref.watch(todaySettingsProvider).value;
    final meetings = ref.watch(dayMeetingsProvider(day));
    final bottom = MediaQuery.paddingOf(context).bottom;
    final d = _DayData.of(
      all: all,
      day: day,
      now: now,
      meetings: meetings.timed,
      working: settings == null ? defaultWorking : workingOn(settings, day),
    );
    return OrvModule(
      module: 'today',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          return PopScope(
            canPop: !_selecting && isToday,
            onPopInvokedWithResult: (didPop, _) {
              if (didPop) return;
              if (_selecting) {
                _setSelecting(false);
              } else {
                _pickDay(null, today);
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
                    padding: EdgeInsets.fromLTRB(16, 56, 16, bottom + 120),
                    children: [
                      _Header(
                        day: day,
                        now: now,
                        summary: d.summary,
                        planned: d.open.length + d.done.length,
                        done: d.done.length,
                        onBackToToday: isToday ? null : () => _pickDay(null, today),
                        onPlan: day.compareTo(today) < 0 ? null : () => planDay(context, ref, day),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: Segmented<String>(
                              value: _view,
                              expand: true,
                              options: const [
                                ('day', 'Day', null),
                                ('list', 'List', null),
                                ('board', 'Board', null),
                                ('calendar', 'Calendar', null),
                              ],
                              onChanged: _setView,
                            ),
                          ),
                          const SizedBox(width: 4),
                          Tooltip(
                            message: 'Schedule a meeting',
                            child: OrvIconButton(
                              icon: LucideIcons.video,
                              label: 'Schedule a meeting',
                              onTap: () => openMeetingSheet(context),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _WeekStrip(
                        week: _stripWeek ?? day,
                        picked: day,
                        today: today,
                        tasks: all,
                        onPick: (x) => _pickDay(x, today),
                        onWeek: (n) => setState(() => _stripWeek = addDays(_stripWeek ?? day, 7 * n)),
                      ),
                      const Align(alignment: Alignment.centerLeft, child: TimerPill()),
                      const SizedBox(height: 12),
                      if (_view == 'calendar')
                        TodayCalendar(
                          day: day,
                          onDay: (x) => _pickDay(x, today),
                          onOpenTask: (t) => openTaskSheet(context, t),
                        )
                      else
                        switch (tasks) {
                          AsyncData(:final value) =>
                            _view == 'day'
                                ? _dayView(context, l, value, d, now, day, isToday)
                                : _taskArea(context, l, value, now, day, isToday),
                          AsyncError() => Text('Couldn’t read your tasks.', style: OrvText.muted(l)),
                          _ => const GroupCard(children: [SkeletonRows(count: 3)]),
                        },
                    ],
                  ),
                ),
                // quick add, pinned just above the dock; it rises with the keyboard (spec 0026 §5). While selecting,
                // the floating action bar takes its place.
                // the band behind it is paper down to the screen's edge, so the list ends cleanly above it (and
                // nothing shows between it and the dock)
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

  _RowCtx _rowCtx(DateTime now) => _RowCtx(
    now: now,
    selecting: _selecting,
    picked: _picked,
    onOpen: (t) => _selecting ? _toggle(t) : openTaskSheet(context, t),
    onHold: (t) => _selecting ? _toggle(t) : _setSelecting(true, first: t.id),
  );

  Widget _selectHeader(List<TaskItem> pool) => _SelectHeader(
    key: const ValueKey('sel'),
    count: _picked.length,
    onAll: () => setState(() {
      final open = pool.where((t) => !t.done).map((t) => t.id);
      _picked.length >= open.length ? _picked.clear() : _picked.addAll(open);
    }),
    onClose: () => _setSelecting(false),
  );

  /// The Day view (spec 0026 §3): Overdue, the timeline (events and timed tasks, now, free gaps), Anytime,
  /// Working on, Done.
  Widget _dayView(
    BuildContext context,
    OrvLook l,
    List<TaskItem> all,
    _DayData d,
    DateTime now,
    String day,
    bool isToday,
  ) {
    final row = _rowCtx(now);
    final overdue = isToday ? groupTasks(all, now).overdue : const <TaskItem>[];
    final past = day.compareTo(dayKey(now)) < 0;
    final inbox = all.where((t) => !t.done && t.day == null && t.deadline == null).length;
    final hasTimeline = d.rows.any((r) => r.kind == SlotKind.event || r.kind == SlotKind.task);
    final nothing = d.open.isEmpty && d.meetings.isEmpty && overdue.isEmpty;
    final actions = ref.read(todayActionsProvider);

    Future<void> placeAt(TaskItem t, DateTime at) async {
      final start = roundTo5(at);
      await actions.update(t.id, {
        'scheduledStart': start.toUtc().toIso8601String(),
        'durationMin': t.durationMin ?? 30,
        'dueDate': null,
        'dueAt': null,
      });
      if (context.mounted) {
        final loc = MaterialLocalizations.of(context);
        Toaster.of(context).show(
          'Planned for ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(start))}',
          body: t.title,
          tone: ToastTone.success,
        );
      }
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_selecting) ...[
          _selectHeader([...overdue, ...d.open, ...d.done]),
          const SizedBox(height: 10),
        ],
        if (overdue.isNotEmpty)
          _OverdueBanner(
            tasks: overdue,
            row: row,
            onMoveAll: () async {
              final n = overdue.length;
              for (final t in [...overdue]) {
                await actions.update(t.id, _toDay(t, day));
              }
              if (context.mounted) Toaster.of(context).show('Moved $n to today', tone: ToastTone.success);
            },
          ),
        _AllDayRow(day: day),
        if (nothing && d.done.isEmpty)
          _Calm(
            icon: LucideIcons.sunrise,
            title: 'Nothing planned.',
            body: inbox > 0 ? 'Add something, or plan from your Inbox ($inbox).' : 'Add something below.',
            action: inbox > 0 ? 'Open the Inbox' : null,
            onAction: () {
              setState(() => _scope = 'inbox');
              _setView('list');
            },
          )
        else if (d.open.isEmpty && overdue.isEmpty && d.done.isNotEmpty && d.meetingsLeft == 0)
          _Calm(
            icon: LucideIcons.circleCheck,
            tone: l.c.success,
            title: isToday ? 'All done for today' : 'All done',
            body: '${d.done.length} ${d.done.length == 1 ? 'task' : 'tasks'} finished.',
          ),
        if (hasTimeline || (!past && d.rows.any((r) => r.kind == SlotKind.gap)))
          Semantics(
            container: true,
            label: 'Timeline',
            explicitChildNodes: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final r in d.rows)
                  switch (r.kind) {
                    SlotKind.now => _NowLine(key: const ValueKey('now'), at: now),
                    SlotKind.gap =>
                      past
                          ? const SizedBox.shrink()
                          : _GapRow(
                              key: ValueKey(r.key),
                              start: r.start,
                              minutes: r.minutes,
                              onAdd: () => _quick.currentState?.prefill(atWords(r.start)),
                              onDrop: (t) => placeAt(t, r.start),
                            ),
                    SlotKind.event => MeetingRow(key: ValueKey(r.key), meeting: r.event as Meeting, now: now),
                    SlotKind.task => Opacity(
                      key: ValueKey(r.key),
                      opacity: past || (isToday && !r.end.isAfter(now) && r.end != r.start) ? 0.55 : 1,
                      child: _TaskRow(task: r.task!, ctx: row, lead: _Lead.time),
                    ),
                  },
              ],
            ),
          ),
        if (d.anytime.isNotEmpty) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 14, 4, 4),
            child: Row(
              children: [
                Semantics(
                  header: true,
                  child: Text('Anytime', style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600)),
                ),
                const SizedBox(width: 6),
                Text('${d.anytime.length}', style: OrvText.caption(l).copyWith(color: l.c.text3)),
                const Spacer(),
                if (!past && !_selecting)
                  Flexible(
                    child: Text(
                      'Hold, then drag to a time',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.caption(l).copyWith(color: l.c.text3),
                    ),
                  ),
              ],
            ),
          ),
          for (final t in d.anytime)
            past || _selecting
                ? _TaskRow(key: ValueKey(t.id), task: t, ctx: row, lead: _Lead.indent)
                : _AnytimeDrag(
                    key: ValueKey(t.id),
                    task: t,
                    onHold: () => row.onHold(t),
                    child: _TaskRow(task: t, ctx: row, lead: _Lead.indent, holdable: false),
                  ),
        ],
        if (isToday) ...[const SizedBox(height: 14), const WorkingOnGroup()],
        if (d.done.isNotEmpty) ...[
          const SizedBox(height: 10),
          _Section(
            title: isToday ? 'Done today' : 'Done',
            icon: LucideIcons.circleCheck,
            items: d.done,
            row: row,
            tone: l.c.success,
            collapsible: true,
            startOpen: false,
          ),
        ],
        if (isToday) const FromYourToolsSection(),
      ],
    );
  }

  /// List and Board.
  Widget _taskArea(BuildContext context, OrvLook l, List<TaskItem> all, DateTime now, String day, bool isToday) {
    final base = isToday
        ? all
        : (() {
            final f = tasksForDay(all, day);
            return [...f.open, ...f.done];
          })();
    final filtered = _query.isEmpty ? base : base.where((t) => taskMatches(t, _query, now)).toList();
    final g = groupTasks(filtered, now);
    final rowCtx = _rowCtx(now);
    final forDay = tasksForDay(filtered, day);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AnimatedSwitcher(
          duration: OrvTokens.durationFast,
          child: _selecting
              ? _selectHeader(filtered)
              : _Toolbar(
                  key: const ValueKey('bar'),
                  scope: _view == 'board' || !isToday ? null : _scope,
                  scopeLabel: _view == 'board' ? 'By status' : dayWords(day, now),
                  onScope: (v) => setState(() => _scope = v),
                  searching: _searching || _query.text.isNotEmpty,
                  onSearch: () => setState(() {
                    final open = _searching || _query.text.isNotEmpty;
                    if (open) _query = _query.copy(text: '');
                    _searching = !open;
                  }),
                  filters: filterCount(_query),
                  onFilters: () => showGlassSheet(
                    context,
                    (_) => TaskFilterSheet(query: _query, tasks: all, onChanged: (q) => setState(() => _query = q)),
                  ),
                  onSelect: () => _setSelecting(true),
                ),
        ),
        const SizedBox(height: 8),
        TaskFilterBar(
          query: _query,
          onChanged: (q) => setState(() => _query = q),
          tasks: all,
          searching: _searching || _query.text.isNotEmpty,
        ),
        const SizedBox(height: 4),
        if (_view == 'board')
          TaskBoard(tasks: filtered, onOpen: rowCtx.onOpen)
        else if (!isToday) ...[
          if (_query.isEmpty) ScheduleGroup(day: day),
          _Section(
            title: dayWords(day, now),
            icon: LucideIcons.calendarDays,
            items: forDay.open..sort(_byTime),
            row: rowCtx,
            empty: !_query.isEmpty ? 'Nothing matches on this day.' : 'Nothing planned for this day.',
          ),
          if (forDay.done.isNotEmpty)
            _Section(
              title: 'Done',
              icon: LucideIcons.circleCheck,
              items: forDay.done,
              row: rowCtx,
              tone: l.c.success,
              collapsible: true,
            ),
        ] else if (_scope == 'done')
          _DoneByDay(tasks: filtered.where((t) => t.done).toList(), row: rowCtx)
        else ...[
          if ((_scope == 'all' || _scope == 'today') && _query.isEmpty) const ScheduleGroup(),
          if (_scope == 'all' || _scope == 'today') ...[
            if (g.overdue.isNotEmpty)
              _Section(title: 'Overdue', icon: LucideIcons.alarmClock, items: g.overdue, row: rowCtx, danger: true),
            _Section(
              title: 'Today',
              icon: LucideIcons.sun,
              items: g.today,
              row: rowCtx,
              empty: !_query.isEmpty
                  ? 'Nothing matches today.'
                  : 'Nothing planned for today. Add something below, or enjoy it.',
            ),
            if (_query.isEmpty) const WorkingOnGroup(),
          ],
          if ((_scope == 'all' && g.upcoming.isNotEmpty) || _scope == 'upcoming')
            _Section(
              title: 'Upcoming',
              icon: LucideIcons.calendarDays,
              items: g.upcoming,
              row: rowCtx,
              empty: 'Nothing coming up.',
              dayHeaders: true,
            ),
          if (_scope == 'all' || _scope == 'inbox')
            _Section(
              title: 'Inbox',
              icon: LucideIcons.inbox,
              items: g.inbox,
              row: rowCtx,
              hint: g.inbox.isEmpty ? null : 'No day yet — give one a day to plan it.',
              empty: !_query.isEmpty ? 'Nothing matches in the Inbox.' : 'Inbox zero — everything has a day.',
            ),
          if (_scope == 'all' && g.doneToday.isNotEmpty)
            _Section(
              title: 'Done today',
              icon: LucideIcons.circleCheck,
              items: g.doneToday,
              row: rowCtx,
              tone: l.c.success,
              collapsible: true,
            ),
          if (_scope == 'all' && _query.isEmpty) const FromYourToolsSection(),
        ],
      ],
    );
  }
}

int _byTime(TaskItem a, TaskItem b) {
  final am = a.moment?.millisecondsSinceEpoch ?? 1 << 62;
  final bm = b.moment?.millisecondsSinceEpoch ?? 1 << 62;
  return am != bm ? am.compareTo(bm) : anytimeOrder(a, b);
}

/// The fields that move a task to [day], keeping a timed task's time of day.
Map<String, dynamic> _toDay(TaskItem t, String day) {
  final m = t.moment;
  final d = DateTime.parse(day);
  if (m == null) return {'dueDate': day, 'dueAt': null, 'scheduledStart': null};
  final at = DateTime(d.year, d.month, d.day, m.hour, m.minute).toUtc().toIso8601String();
  return t.scheduledStart != null ? {'scheduledStart': at, 'dueDate': null} : {'dueAt': at, 'dueDate': null};
}

/// Everything the header and the Day view need about the picked day, worked out once per build.
class _DayData {
  _DayData._({
    required this.open,
    required this.done,
    required this.anytime,
    required this.meetings,
    required this.meetingsLeft,
    required this.rows,
    required this.summary,
  });
  final List<TaskItem> open;
  final List<TaskItem> done;
  final List<TaskItem> anytime;
  final List<Meeting> meetings;
  final int meetingsLeft;
  final List<Slot<Meeting>> rows;
  final String summary;

  factory _DayData.of({
    required List<TaskItem> all,
    required String day,
    required DateTime now,
    required List<Meeting> meetings,
    required List<({int start, int end})> working,
  }) {
    final isToday = dayKey(now) == day;
    final f = tasksForDay(all, day);
    final timed = f.open.where((t) => t.moment != null && t.day == day).toList();
    final anytime = f.open.where((t) => !(t.moment != null && t.day == day)).toList()..sort(anytimeOrder);
    final rows = buildTimeline<Meeting>(
      day: day,
      events: [for (final m in meetings) (start: m.start, end: m.end, event: m)],
      tasks: timed,
      now: now,
      working: working,
    );
    final left = isToday ? meetings.where((m) => m.end.isAfter(now)).length : meetings.length;
    final d0 = DateTime.parse(day);
    final free = day.compareTo(dayKey(now)) < 0
        ? 0
        : freeMinutes(day, working, [
            for (final m in meetings) (start: m.start, end: m.end),
            for (final t in timed) (start: t.moment!, end: t.moment!.add(Duration(minutes: taskLength(t)))),
          ], isToday ? now : d0);
    return _DayData._(
      open: f.open,
      done: f.done,
      anytime: anytime,
      meetings: meetings,
      meetingsLeft: left,
      rows: rows,
      summary: summaryLine(isToday: isToday, openTasks: f.open.length, events: left, freeMin: free),
    );
  }
}

/// The page title for the picked day, the summary line, the progress and Plan my day (spec 0026 §1).
class _Header extends StatelessWidget {
  const _Header({
    required this.day,
    required this.now,
    required this.summary,
    required this.planned,
    required this.done,
    required this.onBackToToday,
    required this.onPlan,
  });
  final String day;
  final DateTime now;
  final String summary;
  final int planned;
  final int done;
  final VoidCallback? onBackToToday;
  final VoidCallback? onPlan;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final d = DateTime.parse(day);
    final today = dayKey(now);
    final title = day == today
        ? 'Today'
        : (day == dayKey(DateTime(now.year, now.month, now.day + 1))
              ? 'Tomorrow'
              : '${_weekday(d)}, ${d.day} ${_month(d)}');
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      // the year only when it isn't this one (spec 0026 §1: `Thursday, 18 December`)
                      d.year == now.year
                          ? loc.formatFullDate(d).replaceFirst(RegExp(r',? \d{4}$'), '')
                          : loc.formatFullDate(d),
                      style: OrvText.small(l).copyWith(fontWeight: FontWeight.w500),
                    ),
                    const SizedBox(height: 2),
                    Semantics(header: true, child: Text(title, style: OrvText.title(l))),
                  ],
                ),
              ),
              if (onPlan != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: OrvButton(
                    label: 'Plan my day',
                    icon: LucideIcons.sparkles,
                    small: true,
                    variant: ButtonVariant.secondary,
                    onPressed: onPlan,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(summary, style: OrvText.callout(l).copyWith(color: l.c.text2)),
              ),
              if (onBackToToday != null)
                OrvChip(label: 'Back to today', icon: LucideIcons.undo2, selected: false, onTap: onBackToToday),
            ],
          ),
          if (planned > 0) ...[
            const SizedBox(height: 10),
            Semantics(
              label: '$done of $planned done',
              excludeSemantics: true,
              child: Row(
                children: [
                  Expanded(
                    child: _Progress(total: planned, done: done),
                  ),
                  const SizedBox(width: 10),
                  Text('$done of $planned done', style: OrvText.caption(l)),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

String _weekday(DateTime d) => const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d.weekday - 1];
String _month(DateTime d) =>
    const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1];

/// A thin segmented bar: one segment per task planned for the day, filled for the done ones.
class _Progress extends StatelessWidget {
  const _Progress({required this.total, required this.done});
  final int total;
  final int done;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    if (total > 24) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
        child: LinearProgressIndicator(value: done / total, minHeight: 4, color: l.c.text, backgroundColor: l.c.line),
      );
    }
    return Row(
      children: [
        for (var i = 0; i < total; i++) ...[
          if (i > 0) const SizedBox(width: 3),
          Expanded(
            child: AnimatedContainer(
              duration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
              height: 4,
              decoration: BoxDecoration(
                color: i < done ? l.c.text : l.c.line,
                borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

/// Seven days, Monday first: weekday, date and up to three load dots; the picked day is ink, today's date is the
/// accent. Swipe for the previous or next week (spec 0026 §2).
class _WeekStrip extends ConsumerWidget {
  const _WeekStrip({
    required this.week,
    required this.picked,
    required this.today,
    required this.tasks,
    required this.onPick,
    required this.onWeek,
  });
  final String week;
  final String picked;
  final String today;
  final List<TaskItem> tasks;
  final ValueChanged<String> onPick;
  final ValueChanged<int> onWeek;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final loc = MaterialLocalizations.of(context);
    final days = weekDays(week);
    final perTask = tasksPerDay(tasks);
    final perEvent = ref.watch(weekEventCountsProvider(days.first));
    return Semantics(
      container: true,
      label: 'Week of ${loc.formatShortMonthDay(DateTime.parse(days.first))}',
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
        child: Row(
          children: [
            for (final d in days) ...[
              if (d != days.first) const SizedBox(width: 5),
              Expanded(
                child: Builder(
                  builder: (context) {
                    final date = DateTime.parse(d);
                    final on = d == picked;
                    final items = (perTask[d] ?? 0) + (perEvent[d] ?? 0);
                    final dots = loadDots(items);
                    final fg = on ? c.onInverse : c.text;
                    return Semantics(
                      button: true,
                      selected: on,
                      label:
                          '${loc.formatFullDate(date)}${d == today ? ', today' : ''}, '
                          '${items == 0 ? 'nothing planned' : '$items planned'}',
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
                            color: on ? c.inverse : (l.dark ? c.surface : c.surface),
                            shape: smoothShape(
                              OrvTokens.radiusMd,
                              side: on ? BorderSide.none : BorderSide(color: c.line),
                            ),
                          ),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Text(
                                _weekday(date).toUpperCase(),
                                style: OrvText.caption(l).copyWith(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w500,
                                  letterSpacing: 0.4,
                                  color: on ? c.onInverse.withValues(alpha: 0.7) : c.text2,
                                ),
                              ),
                              const SizedBox(height: 1),
                              Text(
                                '${date.day}',
                                style: OrvText.body(l).copyWith(
                                  fontWeight: FontWeight.w600,
                                  color: on ? fg : (d == today ? c.accentInk : c.text),
                                ),
                              ),
                              const SizedBox(height: 3),
                              SizedBox(
                                height: 4,
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    for (var i = 0; i < dots; i++) ...[
                                      if (i > 0) const SizedBox(width: 3),
                                      Container(
                                        width: 4,
                                        height: 4,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          color: on ? c.onInverse.withValues(alpha: 0.75) : c.text3,
                                        ),
                                      ),
                                    ],
                                  ],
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
          ],
        ),
      ),
    );
  }
}

/// The day's all-day events (holidays carry their "hide" mark).
class _AllDayRow extends ConsumerWidget {
  const _AllDayRow({required this.day});
  final String day;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final all = ref.watch(dayMeetingsProvider(day)).allDay;
    if (all.isEmpty) return const SizedBox.shrink();
    final holidayIds = {
      for (final c in ref.watch(calendarsProvider).value ?? const <CalendarItem>[])
        if (c.holiday) c.id,
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [for (final a in all) AllDayChip(a, holiday: holidayIds.contains(a.calendarId))],
      ),
    );
  }
}

/// Overdue on today's Day view: a warning-soft card with up to three rows, then "+ n more", and Move all to today.
class _OverdueBanner extends StatefulWidget {
  const _OverdueBanner({required this.tasks, required this.row, required this.onMoveAll});
  final List<TaskItem> tasks;
  final _RowCtx row;
  final Future<void> Function() onMoveAll;
  @override
  State<_OverdueBanner> createState() => _OverdueBannerState();
}

class _OverdueBannerState extends State<_OverdueBanner> {
  bool _all = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final shown = _all ? widget.tasks : widget.tasks.take(3).toList();
    final more = widget.tasks.length - shown.length;
    return Semantics(
      container: true,
      label: 'Overdue list',
      explicitChildNodes: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.fromLTRB(8, 6, 6, 6),
        decoration: ShapeDecoration(color: c.warningSoft, shape: smoothShape(OrvTokens.radiusMd)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const SizedBox(width: 4),
                Icon(LucideIcons.alarmClock, size: 15, color: c.warning),
                const SizedBox(width: 6),
                Semantics(
                  header: true,
                  child: Text(
                    'Overdue · ${widget.tasks.length}',
                    style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: c.text),
                  ),
                ),
                const Spacer(),
                TextButton(onPressed: widget.onMoveAll, child: const Text('Move all to today')),
              ],
            ),
            for (final t in shown) _TaskRow(key: ValueKey(t.id), task: t, ctx: widget.row, tone: c.warning),
            if (more > 0)
              TextButton(
                style: TextButton.styleFrom(alignment: Alignment.centerLeft),
                onPressed: () => setState(() => _all = true),
                child: Text('+ $more more'),
              ),
          ],
        ),
      ),
    );
  }
}

/// A calm, illustration-free state for an empty or finished day.
class _Calm extends StatelessWidget {
  const _Calm({required this.icon, required this.title, required this.body, this.tone, this.action, this.onAction});
  final IconData icon;
  final String title;
  final String body;
  final Color? tone;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 8, 4, 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          IconTile(icon: icon, colour: tone ?? l.c.text2, size: 36),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(body, style: OrvText.callout(l).copyWith(color: l.c.text2)),
                if (action != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: OrvButton(
                      label: action!,
                      small: true,
                      variant: ButtonVariant.secondary,
                      icon: LucideIcons.inbox,
                      onPressed: onAction,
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

/// The now line: the time, a dot and a line in the accent, between rows by time.
class _NowLine extends StatelessWidget {
  const _NowLine({super.key, required this.at});
  final DateTime at;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final t = MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(at));
    // the dot sits on the marker column (the event bars and checkboxes), the time in the time column
    return Semantics(
      label: 'Now, $t',
      excludeSemantics: true,
      child: SizedBox(
        height: 22,
        child: Row(
          children: [
            const SizedBox(width: 2),
            SizedBox(
              width: timeColumn,
              child: Padding(
                padding: const EdgeInsets.only(left: 4),
                child: Text(
                  shortClock(context, at),
                  maxLines: 1,
                  style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w600, color: l.c.accentInk),
                ),
              ),
            ),
            const SizedBox(width: (OrvTokens.sizeTouch - 8) / 2),
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(color: l.c.accentFill, shape: BoxShape.circle),
            ),
            Expanded(child: Container(height: 1.5, color: l.c.accentFill)),
          ],
        ),
      ),
    );
  }
}

/// A free stretch of at least 30 minutes: a slim dashed row whose + starts a task at that time; an Anytime task
/// dropped on it takes that time.
class _GapRow extends StatelessWidget {
  const _GapRow({super.key, required this.start, required this.minutes, required this.onAdd, required this.onDrop});
  final DateTime start;
  final int minutes;
  final VoidCallback onAdd;
  final ValueChanged<TaskItem> onDrop;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final t = MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(start));
    return DragTarget<TaskItem>(
      onWillAcceptWithDetails: (_) => true,
      onAcceptWithDetails: (d) {
        HapticFeedback.mediumImpact();
        onDrop(d.data);
      },
      builder: (context, candidates, _) {
        final hover = candidates.isNotEmpty;
        return Semantics(
          button: true,
          label: 'Free from $t for ${spanWords(minutes)}. Add a task then',
          excludeSemantics: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onAdd,
            child: SizedBox(
              height: OrvTokens.sizeTouch,
              child: Row(
                children: [
                  const SizedBox(width: 2),
                  SizedBox(
                    width: timeColumn,
                    child: Padding(
                      padding: const EdgeInsets.only(left: 4),
                      child: Text(
                        shortClock(context, start),
                        maxLines: 1,
                        style: OrvText.caption(l).copyWith(color: c.text3, fontWeight: FontWeight.w400),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: CustomPaint(
                      painter: _Dashed(color: hover ? c.accentFill : c.lineStrong, radius: OrvTokens.radiusSm),
                      child: AnimatedContainer(
                        duration: OrvTokens.durationFast,
                        height: 34,
                        padding: const EdgeInsets.only(left: 12, right: 8),
                        decoration: ShapeDecoration(
                          color: hover ? c.accentSoft : Colors.transparent,
                          shape: smoothShape(OrvTokens.radiusSm),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                hover ? 'Drop to plan it at $t' : 'Free · ${spanWords(minutes)}',
                                style: OrvText.caption(l).copyWith(color: hover ? c.accentInk : c.text2),
                              ),
                            ),
                            Icon(LucideIcons.plus, size: 16, color: hover ? c.accentInk : c.text2),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class _Dashed extends CustomPainter {
  _Dashed({required this.color, required this.radius});
  final Color color;
  final double radius;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;
    final path = Path()..addRRect(RRect.fromRectAndRadius((Offset.zero & size).deflate(0.5), Radius.circular(radius)));
    for (final m in path.computeMetrics()) {
      var d = 0.0;
      while (d < m.length) {
        canvas.drawPath(m.extractPath(d, d + 4), paint);
        d += 8;
      }
    }
  }

  @override
  bool shouldRepaint(_Dashed old) => old.color != color || old.radius != radius;
}

/// An Anytime row you hold and drag onto a free time (spec 0026 §3). Held without moving, it starts select mode
/// as every other row does.
class _AnytimeDrag extends StatefulWidget {
  const _AnytimeDrag({super.key, required this.task, required this.onHold, required this.child});
  final TaskItem task;
  final VoidCallback onHold;
  final Widget child;
  @override
  State<_AnytimeDrag> createState() => _AnytimeDragState();
}

class _AnytimeDragState extends State<_AnytimeDrag> {
  double _moved = 0;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return LayoutBuilder(
      builder: (context, box) => LongPressDraggable<TaskItem>(
        data: widget.task,
        axis: Axis.vertical,
        hapticFeedbackOnStart: true,
        onDragStarted: () => _moved = 0,
        onDragUpdate: (d) => _moved += d.delta.distance,
        onDraggableCanceled: (_, _) {
          if (_moved < 12) widget.onHold();
        },
        feedback: SizedBox(
          width: box.maxWidth,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: ShapeDecoration(
              color: l.dark ? l.c.raised : l.c.surface,
              shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: l.c.lineStrong)),
              shadows: OrvDepth.float(l),
            ),
            child: Text(
              widget.task.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: OrvText.body(l).copyWith(fontWeight: FontWeight.w500, decoration: TextDecoration.none),
            ),
          ),
        ),
        childWhenDragging: Opacity(opacity: 0.4, child: widget.child),
        child: widget.child,
      ),
    );
  }
}

/// What every row needs to know, passed down once.
class _RowCtx {
  const _RowCtx({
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

Widget _iconButton(OrvLook l, IconData i, String label, bool on, VoidCallback tap, {int badge = 0}) =>
    OrvIconButton(icon: i, label: label, onTap: tap, bare: !on, selected: on, badge: badge, size: OrvTokens.sizeSm);

/// One quiet row: which tasks (text tabs), then search, filters and select as icons.
class _Toolbar extends StatelessWidget {
  const _Toolbar({
    super.key,
    required this.scope,
    this.scopeLabel = 'By status',
    required this.onScope,
    required this.searching,
    required this.onSearch,
    required this.filters,
    required this.onFilters,
    required this.onSelect,
  });

  /// null on the board (it shows every open task by status)
  final String? scope;

  /// what the row says when there are no scope tabs (the board; another day)
  final String scopeLabel;
  final ValueChanged<String> onScope;
  final bool searching;
  final VoidCallback onSearch;
  final int filters;
  final VoidCallback onFilters;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Row(
      children: [
        Expanded(
          child: scope == null
              ? Padding(
                  padding: const EdgeInsets.only(left: 4),
                  child: Text(scopeLabel, style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600)),
                )
              : SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      for (final (v, name) in const [
                        ('all', 'All'),
                        ('today', 'Today'),
                        ('upcoming', 'Upcoming'),
                        ('inbox', 'Inbox'),
                        ('done', 'Done'),
                      ])
                        Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: OrvChip(label: name, selected: scope == v, onTap: () => onScope(v)),
                        ),
                    ],
                  ),
                ),
        ),
        _iconButton(
          l,
          searching ? LucideIcons.x : LucideIcons.search,
          searching ? 'Close search' : 'Search tasks',
          searching,
          onSearch,
        ),
        _iconButton(l, LucideIcons.slidersHorizontal, 'Filters', filters > 0, onFilters, badge: filters),
        _iconButton(l, LucideIcons.squareCheck, 'Select tasks', false, onSelect),
      ],
    );
  }
}

/// While selecting, the toolbar becomes "3 selected · Select all · ✕".
class _SelectHeader extends StatelessWidget {
  const _SelectHeader({super.key, required this.count, required this.onAll, required this.onClose});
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

/// The floating bar while selecting: Done · When · Project · Priority · Delete.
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
                      (t) => actions.update(t.id, {
                        'dueDate': day.isEmpty ? null : day,
                        'dueAt': null,
                        'scheduledStart': null,
                      }),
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

class _Section extends StatefulWidget {
  const _Section({
    required this.title,
    required this.icon,
    required this.items,
    required this.row,
    this.empty,
    this.hint,
    this.danger = false,
    this.tone,
    this.collapsible = false,
    this.dayHeaders = false,
    this.startOpen = true,
  });
  final String title;
  final IconData icon;
  final List<TaskItem> items;
  final _RowCtx row;
  final String? empty;
  final String? hint;
  final bool danger;
  final Color? tone;
  final bool collapsible;
  final bool dayHeaders;
  final bool startOpen;
  @override
  State<_Section> createState() => _SectionState();
}

class _SectionState extends State<_Section> {
  late bool _open = widget.startOpen;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final tone = widget.danger ? l.c.danger : widget.tone;
    String? lastDay;
    return Semantics(
      container: true,
      label: '${widget.title} list',
      explicitChildNodes: true,
      child: GroupCard(
        children: [
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: widget.collapsible ? () => setState(() => _open = !_open) : null,
            child: GroupHeader(
              title: widget.title,
              icon: widget.icon,
              count: widget.items.length,
              tone: tone,
              hint: widget.hint,
              trailing: widget.collapsible
                  ? Icon(_open ? LucideIcons.chevronUp : LucideIcons.chevronDown, size: 16, color: l.c.text2)
                  : null,
            ),
          ),
          if (_open) ...[
            for (final t in widget.items) ...[
              if (widget.dayHeaders && t.day != lastDay && (lastDay = t.day) != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(6, 8, 6, 2),
                  child: Text(
                    dayWords(t.day!, widget.row.now),
                    style: OrvText.muted(l).copyWith(fontSize: 12, fontWeight: FontWeight.w700),
                  ),
                ),
              _TaskRow(key: ValueKey(t.id), task: t, ctx: widget.row),
            ],
            if (widget.items.isEmpty && widget.empty != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(6, 2, 6, 8),
                child: Text(widget.empty!, style: OrvText.muted(l)),
              ),
          ],
        ],
      ),
    );
  }
}

/// The Done tab: under day headers ("Today", "Yesterday", "Mon 18 Nov"), newest first, a month at a time.
class _DoneByDay extends StatefulWidget {
  const _DoneByDay({required this.tasks, required this.row});
  final List<TaskItem> tasks;
  final _RowCtx row;
  @override
  State<_DoneByDay> createState() => _DoneByDayState();
}

class _DoneByDayState extends State<_DoneByDay> {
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
    if (all.isEmpty) {
      return GroupCard(children: [Text('Nothing finished yet. It’ll all be here, by day.', style: OrvText.muted(l))]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final e in groups.entries)
          GroupCard(
            children: [
              GroupHeader(title: e.key, icon: LucideIcons.circleCheck, count: e.value.length, tone: l.c.success),
              for (final t in e.value) _TaskRow(key: ValueKey(t.id), task: t, ctx: widget.row),
            ],
          ),
        if (shown.length < all.length)
          Center(
            child: TextButton.icon(
              icon: const Icon(LucideIcons.history, size: 16),
              label: Text('Show older (${all.length - shown.length})'),
              onPressed: () => setState(() => _days += 60),
            ),
          ),
      ],
    );
  }
}

/// What sits left of a row's checkbox: nothing (the List), the time column (the Day timeline) or its width as an
/// indent (Anytime), so every title on the Day view lines up.
enum _Lead { none, time, indent }

/// One task row (spec 0026 §4): a 20 px checkbox (a select box while selecting), the title, and a meta line joined
/// by " · ". Swipe right: done. Swipe left: to tomorrow. Hold: select (spec 0012 A1, A7).
class _TaskRow extends ConsumerWidget {
  const _TaskRow({
    super.key,
    required this.task,
    required this.ctx,
    this.lead = _Lead.none,
    this.holdable = true,
    this.tone,
  });
  final TaskItem task;
  final _RowCtx ctx;
  final _Lead lead;

  /// false when holding the row drags it instead (Anytime)
  final bool holdable;

  /// the checkbox's colour (overdue: warning)
  final Color? tone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final t = task;
    final now = ctx.now;
    final done = t.done;
    final selected = ctx.picked.contains(t.id);
    final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
    final project = projects.where((p) => p.id == t.projectId).firstOrNull;
    final loc = MaterialLocalizations.of(context);
    final moment = t.moment;
    final late = !done && moment != null && moment.isBefore(now);
    final lateDay = !done && t.day != null && t.day!.compareTo(dayKey(now)) < 0;
    final dl = deadlineTone(t.deadline, now);
    final prog = checklistProgress(t);
    final metaStyle = OrvText.caption(l);

    Widget meta(String s, [Color? colour, IconData? icon]) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[Icon(icon, size: 12, color: colour ?? c.text3), const SizedBox(width: 3)],
        if (s.isNotEmpty) Text(s, style: metaStyle.copyWith(color: colour)),
      ],
    );

    final metas = <Widget>[
      if (done) meta(doneLabel(t.completedAt!, now), c.success),
      if (!done && t.status == 'doing')
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: ShapeDecoration(color: c.accentSoft, shape: smoothShape(OrvTokens.radiusXs)),
          child: Text(
            'DOING',
            style: OrvText.caption(l)
                .copyWith(fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.6, color: c.accentInk),
          ),
        ),
      if (!done && moment != null && lead != _Lead.time)
        meta(
          '${t.day == dayKey(now) ? '' : '${dayWords(t.day!, now)}, '}${loc.formatTimeOfDay(TimeOfDay.fromDateTime(moment))}',
          late ? c.danger : null,
        )
      else if (!done && moment == null && t.day != null && t.day != dayKey(now) && lead == _Lead.none)
        meta(dayWords(t.day!, now), lateDay ? c.danger : null),
      if (t.durationMin != null && lead != _Lead.time) meta(hm(t.durationMin!)),
      if (t.deadline != null && !done)
        meta(
          'by ${dayWords(t.deadline!, now)}',
          dl == 'past' ? c.danger : (dl == 'near' ? c.warning : null),
          LucideIcons.flagTriangleRight,
        ),
      if (project != null)
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(color: labelColour(l, project.colour), shape: BoxShape.circle),
            ),
            const SizedBox(width: 4),
            Text(project.name, style: metaStyle),
          ],
        ),
      if (prog.total > 0) meta('${prog.done}/${prog.total}', null, LucideIcons.listChecks),
      if (t.repeats) meta('', null, LucideIcons.repeat),
      if (t.notes.trim().isNotEmpty) meta('', null, LucideIcons.stickyNote),
      for (final tag in t.tags.take(2)) Text('#$tag', style: metaStyle.copyWith(color: c.text3)),
    ];
    final joined = <Widget>[
      for (var i = 0; i < metas.length; i++) ...[
        if (i > 0) Text('·', style: metaStyle.copyWith(color: c.text3)),
        metas[i],
      ],
    ];

    Widget? leading;
    if (lead == _Lead.time) {
      leading = SizedBox(
        width: timeColumn,
        child: Padding(
          padding: const EdgeInsets.only(left: 4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (moment != null)
                Text(
                  shortClock(context, moment),
                  maxLines: 1,
                  style: OrvText.caption(l).copyWith(color: late ? c.danger : c.text2),
                ),
              if (t.durationMin != null)
                Text(
                  hm(t.durationMin!),
                  style: OrvText.caption(l).copyWith(color: c.text3, fontWeight: FontWeight.w400),
                ),
            ],
          ),
        ),
      );
    } else if (lead == _Lead.indent) {
      leading = const SizedBox(width: timeColumn);
    }

    final row = AnimatedContainer(
      duration: OrvTokens.durationFast,
      curve: Curves.easeOut,
      margin: const EdgeInsets.symmetric(vertical: 1),
      decoration: ShapeDecoration(
        color: selected ? c.accentSoft : Colors.transparent,
        shape: smoothShape(
          OrvTokens.radiusMd,
          side: selected ? BorderSide(color: c.accentFill, width: 1.2) : BorderSide.none,
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          customBorder: smoothShape(OrvTokens.radiusMd),
          onTap: () => ctx.onOpen(t),
          onLongPress: !holdable
              ? null
              : () {
                  HapticFeedback.mediumImpact();
                  ctx.onHold(t);
                },
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(2, 2, 8, 2),
              child: Row(
                children: [
                  ?leading,
                  AnimatedSwitcher(
                    duration: OrvTokens.durationFast,
                    transitionBuilder: (w, a) => ScaleTransition(scale: a, child: w),
                    child: ctx.selecting
                        ? _SelectBox(key: const ValueKey('box'), on: selected, onTap: () => ctx.onOpen(t))
                        : CompleteCircle(
                            key: const ValueKey('circle'),
                            done: done,
                            doing: t.status == 'doing',
                            tone: tone,
                            label: '${done ? 'Mark not done' : 'Complete'} ${t.title}',
                            onTap: () => ref.read(todayActionsProvider).complete(t.id, !done),
                          ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            t.title,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.body(l).copyWith(
                              fontWeight: FontWeight.w500,
                              color: done ? c.text3 : c.text,
                              decoration: done ? TextDecoration.lineThrough : null,
                              decorationColor: c.text3,
                            ),
                          ),
                          if (joined.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Wrap(
                                spacing: 5,
                                runSpacing: 2,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: joined,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  if (t.priority >= 2 && !done)
                    Semantics(
                      label: ['', 'Low priority', 'Medium priority', 'High priority'][t.priority],
                      child: Icon(LucideIcons.flag, size: 14, color: t.priority == 3 ? c.danger : c.warning),
                    )
                  else if (t.priority == 1 && !done)
                    Semantics(
                      label: 'Low priority',
                      child: Icon(LucideIcons.flag, size: 14, color: c.text3),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    if (ctx.selecting) return row;
    // swipe right: done; swipe left: tomorrow (an Inbox task: today)
    final toDay = t.day == null ? dayKey(now) : dayKey(now.add(const Duration(days: 1)));
    Widget bg(Alignment a, Color fill, Color fg, IconData i, String s) => Container(
      alignment: a,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      decoration: ShapeDecoration(color: fill, shape: smoothShape(OrvTokens.radiusMd)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(i, size: 18, color: fg),
          const SizedBox(width: 6),
          Text(
            s,
            style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: fg),
          ),
        ],
      ),
    );
    return Dismissible(
      key: ValueKey('swipe-${t.id}'),
      direction: done ? DismissDirection.startToEnd : DismissDirection.horizontal,
      background: bg(
        Alignment.centerLeft,
        c.successSoft,
        c.success,
        done ? LucideIcons.rotateCcw : LucideIcons.check,
        done ? 'Not done' : 'Done',
      ),
      secondaryBackground: bg(
        Alignment.centerRight,
        c.accentSoft,
        c.accentInk,
        t.day == null ? LucideIcons.sun : LucideIcons.sunrise,
        t.day == null ? 'Today' : 'Tomorrow',
      ),
      confirmDismiss: (dir) async {
        unawaited(HapticFeedback.mediumImpact());
        final a = ref.read(todayActionsProvider);
        if (dir == DismissDirection.startToEnd) {
          await a.complete(t.id, !done);
        } else {
          await a.update(t.id, _toDay(t, toDay));
          if (context.mounted) {
            Toaster.of(context).show('Moved to ${t.day == null ? 'today' : 'tomorrow'}', body: t.title);
          }
        }
        return false; // the row moves by itself when the data changes
      },
      child: row,
    );
  }
}

class _SelectBox extends StatelessWidget {
  const _SelectBox({super.key, required this.on, required this.onTap});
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
            child: AnimatedContainer(
              duration: OrvTokens.durationFast,
              curve: springSnappy,
              width: 20,
              height: 20,
              decoration: ShapeDecoration(
                color: on ? l.c.accentFill : Colors.transparent,
                shape: smoothShape(
                  OrvTokens.radiusXs,
                  side: on ? BorderSide.none : BorderSide(color: l.c.lineStrong, width: 1.5),
                ),
              ),
              child: AnimatedScale(
                duration: OrvTokens.durationFast,
                scale: on ? 1 : 0,
                child: Icon(LucideIcons.check, size: 14, color: l.c.onAccent),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
