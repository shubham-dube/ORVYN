import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/app/day_arc.dart';
import 'package:orvyn/app/task_moves.dart';
import 'package:orvyn/app/today.dart';
import 'package:orvyn/app/today_review.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'support/fake_server.dart';
import 'support/harness.dart';

// Today v3 (spec 0033) on the phone. The harness clock is Monday 16 Nov 2026, 09:30.
String iso(DateTime d) => d.toUtc().toIso8601String();
TaskItem t(Map<String, dynamic> f) => TaskItem('t', {'title': 't', ...f});

Future<FakeSyncBackend> openToday(WidgetTester tester, AppHarness h, void Function(FakeSyncBackend) seeds) async {
  final b = FakeSyncBackend()..attach(h.server);
  seeds(b);
  h.server.on('GET /today/review', (_) => review(DateTime(2026, 11, 16)));
  await h.pump(tester);
  await tester.tap(find.bySemanticsLabel('Today'));
  await settle(tester, 20);
  return b;
}

void main() {
  final now = DateTime(2026, 11, 16, 9, 30);

  group('where a task can go', () {
    test('another day keeps the time; today drops a time already gone', () {
      final at8 = t({'dueAt': iso(DateTime(2026, 11, 14, 8))});
      expect(onDay(at8, '2026-11-17', now), {
        'dueAt': iso(DateTime(2026, 11, 17, 8)),
        'scheduledStart': null,
        'dueDate': null,
      });
      expect(onDay(at8, '2026-11-16', now), {'dueAt': null, 'scheduledStart': null, 'dueDate': '2026-11-16'});
      expect(onDay(t({'dueDate': '2026-11-14'}), '2026-11-17', now)['dueDate'], '2026-11-17');
    });

    test('tonight is 8 PM, else the next free half hour, else nothing', () {
      expect(tonightSlot(now, const []), DateTime(2026, 11, 16, 20));
      final busy = [(start: DateTime(2026, 11, 16, 19, 45), end: DateTime(2026, 11, 16, 21))];
      expect(tonightSlot(now, busy), DateTime(2026, 11, 16, 21));
      expect(tonightSlot(DateTime(2026, 11, 16, 23), const []), isNull);
    });

    test('the tiles: Saturday and next Monday; no Someday for a repeating task', () {
      final p = places(now, repeats: false);
      expect([for (final x in p) x.day], ['2026-11-16', '2026-11-17', '2026-11-21', '2026-11-23', null, null]);
      expect(places(now, repeats: true).any((x) => x.key == 'someday'), isFalse);
      final fri = places(DateTime(2026, 11, 20, 9), repeats: false);
      expect(fri[2].label, 'Next Saturday');
      expect(fri[2].day, '2026-11-28');
    });
  });

  group('the arc', () {
    final day = DateTime(2026, 11, 16);
    ArcItem i(int from, int to, {bool closed = false}) => ArcItem(
      key: '$from',
      title: '$from',
      start: day.add(Duration(minutes: from)),
      end: day.add(Duration(minutes: to)),
      closed: closed,
    );
    test('covers 7 to 11 PM, and more when something lies outside', () {
      expect(arcHours([i(600, 660)], day), (from: 7, to: 23));
      expect(arcHours([i(330, 360), i(1410, 1440)], day), (from: 5, to: 24));
      expect(arcFraction(DateTime(2026, 11, 16, 15), day, (from: 7, to: 23)), 0.5);
    });
    test('what is on beats what is next, and the words say how long', () {
      final on = i(540, 600);
      final next = i(630, 660);
      expect(upNext([next, on], now), on);
      expect(upNext([next, i(540, 600, closed: true)], now), next);
      expect(bigWords(on, now), 'Now');
      expect(bigWords(next, now), 'in 1h');
      expect(bigWords(i(580, 600), now), 'in 10 min');
    });
  });

  test('how a task ended: on time is any time that day', () {
    String how(Map<String, dynamic> f) => howEnded(t(f));
    expect(how({'dueAt': iso(DateTime(2026, 11, 16, 9)), 'completedAt': iso(DateTime(2026, 11, 16, 23))}), 'On time');
    expect(how({'dueDate': '2026-11-15', 'completedAt': iso(now)}), 'Late');
    expect(how({'dueDate': '2026-11-15', 'completedAt': iso(now), 'skipped': true}), startsWith('Skipped'));
  });

  test('the review reads what the server sends, and survives missing parts', () {
    final r = TodayReview.of(review(DateTime(2026, 11, 16)));
    expect(r.ranges.map((x) => x.days), [7, 28, 56]);
    expect(r.ranges[1].pct.skipped, 19);
    expect(r.insight!.pct, 35);
    expect(TodayReview.of(const {}).isEmpty, isTrue);
  });

  testWidgets('skip with a reason closes it, Undo brings it back; moving keeps it open', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today']));
    final b = await openToday(
      tester,
      h,
      (b) => seed(b, 'today.task', 'a', {'title': 'Fix the tap', 'dueDate': '2026-11-15'}),
    );
    Map<String, dynamic> row() => b.rows['today.task/a']!;
    expect(find.text('Overdue'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Move or skip Fix the tap'));
    await tapIt(tester, find.bySemanticsLabel('Skip: No time'));
    await settle(tester, 20);
    expect(row(), containsPair('skipped', true));
    expect(row(), containsPair('skipReason', 'no_time'));
    expect(row()['completedAt'], isNotNull);
    expect(find.text('Overdue'), findsNothing);
    expect(find.text('Closed today'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Undo'));
    await settle(tester, 20);
    expect(row()['completedAt'], isNull);
    expect(row()['skipped'], isNot(true));
    expect(find.text('Overdue'), findsOneWidget);

    await tapIt(tester, find.bySemanticsLabel('Move or skip Fix the tap'));
    await tapIt(tester, find.bySemanticsLabel(RegExp('^Tomorrow, ')));
    await settle(tester, 20);
    expect(row()['dueDate'], '2026-11-17');
    expect(row()['completedAt'], isNull);
    await tester.pump(const Duration(seconds: 7));
    await finish(tester);
  });

  testWidgets('swipe right is done, swipe left opens Move or skip', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today']));
    final b = await openToday(tester, h, (b) {
      seed(b, 'today.task', 'a', {'title': 'Water the plants', 'dueDate': '2026-11-16'});
      seed(b, 'today.task', 'b', {'title': 'Pay the rent', 'dueDate': '2026-11-16'});
    });
    await tester.drag(find.text('Pay the rent'), const Offset(-220, 0));
    await settle(tester, 20);
    expect(find.bySemanticsLabel('Skip: No time'), findsOneWidget);
    await tester.tapAt(const Offset(200, 40));
    await settle(tester, 20);
    expect(b.rows['today.task/b']!['completedAt'], isNull);
    await tester.drag(find.text('Water the plants'), const Offset(220, 0));
    await settle(tester, 20);
    expect(b.rows['today.task/a']!['completedAt'], isNotNull);
    await tester.pump(const Duration(seconds: 7));
    await finish(tester);
  });

  testWidgets('settle goes through what is overdue, one card at a time', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today']));
    final b = await openToday(tester, h, (b) {
      seed(b, 'today.task', 'a', {'title': 'Fix the tap', 'dueDate': '2026-11-13'});
      seed(b, 'today.task', 'b', {'title': 'Send the invoice', 'dueDate': '2026-11-14'});
    });
    await tapIt(tester, find.bySemanticsLabel('Settle them'));
    expect(find.text('2 tasks to settle'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('I did it'));
    await settle(tester, 30);
    expect(find.text('1 task to settle'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Do today'));
    await settle(tester, 30);
    expect(b.rows.values.where((r) => r['completedAt'] != null), hasLength(1));
    expect(b.rows.values.where((r) => r['dueDate'] == '2026-11-16' && r['completedAt'] == null), hasLength(1));
    await tapIt(tester, find.bySemanticsLabel('Back to today'));
    expect(find.text('Overdue'), findsNothing);
    await tester.pump(const Duration(seconds: 7));
    await finish(tester);
  });

  // a small phone, and large text: an overflow is an exception, which fails the test
  for (final (width, scale) in [(320.0, 1.0), (360.0, 1.6)]) {
    testWidgets('every view fits a ${width.toInt()} px phone at text size $scale', (tester) async {
      final h = AppHarness()..signedInAs(userJson(ent: ['today']));
      await openToday(tester, h, (b) {
        seed(b, 'today.project', 'job', {'name': 'A project with quite a long name', 'colour': 'cyan'});
        seed(b, 'today.task', 'a', {
          'title': 'A long task title that needs more than one line on a phone',
          'dueDate': '2026-11-13',
          'durationMin': 45,
          'projectId': 'job',
          'moves': 3,
          'priority': 3,
          'tags': ['urgent'],
          'rrule': 'FREQ=DAILY',
        });
        seed(b, 'today.task', 'b', {'title': 'Call', 'dueAt': iso(DateTime(2026, 11, 16, 18)), 'durationMin': 15});
        seed(b, 'today.event', 'e', {
          'title': 'Quarterly planning with the whole design team',
          'start': iso(DateTime(2026, 11, 16, 10)),
          'end': iso(DateTime(2026, 11, 16, 11)),
          'location': 'https://meet.google.com/abc-defg-hij',
        });
      });
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width, 700);
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await settle(tester, 20);
      await tapIt(tester, find.bySemanticsLabel(RegExp('^Move or skip A long')));
      await tester.binding.handlePopRoute(); // the system's back
      await settle(tester, 20);
      await tapIt(tester, find.bySemanticsLabel('Settle them'));
      await tester.tap(find.bySemanticsLabel('Close'));
      await settle(tester, 20);
      for (final v in ['Board', 'Calendar', 'Review']) {
        await tapIt(tester, find.bySemanticsLabel(v));
        for (var i = 0; i < 6; i++) {
          await tester.drag(find.byType(Scrollable).first, const Offset(0, -450));
          await settle(tester, 3);
        }
        await tester.drag(find.byType(Scrollable).first, const Offset(0, 6000));
        await settle(tester, 20);
      }
      expect(find.text('How often you skip', skipOffstage: false), findsWidgets);
      await finish(tester);
    });
  }
}

Map<String, dynamic> review(DateTime today) {
  String k(DateTime d) => d.toIso8601String().substring(0, 10);
  Map<String, int> t(int a, int b, int c) => {'on_time': a, 'late': b, 'skipped': c};
  final range = {
    'days': 28, 'from': k(today.subtract(const Duration(days: 27))), 'total': 101, 'tally': t(69, 13, 19), //
    'pct': t(68, 13, 19), 'previousOnTime': 61, 'skipsPerWeek': 4.8, 'oneIn': 5, 'longestRun': 4,
    'perDay': [
      for (var i = 0; i < 28; i++)
        {
          'day': k(today.subtract(Duration(days: 27 - i))),
          'tally': t(1 + i * 7 % 4, i % 3 == 0 ? 1 : 0, i % 4 == 1 ? 1 : 0),
        },
    ],
    'reasons': [
      {'reason': 'no_time', 'count': 9},
      {'reason': 'not_needed', 'count': 7},
      {'reason': 'waiting', 'count': 2},
      {'reason': null, 'count': 1},
    ],
    'projects': [
      {'projectId': 'job', 'tally': t(38, 6, 9)},
      {'projectId': 'home', 'tally': t(20, 5, 8)},
      {'projectId': null, 'tally': t(11, 2, 2)},
    ],
  };
  return {
    'today': k(today),
    'ranges': [
      {...range, 'days': 7},
      range,
      {...range, 'days': 56},
    ],
    'weeks': [
      for (final (i, p) in [16, 19, 16, 17, 22, 30, 12, 10].indexed)
        {
          'from': k(today.subtract(Duration(days: 55 - i * 7))),
          'to': k(today.subtract(Duration(days: 49 - i * 7))),
          'total': 25,
          'skipped': p ~/ 4,
          'pct': p,
        },
    ],
    'heat': [
      {
        'part': 'morning',
        'days': [1, 0, 1, 0, 2, 2, 1],
      },
      {
        'part': 'midday',
        'days': [1, 1, 1, 2, 0, 2, 1],
      },
      {
        'part': 'evening',
        'days': [0, 0, 0, 0, 1, 0, 1],
      },
      {
        'part': 'night',
        'days': [4, 3, 6, 0, 4, 2, 0],
      },
    ],
    'insight': {'part': 'night', 'pct': 35, 'restPct': 12},
    'moved': [
      {'taskId': 'b', 'title': 'Renew bike insurance', 'moves': 3},
      {'taskId': 'c', 'title': 'Reply to the recruiter', 'moves': 2},
      {'taskId': 'h', 'title': 'Read the system design chapter', 'moves': 1},
    ],
  };
}
