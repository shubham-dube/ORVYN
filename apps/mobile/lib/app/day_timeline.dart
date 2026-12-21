import 'today.dart';

/// Today's day maths (spec 0026, 0033), pure and unit-tested, the same rules as the web's `lib/day-timeline.ts`: which
/// tasks belong to a picked day, how much of it is free, and the views. Everything is local time; a day is
/// `YYYY-MM-DD`.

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

/// Planned open tasks per day (what the calendar's week and the Move tiles say).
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

/// The views of Today (spec 0033). The List is the default; the choice is remembered under [todayViewKey]. A phone
/// that still remembers the old Day view gets the List.
const todayViews = ['list', 'board', 'calendar', 'review'];
const todayViewKey = 'orvyn.today.mode';
String readTodayView(String? v) => todayViews.contains(v) ? v! : 'list';
