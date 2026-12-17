import 'today.dart';

/// Today v2's day maths (spec 0026), pure and unit-tested — the same rules as the web's `lib/day-timeline.ts`:
/// which tasks belong to a picked day, the merged timeline of events and timed tasks with free gaps and the now
/// line, the summary line, the week strip's load dots. Everything is local time; a day is `YYYY-MM-DD`.

DateTime dayStart(String day) => DateTime.parse(day);

DateTime _at(String day, int minutes) {
  final d = DateTime.parse(day);
  return DateTime(d.year, d.month, d.day, minutes ~/ 60, minutes % 60);
}

String addDays(String day, int n) {
  final d = DateTime.parse(day);
  return dayKey(DateTime(d.year, d.month, d.day + n));
}

/// The Monday-first week that holds [day].
List<String> weekDays(String day) {
  final d = DateTime.parse(day);
  final back = (d.weekday + 6) % 7;
  return [for (var i = 0; i < 7; i++) dayKey(DateTime(d.year, d.month, d.day - back + i))];
}

/// How long a timed task holds the day: its length, else 30 min for a time block, else a moment (0).
int taskLength(TaskItem t) => t.durationMin ?? (t.scheduledStart != null ? 30 : 0);

/// Tasks for a picked day: `open` ones planned for it (a deadline on the day counts when there's no plan day) and
/// those finished on it (newest first). On today, `open` matches the List's Today group; overdue stays separate.
({List<TaskItem> open, List<TaskItem> done}) tasksForDay(List<TaskItem> tasks, String day) {
  final open = <TaskItem>[];
  final done = <TaskItem>[];
  for (final t in tasks) {
    final c = t.completedAt;
    if (c != null) {
      if (dayKey(c) == day) done.add(t);
      continue;
    }
    final d = t.day ?? (t.deadline == day ? t.deadline : null);
    if (d == day) open.add(t);
  }
  done.sort((a, b) => b.completedAt!.compareTo(a.completedAt!));
  return (open: open, done: done);
}

/// Untimed tasks (Anytime): priority first, then by title.
int anytimeOrder(TaskItem a, TaskItem b) =>
    a.priority != b.priority ? b.priority.compareTo(a.priority) : a.title.compareTo(b.title);

enum SlotKind { event, task, gap, now }

/// One row of the day's timeline. [event] is whatever the caller passed in (a meeting); [task] a timed task.
class Slot<E> {
  const Slot._(this.kind, this.start, this.end, {this.event, this.task});
  final SlotKind kind;
  final DateTime start;
  final DateTime end;
  final E? event;
  final TaskItem? task;
  int get minutes => end.difference(start).inMinutes;
  String get key => switch (kind) {
    SlotKind.event => 'e-${start.millisecondsSinceEpoch}-${event.hashCode}',
    SlotKind.task => 't-${task!.id}',
    SlotKind.gap => 'g-${start.millisecondsSinceEpoch}',
    SlotKind.now => 'now',
  };
}

/// One list for the day: events and timed tasks sorted by start (events first on a tie), free gaps of at least
/// [minGap] minutes between them (and, with working hours, from the start of work to the first row and from the
/// last row to the end of work), and on today the now line placed by time. Gaps never lie in the past: on today
/// they start at now.
List<Slot<E>> buildTimeline<E>({
  required String day,
  required List<({DateTime start, DateTime end, E event})> events,
  required List<TaskItem> tasks,
  required DateTime now,
  List<({int start, int end})> working = const [],
  int minGap = 30,
}) {
  final isToday = dayKey(now) == day;
  final items = <Slot<E>>[
    for (final e in events) Slot<E>._(SlotKind.event, e.start, e.end, event: e.event),
    for (final t in tasks)
      if (t.moment != null)
        Slot<E>._(SlotKind.task, t.moment!, t.moment!.add(Duration(minutes: taskLength(t))), task: t),
  ];
  items.sort((a, b) {
    final c = a.start.compareTo(b.start);
    if (c != 0) return c;
    return a.kind == b.kind ? 0 : (a.kind == SlotKind.event ? -1 : 1);
  });

  DateTime? workStart;
  DateTime? workEnd;
  for (final r in working) {
    final s = _at(day, r.start);
    final e = _at(day, r.end);
    if (workStart == null || s.isBefore(workStart)) workStart = s;
    if (workEnd == null || e.isAfter(workEnd)) workEnd = e;
  }

  final rows = <Slot<E>>[];
  void gap(DateTime from, DateTime to) {
    final s = isToday && now.isAfter(from) ? now : from;
    if (to.difference(s).inMinutes >= minGap) rows.add(Slot<E>._(SlotKind.gap, s, to));
  }

  DateTime? cursor = workStart;
  for (final it in items) {
    if (cursor != null) gap(cursor, it.start);
    rows.add(it);
    cursor = cursor == null || it.end.isAfter(cursor) ? it.end : cursor;
  }
  if (workEnd != null && cursor != null) {
    gap(cursor, workEnd);
  } else if (workEnd != null && workStart != null && items.isEmpty) {
    gap(workStart, workEnd);
  }

  if (isToday) {
    final i = rows.indexWhere((r) => r.start.isAfter(now) || (r.kind == SlotKind.gap && !r.start.isBefore(now)));
    final mark = Slot<E>._(SlotKind.now, now, now);
    i == -1 ? rows.add(mark) : rows.insert(i, mark);
  }
  return rows;
}

