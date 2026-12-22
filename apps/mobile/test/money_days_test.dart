import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/money/days.dart';
import 'package:orvyn/money/standing.dart';

/// The same rules as packages/money/src/days.ts (spec 0034 §8), held to the same fixtures.
void main() {
  final f = jsonDecode(File('../../packages/money/fixtures/days.json').readAsStringSync()) as Map<String, dynamic>;
  List<Map<String, dynamic>> list(Object? v) => [for (final x in (v as List? ?? const [])) x as Map<String, dynamic>];
  final offset = Duration(minutes: (f['offsetMinutes'] as num).toInt());
  String dayOf(String iso) => DateTime.parse(iso).toUtc().add(offset).toIso8601String().substring(0, 10);
  final i = f['input'] as Map<String, dynamic>;
  final txs = [for (final t in list(i['txs'])) StandingTx.fromJson(t)];
  final figures = <String, DayFigures>{
    for (final d in list(f['days']))
      d['day'] as String: dayFigures(
        accounts: [for (final a in list(i['accounts'])) StandingAccount.fromJson(a)],
        points: [for (final p in list(i['points'])) BalancePoint.fromJson(p)],
        txs: txs,
        stable: [for (final s in list(i['stable'])) StablePart.fromJson(s)],
        asOf: d['asOf'] as String,
        day: d['day'] as String,
        dayOf: dayOf,
      ),
  };

  group('every day, kept', () {
    for (final d in list(f['days'])) {
      test('the figures of ${d['day']}', () {
        final g = figures[d['day']]!;
        final got = <String, int>{
          'inHandMinor': g.inHandMinor,
          'myMoneyMinor': g.myMoneyMinor,
          'onCardsMinor': g.onCardsMinor,
          'stableDebtMinor': g.stableDebtMinor,
          'cameInMinor': g.cameInMinor,
          'spentMinor': g.spentMinor,
          'lentMinor': g.lentMinor,
          'costMinor': g.costMinor,
          'notExplainedMinor': g.notExplainedMinor,
        };
        for (final e in (d['expect'] as Map<String, dynamic>).entries) {
          expect(got[e.key], e.value, reason: e.key);
        }
        final u = [for (final x in unusual(g, txs, dayOf)) x.txId == null ? x.kind : '${x.kind}:${x.txId}'];
        expect(u, d['unusual']);
      });
    }

    for (final w in list(f['why'])) {
      test('why In hand changed from ${w['from']} to ${w['to']}', () {
        final between = [
          for (final e in figures.entries)
            if (e.key.compareTo(w['from'] as String) > 0 && e.key.compareTo(w['to'] as String) <= 0) e.value,
        ];
        final y = whyChanged(figures[w['from']]!, figures[w['to']]!, between);
        final got = <String, int>{
          'changeMinor': y.changeMinor,
          'cameInMinor': y.cameInMinor,
          'spentMinor': y.spentMinor,
          'lentMinor': y.lentMinor,
          'stableChangeMinor': y.stableChangeMinor,
          'notExplainedMinor': y.notExplainedMinor,
        };
        for (final e in (w['expect'] as Map<String, dynamic>).entries) {
          expect(got[e.key], e.value, reason: e.key);
        }
      });
    }

    final c = f['cash'] as Map<String, dynamic>;
    final ci = c['input'] as Map<String, dynamic>;
    final ctxs = [for (final t in list(ci['txs'])) StandingTx.fromJson(t)];
    final cashDays = <String, DayFigures>{
      for (final d in list(c['days']))
        d['day'] as String: dayFigures(
          accounts: [for (final a in list(ci['accounts'])) StandingAccount.fromJson(a)],
          points: [for (final p in list(ci['points'])) BalancePoint.fromJson(p)],
          txs: ctxs,
          cash: [for (final g in list(ci['cash'])) CashGroup.fromJson(g)],
          asOf: d['asOf'] as String,
          day: d['day'] as String,
          dayOf: dayOf,
        ),
    };
    for (final d in list(c['days'])) {
      test('cash from a card: the figures of ${d['day']}', () {
        final g = cashDays[d['day']]!;
        final got = <String, int>{
          'inHandMinor': g.inHandMinor,
          'myMoneyMinor': g.myMoneyMinor,
          'onCardsMinor': g.onCardsMinor,
          'cameInMinor': g.cameInMinor,
          'spentMinor': g.spentMinor,
          'costMinor': g.costMinor,
          'notExplainedMinor': g.notExplainedMinor,
        };
        for (final e in (d['expect'] as Map<String, dynamic>).entries) {
          expect(got[e.key], e.value, reason: e.key);
        }
      });
    }
    test('cash from a card: only the cost moved In hand', () {
      final w = c['why'] as Map<String, dynamic>;
      final between = [
        for (final e in cashDays.entries)
          if (e.key.compareTo(w['from'] as String) > 0 && e.key.compareTo(w['to'] as String) <= 0) e.value,
      ];
      final y = whyChanged(cashDays[w['from']]!, cashDays[w['to']]!, between);
      final got = <String, int>{
        'changeMinor': y.changeMinor,
        'costMinor': y.costMinor,
        'spentMinor': y.spentMinor,
        'cameInMinor': y.cameInMinor,
        'notExplainedMinor': y.notExplainedMinor,
      };
      for (final e in (w['expect'] as Map<String, dynamic>).entries) {
        expect(got[e.key], e.value, reason: e.key);
      }
    });

    test('says what was unusual plainly, and reads a kept day back', () {
      final g = figures['2026-12-22']!;
      expect(
        [for (final u in unusual(g, txs, dayOf)) u.text],
        ['₹1,000 less than the payments explain', '₹50 at Metro card twice within 10 minutes'],
      );
      final back = DayFigures.fromJson({
        'day': g.day,
        'inHandMinor': g.inHandMinor,
        'accounts': [
          {'id': 'b1', 'name': 'Federal Savings', 'side': 'mine', 'nowMinor': 6300100, 'source': 'sms'},
        ],
        'stable': [
          {'key': 's1', 'name': 'Rent deposit', 'amountMinor': 2500000},
        ],
      });
      expect(back.accounts.single.source, 'sms');
      expect(back.stable.single.amountMinor, 2500000);
    });
  });
}
