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

  group('free time', () {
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
  });

  group('week strip', () {
    test('Monday-first week', () {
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
    expect(readTodayView(null), 'list');
    expect(readTodayView('day'), 'list', reason: 'the Day view is gone (spec 0033)');
  });
}
