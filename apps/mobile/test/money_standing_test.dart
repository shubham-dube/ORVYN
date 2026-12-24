import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/standing.dart';

/// The same rules as packages/money (spec 0034 §1, §3, §6), held to the same fixtures.
void main() {
  final f = jsonDecode(File('../../packages/money/fixtures/standing.json').readAsStringSync()) as Map<String, dynamic>;
  List<Map<String, dynamic>> list(Object? v) => [for (final x in (v as List? ?? const [])) x as Map<String, dynamic>];
  Standing run(Map<String, dynamic> i) => standing(
    asOf: i['asOf'] as String,
    day: i['day'] as String?,
    accounts: [for (final a in list(i['accounts'])) StandingAccount.fromJson(a)],
    pools: [for (final p in list(i['pools'])) Pool.fromJson(p)],
    points: [for (final p in list(i['points'])) BalancePoint.fromJson(p)],
    txs: [for (final t in list(i['txs'])) StandingTx.fromJson(t)],
    stable: [for (final s in list(i['stable'])) StablePart.fromJson(s)],
    expected: [for (final e in list(i['expected'])) ExpectedMoney.fromJson(e)],
    cash: [for (final g in list(i['cash'])) CashGroup.fromJson(g)],
    people: [
      for (final p in list(i['people']))
        (
          balanceMinor: p['balanceMinor'] as int,
          sure: p['sure'] as bool? ?? true,
          archived: p['archived'] as bool? ?? false,
        ),
    ],
  );

  group('where my money stands', () {
    for (final c in list(f['cases'])) {
      test(c['name'] as String, () {
        final s = run(c['input'] as Map<String, dynamic>);
        final want = c['expect'] as Map<String, dynamic>;
        final top = <String, Object?>{
          'myMoneyMinor': s.myMoneyMinor,
          'onCardsMinor': s.onCardsMinor,
          'stableDebtMinor': s.stableDebtMinor,
          'inHandMinor': s.inHandMinor,
          'short': s.short,
          'expectedMinor': s.expectedMinor,
          'afterExpectedMinor': s.afterExpectedMinor,
          'allClearedMinor': s.allClearedMinor,
          'loansMinor': s.loansMinor,
          'onTheWayMinor': s.onTheWayMinor,
          'withPeopleMinor': s.withPeopleMinor,
          'withPeopleMaybeMinor': s.withPeopleMaybeMinor,
          'holdForOthersMinor': s.holdForOthersMinor,
          'unknown': s.unknown,
          'anyKnown': s.anyKnown,
          'stable': [
            for (final p in s.stable) {'key': p.key, 'name': p.name, 'amountMinor': p.amountMinor},
          ],
          'notExplained': [
            for (final n in s.notExplained) {'id': n.id, 'at': n.at, 'amountMinor': n.amountMinor},
          ],
        };
        for (final e in want.entries) {
          if (e.key == 'accounts' || e.key == 'pools') continue;
          expect(top[e.key], e.value, reason: e.key);
        }
        for (final e in (want['accounts'] as Map<String, dynamic>? ?? const {}).entries) {
          final a = s.accounts.firstWhere((x) => x.id == e.key);
          final got = <String, Object?>{
            'nowMinor': a.nowMinor,
            'movedMinor': a.movedMinor,
            'source': a.known?.source,
            'stale': a.stale,
            'side': a.side,
            'freeMinor': a.freeMinor,
          };
          for (final w in (e.value as Map<String, dynamic>).entries) {
            expect(got[w.key], w.value, reason: '${e.key}.${w.key}');
          }
        }
        for (final e in (want['pools'] as Map<String, dynamic>? ?? const {}).entries) {
          final p = s.pools.firstWhere((x) => x.id == e.key);
          final got = <String, Object?>{
            'usedMinor': p.usedMinor,
            'freeMinor': p.freeMinor,
            'unplacedMinor': p.unplacedMinor,
            'source': p.known?.source,
          };
          for (final w in (e.value as Map<String, dynamic>).entries) {
            expect(got[w.key], w.value, reason: '${e.key}.${w.key}');
          }
        }
      });
    }
  });

  test('stable debt on a day', () {
    final parts = [
      for (final s in list((list(f['cases']).first['input'] as Map<String, dynamic>)['stable'])) StablePart.fromJson(s),
    ];
    for (final d in list(f['stableOn'])) {
      expect(
        stableOn(parts, d['day'] as String).fold<int>(0, (s, p) => s + p.amountMinor),
        d['expect'],
        reason: '${d['day']}',
      );
    }
  });

  group('the figure a bank message prints', () {
    for (final c in f['balances'] as List) {
      test((c[0] as String).length > 40 ? (c[0] as String).substring(0, 40) : c[0] as String, () {
        final r = readBalance(c[0] as String);
        expect(r == null ? null : {'kind': r.kind, 'amountMinor': r.amountMinor}, c[1]);
      });
    }
  });
}
