import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/capture/route.dart';
import 'package:orvyn/capture/task_reader.dart';

/// The fields a fixture can name, for an item's first candidate (as packages/capture/test/route.test.ts).
Map<String, Object?> _fields(Candidate c, String tz) => switch (c) {
  TaskCandidate(:final task, :final inbox) => {
    'kind': 'task',
    'title': task.title,
    'inbox': inbox,
    'dueDate': task.dueDate,
    'dueAt': task.dueAt == null ? null : localStamp(task.dueAt!, tz),
  },
  MoneyCandidate(:final spend) => {
    'kind': c.kind,
    'amount': spend.amountMinor % 100 == 0 ? spend.amountMinor ~/ 100 : spend.amountMinor / 100,
    'category': spend.category,
  },
  EventCandidate(:final title, :final start, :final durationMin) => {
    'kind': 'event',
    'title': title,
    'start': localStamp(start, tz),
    'durationMin': durationMin,
  },
  LinkCandidate(:final suggested, :final url) => {'kind': 'link', 'suggested': suggested, 'url': url},
  FindCandidate(:final query) => {'kind': 'find', 'query': query},
  GoCandidate(:final route) => {'kind': 'go', 'route': route},
  _ => {'kind': c.kind},
};

RouteContext _ctx([List<String> f = const ['today', 'money', 'library', 'vault', 'assistant']]) =>
    RouteContext(now: DateTime.parse('2026-12-18T09:30:00+05:30'), timeZone: 'Asia/Kolkata', features: f);

void main() {
  final cases = (jsonDecode(File('../../packages/capture/fixtures/route.json').readAsStringSync()) as List)
      .cast<Map<String, dynamic>>();

  group('route fixtures (spec 0028 AC1, shared with packages/capture)', () {
    test('has at least 60 sentences', () => expect(cases.length, greaterThanOrEqualTo(60)));
    for (final k in cases) {
      final features = (k['features'] as List).cast<String>();
      test('${jsonEncode(k['input'])} [${features.join(',')}]', () {
        final tz = k['timeZone'] as String;
        final items = routeCapture(
          k['input'] as String,
          RouteContext(now: DateTime.parse(k['now'] as String), timeZone: tz, features: features),
        );
        final want = (k['expect'] as List).cast<Map<String, dynamic>>();
        final got = [
          for (final (n, i) in items.indexed)
            () {
              final f = i.candidates.isEmpty ? {'kind': 'none'} : _fields(i.candidates.first, tz);
              final keys = n < want.length ? want[n].keys : const ['kind'];
              return {for (final key in keys) key: f[key]};
            }(),
        ];
        expect(jsonEncode(got), jsonEncode(want));
      });
    }
  });

  test('offers alternatives the Becomes row can switch to', () {
    expect(routeCapture('call mom at 5', _ctx()).first.candidates.map((c) => c.kind), [
      'task',
      'note',
      'event',
      'ask',
    ]);
  });

  test('never offers what the person does not have', () {
    final kinds = routeCapture('spent 240 on lunch', _ctx(['today'])).first.candidates.map((c) => c.kind);
    expect(kinds, isNot(contains('expense')));
    expect(kinds, isNot(contains('note')));
    expect(routeCapture('spent 240 on lunch', _ctx(const [])).first.candidates, isEmpty);
  });

  test('matches the person’s category and account', () {
    final ctx = RouteContext(
      now: _ctx().now,
      timeZone: 'Asia/Kolkata',
      features: _ctx().features,
      categories: const [RouteCategory('c1', 'Food & dining', 'food'), RouteCategory('c2', 'Rent', 'rent')],
      accounts: const [
        RouteAccount('a1', 'Salary account', institution: 'HDFC', last4: '1234'),
        RouteAccount('a2', 'Wallet', kind: 'cash'),
      ],
    );
    final c = routeCapture('paid 240 lunch from hdfc', ctx).first.candidates.first as MoneyCandidate;
    expect((c.categoryId, c.accountId), ('c1', 'a1'));
    final cash = routeCapture('spent 80 on auto cash', ctx).first.candidates.first as MoneyCandidate;
    expect(cash.accountId, 'a2');
  });

  test('flags words that look like a date the rules did not read', () {
    final c = routeCapture('meet the plumber sometime after diwali', _ctx()).first.candidates.first;
    expect(c, isA<TaskCandidate>().having((t) => t.unread, 'unread', true));
  });

  test('reads day-first dates and Hinglish', () {
    final t = readTask('renew insurance 25/12', now: _ctx().now, timeZone: 'Asia/Kolkata');
    expect((t.title, t.dueDate), ('Renew insurance', '2026-12-25'));
    final r = readTask('dentist fri 11 for 45m !!', now: _ctx().now, timeZone: 'Asia/Kolkata');
    expect((r.title, localStamp(r.dueAt!, 'Asia/Kolkata'), r.durationMin, r.priority), (
      'Dentist',
      '2026-12-18 11:00',
      45,
      2,
    ));
  });

  test('splits lines, semicolons and lists', () {
    expect(splitCapture('a; b\n\n* c', _ctx()), ['a', 'b', 'c']);
    expect(splitCapture('1. buy milk\n2. call mom', _ctx()), ['buy milk', 'call mom']);
    expect(splitCapture('paid 1,200 for groceries', _ctx()), ['paid 1,200 for groceries']);
  });

  test('suggestions follow the time of day and each routes to its own kind', () {
    for (final h in ['08:00', '13:00', '19:00', '23:30']) {
      for (final x in captureSuggestions(DateTime.parse('2026-12-18T$h:00+05:30'))) {
        expect(routeCapture(x.text, _ctx()).first.candidates.first.kind, x.kind, reason: x.text);
      }
    }
  });

  test('the clipboard offers links and amounts, never codes', () {
    expect(clipboardOffer('https://amazon.in/dp/x'), isNotNull);
    expect(clipboardOffer('₹2,340'), isNotNull);
    expect(clipboardOffer('482913'), isNull);
    expect(clipboardOffer('Your OTP is 482913 for ₹2,340'), isNull);
    expect(clipboardOffer('hello there'), isNull);
  });
}