/// Working hours used when the person hasn't set any (the same as the web): 09:00–18:00.
const defaultWorking = [(start: 9 * 60, end: 18 * 60)];

/// Free minutes inside [working] on [day], after [from], outside [busy], counting only gaps ≥ [min] minutes.
int freeMinutes(
  String day,
  List<({int start, int end})> working,
  List<({DateTime start, DateTime end})> busy,
  DateTime from, {
  int min = 15,
}) {
  var free = <({DateTime start, DateTime end})>[
    for (final r in working) (start: _at(day, r.start).isAfter(from) ? _at(day, r.start) : from, end: _at(day, r.end)),
  ].where((r) => r.end.isAfter(r.start)).toList();
  for (final b in busy) {
    free = [
      for (final f in free)
        if (!b.end.isAfter(f.start) || !b.start.isBefore(f.end))
          f
        else ...[
          if (b.start.isAfter(f.start)) (start: f.start, end: b.start),
          if (f.end.isAfter(b.end)) (start: b.end, end: f.end),
        ],
    ];
  }
  return free.map((f) => f.end.difference(f.start).inMinutes).where((m) => m >= min).fold(0, (s, m) => s + m);
}

/// "3 h 10 m", "45 m", "6 h"
String spanWords(int min) {
  final h = min ~/ 60;
  final m = min % 60;
  return h > 0 ? (m > 0 ? '$h h $m m' : '$h h') : '$m m';
}

/// The summary line under the title (spec 0026 §1). Today: `4 tasks · 2 events left · 3 h 10 m free`; another
/// day: `5 tasks · 1 event · 6 h free`. Parts with nothing to say are left out.
String summaryLine({required bool isToday, required int openTasks, required int events, required int freeMin}) {
  final parts = <String>[
    if (openTasks > 0) '$openTasks ${openTasks == 1 ? 'task' : 'tasks'}',
    if (events > 0) '$events ${events == 1 ? 'event' : 'events'}${isToday ? ' left' : ''}',
    if (freeMin >= 15) '${spanWords(freeMin)} free',
  ];
  if (parts.isEmpty) return isToday ? 'Nothing left on the clock' : 'Nothing planned';
  return parts.join(' · ');
}

/// Up to three load dots for a day in the week strip: one per ~3 planned tasks and events.
int loadDots(int items) => items <= 0 ? 0 : (items / 3).ceil().clamp(1, 3);

/// Planned open tasks per day (for the week strip's dots).
Map<String, int> tasksPerDay(List<TaskItem> tasks) {
  final out = <String, int>{};
  for (final t in tasks) {
    if (t.done) continue;
    final d = t.day;
    if (d != null) out[d] = (out[d] ?? 0) + 1;
  }
  return out;
}

/// The words quick add gets when a free gap's + is pressed: `at 3pm`, `at 3:30pm`.
String atWords(DateTime t) {
  final h12 = t.hour % 12 == 0 ? 12 : t.hour % 12;
  final m = t.minute == 0 ? '' : ':${t.minute.toString().padLeft(2, '0')}';
  return 'at $h12$m${t.hour < 12 ? 'am' : 'pm'}';
}

/// Rounds a moment to the nearest 5 minutes (dropping an Anytime task on the timeline).
DateTime roundTo5(DateTime t) {
  final m = ((t.minute + 2) ~/ 5) * 5;
  return DateTime(t.year, t.month, t.day, t.hour, 0).add(Duration(minutes: m));
}

/// The views of Today. Day is the new default; the choice is remembered under [todayViewKey].
const todayViews = ['day', 'list', 'board', 'calendar'];
const todayViewKey = 'orvyn.today.mode';
String readTodayView(String? v) => todayViews.contains(v) ? v! : 'day';
