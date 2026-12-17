import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/app/day_timeline.dart';
import 'package:orvyn/app/today.dart';

TaskItem task(String id, Map<String, dynamic> data) => TaskItem(id, {'title': id, ...data});
String iso(DateTime d) => d.toUtc().toIso8601String();

void main() {
  const day = '2026-12-18';
  DateTime at(int h, [int m = 0]) => DateTime(2026, 12, 18, h, m);

  group('tasksForDay', () {
    test('open tasks planned for the day, done ones finished that day, newest first', () {
      final tasks = [
        task('due', {'dueDate': day}),
        task('timed', {'dueAt': iso(at(15))}),
        task('block', {'scheduledStart': iso(at(10))}),
        task('deadline only', {'deadline': day}),
        task('other day', {'dueDate': '2026-12-19'}),
        task('inbox', {}),
        task('done early', {'dueDate': day, 'completedAt': iso(at(8))}),
        task('done late', {'completedAt': iso(at(11))}),
        task('done yesterday', {'dueDate': day, 'completedAt': iso(DateTime(2026, 12, 17, 9))}),
      ];
      final r = tasksForDay(tasks, day);
      expect(r.open.map((t) => t.id), ['due', 'timed', 'block', 'deadline only']);
      expect(r.done.map((t) => t.id), ['done late', 'done early']);
    });
  });

  group('buildTimeline', () {
    test('merges events and timed tasks by start, events first on a tie, with gaps of 30 min or more', () {
      final rows = buildTimeline<String>(
        day: day,
        events: [(start: at(10), end: at(11), event: 'standup'), (start: at(13), end: at(13, 20), event: 'lunch call')],
        tasks: [
          task('write', {'scheduledStart': iso(at(10)), 'durationMin': 45}),
          task('ping', {'dueAt': iso(at(11, 20))}),
        ],
        now: DateTime(2026, 12, 17, 9), // another day: no now line, no floor
      );
      expect(rows.map((r) => r.kind), [SlotKind.event, SlotKind.task, SlotKind.task, SlotKind.gap, SlotKind.event]);
      // 11:00 → 11:20 is too short; 11:20 (a moment) → 13:00 is a gap of 100 min
      final g = rows[3];
      expect(g.start, at(11, 20));
      expect(g.minutes, 100);
    });

    test('working hours add gaps before the first and after the last row', () {
      final rows = buildTimeline<String>(
        day: day,
        events: [(start: at(12), end: at(13), event: 'x')],
        tasks: const [],
        now: DateTime(2026, 12, 17),
        working: const [(start: 9 * 60, end: 17 * 60)],
      );
      expect(rows.map((r) => r.kind), [SlotKind.gap, SlotKind.event, SlotKind.gap]);
      expect(rows.first.minutes, 180);
      expect(rows.last.minutes, 240);
    });

    test('an empty day with working hours is one free gap', () {
      final rows = buildTimeline<String>(
        day: day,
        events: const [],
        tasks: const [],
        now: DateTime(2026, 12, 17),
        working: const [(start: 9 * 60, end: 17 * 60)],
      );
      expect(rows.single.kind, SlotKind.gap);
      expect(rows.single.minutes, 480);
    });

    test('on today the now line sits by time and gaps start at now', () {
      final rows = buildTimeline<String>(
        day: day,
        events: [(start: at(9), end: at(10), event: 'a'), (start: at(15), end: at(16), event: 'b')],
        tasks: const [],
        now: at(12),
      );
      expect(rows.map((r) => r.kind), [SlotKind.event, SlotKind.now, SlotKind.gap, SlotKind.event]);
      expect(rows[2].start, at(12));
      expect(rows[2].minutes, 180);
    });

    test('the now line goes last when everything is over', () {
      final rows = buildTimeline<String>(
        day: day,
        events: [(start: at(9), end: at(10), event: 'a')],
        tasks: const [],
        now: at(20),
      );
      expect(rows.last.kind, SlotKind.now);
    });

    test('a gap shorter than 30 min after now is left out', () {
      final rows = buildTimeline<String>(
        day: day,
        events: [(start: at(12, 20), end: at(13), event: 'a')],
        tasks: const [],
        now: at(12),
        working: const [(start: 9 * 60, end: 13 * 60)],
      );
      expect(rows.where((r) => r.kind == SlotKind.gap), isEmpty);
    });
  });

  group('free time and the summary', () {
    test('free minutes count only gaps of 15 min or more after from', () {
      final free = freeMinutes(
        day,
        const [(start: 9 * 60, end: 18 * 60)],
        [
          (start: at(10), end: at(11)),
          (start: at(11, 10), end: at(12)), // leaves a 10-minute gap: not counted
        ],
        at(9, 30),
      );
      // 9:30–10:00 (30) + 12:00–18:00 (360)
      expect(free, 390);
    });

    test('summary words', () {
      expect(
        summaryLine(isToday: true, openTasks: 4, events: 2, freeMin: 190),
        '4 tasks · 2 events left · 3 h 10 m free',
      );
      expect(summaryLine(isToday: false, openTasks: 5, events: 1, freeMin: 360), '5 tasks · 1 event · 6 h free');
      expect(summaryLine(isToday: true, openTasks: 1, events: 0, freeMin: 10), '1 task');
      expect(summaryLine(isToday: true, openTasks: 0, events: 0, freeMin: 0), 'Nothing left on the clock');
      expect(summaryLine(isToday: false, openTasks: 0, events: 0, freeMin: 0), 'Nothing planned');
      expect(spanWords(45), '45 m');
    });
  });

  group('week strip', () {
    test('Monday-first week and load dots', () {
      expect(weekDays(day), [
        '2026-12-14',
        '2026-12-15',
        '2026-12-16',
        '2026-12-17',
        '2026-12-18',
        '2026-12-19',
        '2026-12-20',
      ]);
      expect(weekDays('2026-12-14').first, '2026-12-14');
      expect(weekDays('2026-12-20').first, '2026-12-14');
      expect([0, 1, 3, 4, 6, 7, 20].map(loadDots), [0, 1, 1, 2, 2, 3, 3]);
      expect(addDays('2026-12-31', 1), '2027-01-01');
    });

    test('tasks per day counts open planned tasks only', () {
      final m = tasksPerDay([
        task('a', {'dueDate': day}),
        task('b', {'dueAt': iso(at(15))}),
        task('c', {'dueDate': day, 'completedAt': iso(at(9))}),
        task('d', {}),
      ]);
      expect(m, {day: 2});
    });
  });

  test('quick-add words for a gap, 5-minute rounding and the remembered view', () {
    expect(atWords(at(15)), 'at 3pm');
    expect(atWords(at(9, 30)), 'at 9:30am');
    expect(atWords(at(12, 5)), 'at 12:05pm');
    expect(atWords(at(0)), 'at 12am');
    expect(roundTo5(at(10, 2)), at(10));
    expect(roundTo5(at(10, 58)), at(11));
    expect(readTodayView('board'), 'board');
    expect(readTodayView(null), 'day');
    expect(readTodayView('nonsense'), 'day');
  });
}
