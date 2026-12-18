import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/match.dart';
import 'package:orvyn/money/money.dart';
import 'package:orvyn/money/search.dart';

/// The same fixtures as packages/money (spec 0027 §B and §D, AC6): both sides must agree on every case.
void main() {
  group('one payment, many sightings (fixtures/match.json)', () {
    final cases =
        (jsonDecode(File('../../packages/money/fixtures/match.json').readAsStringSync()) as Map)['cases'] as List;
    test('has at least 20 cases', () => expect(cases.length, greaterThanOrEqualTo(20)));
    for (final c in cases.cast<Map<String, dynamic>>()) {
      test(c['id'] as String, () {
        final candidate = Sighting2.fromJson(c['candidate'] as Map<String, dynamic>);
        final recent = [for (final r in c['recent'] as List) Sighting2.fromJson(r as Map<String, dynamic>)];
        expect(matchPayment(candidate, recent), c['expect']);
      });
    }
    test('windows by pair of sources', () {
      expect(matchWindow('sms', 'notification'), const Duration(minutes: 10));
      expect(matchWindow('notification', 'email'), const Duration(hours: 6));
      expect(matchWindow('statement', 'manual'), const Duration(hours: 36));
      expect(matchWindow('recurring', 'statement'), const Duration(days: 3));
      expect(matchWindow('voice', 'notification'), const Duration(hours: 2));
      expect(matchWindow('manual', 'drop'), isNull);
    });
  });

  group('merging a sighting into the recorded row', () {
    test('adds the source and fills what was missing', () {
      expect(
        mergeSighting(
          {
            'source': 'sms',
            'seenIn': <String>[],
            'refNo': null,
            'rawMerchant': '',
            'accountId': null,
            'reviewed': false,
          },
          {
            'source': 'email',
            'refNo': '634512345678',
            'dedupeKey': 'ref:634512345678',
            'rawMerchant': 'SWIGGY',
            'accountId': 'acc-1',
          },
        ),
        {
          'seenIn': ['sms', 'email'],
          'refNo': '634512345678',
          'dedupeKey': 'ref:634512345678',
          'rawMerchant': 'SWIGGY',
          'accountId': 'acc-1',
        },
      );
    });
    test('never overwrites what the person chose or what the row has', () {
      expect(
        mergeSighting(
          {
            'source': 'email',
            'seenIn': ['email', 'sms'],
            'refNo': '111111111111',
            'categoryId': 'cat-food',
            'note': 'dinner',
            'reviewed': true,
            'accountId': 'acc-1',
          },
          {'source': 'sms', 'refNo': '111111111111', 'categoryId': 'cat-other', 'note': 'x', 'accountId': 'acc-2'},
        ),
        isEmpty,
      );
    });
    test('fills a category on a row not looked at yet, and keeps a recurring row its schedule', () {
      expect(
        mergeSighting(
          {
            'source': 'recurring',
            'seenIn': ['recurring'],
            'categoryId': null,
            'reviewed': false,
          },
          {
            'source': 'sms',
            'categoryId': 'cat-rent',
            'seenIn': ['sms', 'notification'],
          },
        ),
        {
          'seenIn': ['recurring', 'sms', 'notification'],
          'categoryId': 'cat-rent',
        },
      );
    });
  });

  group('search words (fixtures/search.json)', () {
    final json = jsonDecode(File('../../packages/money/fixtures/search.json').readAsStringSync()) as Map;
    final ctxJson = json['context'] as Map;
    final ctx = MoneyQueryContext(
      today: ctxJson['today'] as String,
      categories: [
        for (final c in (ctxJson['categories'] as List).cast<Map<String, dynamic>>())
          (id: c['id'] as String, name: c['name'] as String, slug: c['slug'] as String?),
      ],
      accounts: [
        for (final a in (ctxJson['accounts'] as List).cast<Map<String, dynamic>>())
          (
            id: a['id'] as String,
            name: a['name'] as String,
            institution: a['institution'] as String?,
            last4: a['last4'] as String?,
            kind: a['kind'] as String,
          ),
      ],
    );
    final cases = (json['cases'] as List).cast<Map<String, dynamic>>();
    test('has at least 20 cases', () => expect(cases.length, greaterThanOrEqualTo(20)));
    for (final c in cases) {
      test(c['q'] as String, () => expect(parseMoneyQuery(c['q'] as String, ctx).toJson(), c['expect']));
    }

    // the same as "which payments a query finds" in packages/money/test/search.test.ts, on the phone's clock
    TxItem tx([Map<String, dynamic> f = const {}]) => TxItem('t', {
      'amountMinor': 124000,
      'direction': 'debit',
      'occurredAt': DateTime(2026, 12, 18, 0, 10).toUtc().toIso8601String(),
      'merchant': 'Swiggy',
      'rawMerchant': 'UPI-RAZ*SWIGGY',
      'title': '',
      'note': 'dinner with Riya',
      'categoryId': 'c-food',
      'accountId': 'a-hdfc-card',
      'reviewed': false,
      'source': 'sms',
      'seenIn': ['sms', 'email'],
      ...f,
    });
    MoneyQuery q(String s) => parseMoneyQuery(s, ctx);
    test('text in the merchant, raw text and note', () {
      expect(matchesQuery(tx(), q('swiggy riya')), isTrue);
      expect(matchesQuery(tx(), q('raz')), isTrue);
      expect(matchesQuery(tx(), q('zomato')), isFalse);
    });
    test('amounts, exact and rounded', () {
      expect(matchesQuery(tx(), q('₹1,240')), isTrue);
      expect(matchesQuery(tx({'amountMinor': 123950}), q('₹1,240')), isTrue);
      expect(matchesQuery(tx({'amountMinor': 123950}), q('₹1,239.50')), isTrue);
      expect(matchesQuery(tx(), q('>2k')), isFalse);
      expect(matchesQuery(tx(), q('<2k')), isTrue);
    });
    test('category, account, state and source', () {
      expect(matchesQuery(tx(), q('food hdfc card to check from mail')), isTrue);
      expect(matchesQuery(tx({'reviewed': true}), q('to check')), isFalse);
      expect(
        matchesQuery(
          tx({
            'seenIn': ['sms'],
          }),
          q('from mail'),
        ),
        isFalse,
      );
      expect(matchesQuery(tx(), q('groceries')), isFalse);
      expect(matchesQuery(tx(), q('in')), isFalse);
    });
    test('dates', () {
      expect(matchesQuery(tx(), q('dec')), isTrue);
      expect(matchesQuery(tx(), q('today')), isTrue);
      expect(matchesQuery(tx(), q('last month')), isFalse);
    });
  });
}
