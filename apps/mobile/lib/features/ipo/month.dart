import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import '../money_cards_page.dart' show openCash;
import 'data.dart';
import 'kit.dart';
import 'look.dart';

/// Plan the next 30 days (spec 0035 §8, §12): the card cash, the money each day, and every IPO.
class IpoMonthScreen extends ConsumerStatefulWidget {
  const IpoMonthScreen({super.key});
  @override
  ConsumerState<IpoMonthScreen> createState() => _IpoMonthScreenState();
}

class _IpoMonthScreenState extends ConsumerState<IpoMonthScreen> {
  bool _ready = false;

  @override
  Widget build(BuildContext context) {
    final path = '/ipo/month${_ready ? '?who=ready' : ''}';
    final v = ref.watch(ipoGetProvider(path)).value;
    final cash = v == null ? 0 : (mapOf(v)['cardCashMinor'] as num);
    return IpoSubPage(
      title: 'Next 30 days',
      path: path,
      actions: [
        IpoChip(
          'Ready only',
          tone: _ready ? 'accent' : null,
          tall: true,
          onTap: () => setState(() => _ready = !_ready),
        ),
        const SizedBox(width: 8),
      ],
      bar: cash > 0
          ? Act(
              'Plan the card cash',
              look: 'pri',
              size: 52,
              wide: true,
              onTap: () => openCash(context, amountMinor: cash.round(), forIpos: true),
            )
          : null,
      builder: (context, data) {
        final m = mapOf(data);
        final issues = rowsOf(m['issues']);
        return [
          _Cash(m),
          if (issues.isEmpty)
            const IpoCard(child: Nothing('No IPOs with dates in the next 30 days yet.'))
          else ...[
            _Days(m),
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const CardHead('Each IPO'),
                  Rows([for (final i in issues) _issue(context, i)]),
                ],
              ),
            ),
          ],
        ];
      },
    );
  }

  Widget _issue(BuildContext context, J i) {
    final gain = i['gainPct'] as num?;
    final n = (i['accounts'] as num).toInt();
    final applied = i['applied'] == true;
    final (word, tone) = applied
        ? ('Applied', 'good')
        : gain == null
        ? ('No GMP yet', null)
        : switch (i['verdict']) {
            'all' => ('Apply with all', 'good'),
            'ready' => ('Ready only', 'accent'),
            _ => ('Skip', null),
          };
    return Line(
      i['name'] as String,
      lead: CompanyTile(i['name'] as String, logo: i['logo'] as String?, size: 32),
      sub: n == 0
          ? (gain == null ? 'opens ${dayMonth(i['openDate'] as String)}' : 'skip')
          : [count(n, 'account'), if (gain != null) pct(gain)].join(' · '),
      onTap: () => context.push('/ipo/${i['id']}'),
      end: IpoChip(word, tone: tone),
    );
  }
}

class _Cash extends StatelessWidget {
  const _Cash(this.m);
  final J m;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cash = m['cardCashMinor'] as num, cost = m['cardCostMinor'] as num, profit = m['profitMinor'] as num;
    final need = cash > 0;
    final net = profit - cost;
    final n = cost > 0 ? (profit / cost).floor() : 0;
    final by = m['cardCashBy'] as String?;
    final strong = ipoText(l, 13.5, w: FontWeight.w600);
    return IpoCard(
      label: 'Card cash',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Hero36('Take for IPOs', need ? inr(cash) : 'Nothing'),
          const SizedBox(height: 6),
          Text.rich(
            TextSpan(
              children: need
                  ? [
                      const TextSpan(text: 'From '),
                      TextSpan(text: m['cardName'] as String? ?? 'a card', style: strong),
                      if (by != null) ...[const TextSpan(text: ' on '), TextSpan(text: longDay(by), style: strong)],
                      TextSpan(text: '. Costs ${inr(cost)}, expected profit ${inr(profit)}.'),
                    ]
                  : [
                      TextSpan(
                        text: (m['peakMinor'] as num) > 0
                            ? 'What people hold and your own money cover the busiest day. Expected profit ${inr(profit)}.'
                            : 'No IPO worth money in the next 30 days yet.',
                      ),
                    ],
            ),
            style: ipoText(l, 13.5),
          ),
          if ((m['worthIt'] as num) > 0) ...[
            const SizedBox(height: 12),
            Verdict(
              net <= 0
                  ? 'Not worth its cost'
                  : need
                  ? (n > 1 ? 'Worth it: $n× its cost' : 'Worth it')
                  : 'Costs nothing extra',
              inr(net, plus: net > 0),
              tone: net > 0 ? 'good' : 'warn',
            ),
          ],
        ],
      ),
    );
  }
}

class _Days extends StatelessWidget {
  const _Days(this.m);
  final J m;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final days = rowsOf(m['days']);
    final held = m['peopleHoldMinor'] as num, peak = m['peakMinor'] as num;
    final from = m['peakDay'] as String?, to = m['peakTo'] as String?;
    final when = from == null ? '' : (to == null || to == from ? ', ${dayMonth(from)}' : ', ${dayRange(from, to)}');
    const tall = 112.0;
    // a little air above the tallest bar, as on the canvas
    final top = math.max(1, math.max(peak, held)) * 1.083;
    double h(num v) => v / top * tall;
    final words = 'Peak ${inr(peak)}$when. People hold ${inr(held)}.';
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CardHead('Money needed each day', sub: words, gap: 14),
          Semantics(
            label: 'Money needed each day. $words',
            child: SizedBox(
              height: 130,
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        for (final (i, d) in days.indexed) ...[
                          if (i > 0) const SizedBox(width: 3),
                          Expanded(
                            child: Container(
                              height: (d['outMinor'] as num) > 0 ? math.max(4, h(d['outMinor'] as num)) : 2,
                              decoration: BoxDecoration(
                                color: (d['outMinor'] as num) == 0
                                    ? (l.dark ? l.c.line : l.c.sunken)
                                    : chartColour(l, (d['outMinor'] as num) > held ? 'over' : 'asked'),
                                borderRadius: const BorderRadius.vertical(top: Radius.circular(4)),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (held > 0)
                    Positioned(
                      left: 0,
                      right: 0,
                      bottom: h(held),
                      child: CustomPaint(size: const Size.fromHeight(2), painter: _Dashes(l.c.success)),
                    ),
                ],
              ),
            ),
          ),
          if (days.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: ExcludeSemantics(
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    for (final i in [0, days.length ~/ 3, days.length * 2 ~/ 3, days.length - 1])
                      Text(dayMonth(days[i]['day'] as String), style: ipoText(l, 11.5, c: l.c.text2)),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Dashes extends CustomPainter {
  const _Dashes(this.colour);
  final Color colour;
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = colour
      ..strokeWidth = 2;
    for (var x = 0.0; x < size.width; x += 8) {
      canvas.drawLine(Offset(x, 1), Offset(math.min(x + 5, size.width), 1), p);
    }
  }

  @override
  bool shouldRepaint(_Dashes old) => old.colour != colour;
}
