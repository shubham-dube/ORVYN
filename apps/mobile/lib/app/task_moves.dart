import 'day_timeline.dart';
import 'today.dart';

/// Where a task can go (spec 0033 §4), pure and unit-tested. The same rules as the web's `lib/task-moves.ts`.
/// Everything is local time.

String _iso(DateTime d) => d.toUtc().toIso8601String();
DateTime _at(String day, int minutes) {
  final d = DateTime.parse(day);
  return DateTime(d.year, d.month, d.day, minutes ~/ 60, minutes % 60);
}

/// On another day, at the same time of day if it has one. Today, a time already gone is dropped: any time today.
Map<String, dynamic> onDay(TaskItem t, String day, DateTime now) {
  String? moved(DateTime? at) {
    if (at == null) return null;
    final to = _at(day, at.hour * 60 + at.minute);
    return day == dayKey(now) && !to.isAfter(now) ? null : _iso(to);
  }

  final dueAt = moved(t.dueAt);
  final start = moved(t.scheduledStart);
  return {'dueAt': dueAt, 'scheduledStart': start, 'dueDate': dueAt != null || start != null ? null : day};
}

Map<String, dynamic> atTime(DateTime at) => {'dueAt': _iso(at), 'dueDate': null, 'scheduledStart': null};

/// At a moment on the calendar. A task that was only due at a time is due at the new one; anything else is planned
/// there, and a due day that no longer fits goes along.
Map<String, dynamic> placeAt(TaskItem t, DateTime at) {
  final start = _iso(at);
  if (t.dueAt != null && t.scheduledStart == null) return {'dueAt': start, 'dueDate': null};
  final day = dayKey(at);
  if (t.dueAt != null) {
    return dayKey(t.dueAt!).compareTo(day) >= 0 ? {'scheduledStart': start} : {'scheduledStart': start, 'dueAt': null};
  }
  return {'scheduledStart': start, if (t.dueDate != null) 'dueDate': day};
}

const someday = <String, dynamic>{'dueDate': null, 'dueAt': null, 'scheduledStart': null};

/// The first free half hour this evening: 8 PM if it can be, then later, then earlier. Null when the evening is gone
/// or full.
DateTime? tonightSlot(DateTime now, List<({DateTime start, DateTime end})> busy, {int minutes = 30}) {
  final day = dayKey(now);
  for (final m in const [1200, 1230, 1260, 1290, 1320, 1350, 1170, 1140, 1110, 1080]) {
    final s = _at(day, m);
    final e = s.add(Duration(minutes: minutes));
    if (s.isAfter(now) && !busy.any((b) => b.start.isBefore(e) && b.end.isAfter(s))) return s;
  }
  return null;
}

typedef Place = ({String key, String label, String? day});

/// The six tiles. Saturday is the coming one, unless that is today or tomorrow; next week is its Monday.
List<Place> places(DateTime now, {required bool repeats}) {
  final today = dayKey(now);
  final wd = now.weekday - 1; // Monday 0
  final toSat = 5 - wd;
  final toMon = 7 - wd;
  return [
    (key: 'tonight', label: 'Tonight', day: today),
    (key: 'tomorrow', label: 'Tomorrow', day: addDays(today, 1)),
    (
      key: 'weekend',
      label: toSat > 1 ? 'Saturday' : 'Next Saturday',
      day: addDays(today, toSat > 1 ? toSat : toSat + 7),
    ),
    (key: 'week', label: 'Next week', day: addDays(today, toMon > 1 ? toMon : toMon + 7)),
    (key: 'pick', label: 'Pick a day', day: null),
    // a repeating task needs a day to repeat from
    if (!repeats) (key: 'someday', label: 'Someday', day: null),
  ];
}
