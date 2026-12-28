import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import '../ipo/kit.dart' show ipoShape, ipoText;
import '../ipo/look.dart' show firstName;
import 'cards.dart' show jl, jm;
import 'data.dart';
import 'kit.dart';
import 'words.dart';

num _n(Object? x) => x as num? ?? 0;

/// Done, spent and focus: what the day came to. The ones a person hasn't got leave their place to the others.
class EveningStats extends StatelessWidget {
  const EveningStats({super.key, this.done, this.total = 0, this.safe, this.focus, required this.acts});
  final int? done;
  final int total;
  final J? safe;
  final J? focus;
  final HomeActions acts;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final allow = safe?['allowMinor'] as num?;
    final spent = _n(safe?['spentMinor']);
    final under = allow == null ? null : allow - spent;
    final bars = (focus?['bars'] as List? ?? const []).cast<num>();
    final core = l.place('core');
    const pad = EdgeInsets.all(12);
    final cards = [
      if (done != null)
        DashCard(
          padding: pad,
          onTap: () => acts.go('/today'),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Ring(done: done!, total: total, size: 56),
              const SizedBox(height: 8),
              Text(total == 0 ? 'none due' : 'done', style: k(l)),
            ],
          ),
        ),
      if (safe != null)
        DashCard(
          padding: pad,
          onTap: () => acts.go('/money'),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Spent', style: k(l)),
              const SizedBox(height: 8),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(inr(spent), style: ipoText(l, 18, w: bold, h: 1.25)),
              ),
              const SizedBox(height: 8),
              Bar(
                allow == null || allow == 0 ? 0 : spent / allow,
                under != null && under < 0 ? l.c.warning : l.place('money'),
              ),
              const SizedBox(height: 8),
              Text(
                under == null ? 'today' : '${inr(under.abs())} ${under < 0 ? 'over' : 'under'}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: k(l, c: under == null ? null : (under < 0 ? l.c.warning : l.c.success), size: 11),
              ),
            ],
          ),
        ),
      if (focus != null)
        DashCard(
          padding: pad,
          onTap: () => acts.go('/day'),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Focus', style: k(l)),
              const SizedBox(height: 8),
              Text(leftWords(_n(focus!['min'])), style: ipoText(l, 18, w: bold, h: 1.25)),
              const SizedBox(height: 8),
              SizedBox(
                height: 18,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    for (final (i, b) in bars.indexed) ...[
                      if (i > 0) const SizedBox(width: 2),
                      Expanded(
                        child: Container(
                          height: math.max(2, 18 * b / 100),
                          decoration: BoxDecoration(
                            color: core.withValues(alpha: b < 50 ? 0.5 : 1),
                            borderRadius: BorderRadius.circular(2),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Text('on your PC', style: k(l, size: 11)),
            ],
          ),
        ),
    ];
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 120),
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, c) in cards.indexed) ...[if (i > 0) const SizedBox(width: 10), Expanded(child: c)],
          ],
        ),
      ),
    );
  }
}

/// Close the day (spec 0038 §3): what is left goes to tomorrow or is let go, and tomorrow starts with up to three.
class CloseDayCard extends StatefulWidget {
  const CloseDayCard(this.e, {super.key, this.tomorrowMinor, required this.acts});
  final J e;
  final num? tomorrowMinor;
  final HomeActions acts;
  @override
  State<CloseDayCard> createState() => _CloseDayCardState();
}

class _CloseDayCardState extends State<CloseDayCard> {
  final _on = <String, bool>{};
  final _gone = <String>{};
  bool _busy = false;
  bool _again = false;

  bool _picked(J p) => _on[p['key']] ?? p['on'] == true;

  Future<void> _move(String id, String to) async {
    setState(() => _gone.add(id));
    final ok = await widget.acts.post('/home/left/$id', {'to': to});
    if (!ok && mounted) setState(() => _gone.remove(id));
  }

  Future<void> _close(List<J> mine) async {
    setState(() => _busy = true);
    final ok = await widget.acts.post('/home/close', {
      'picks': [for (final p in mine) p['key']],
    });
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) {
        _again = false;
        _on.clear();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final e = widget.e;
    final closed = e['closed'] == true && !_again;
    final picks = jl(e['picks']);
    final mine = picks.where(_picked).toList();
    final left = jl(e['left']).where((t) => !_gone.contains(t['id'])).toList();
    final filed = _n(e['filed']).toInt();
    final streak = _n(e['streak']).toInt();
    Widget pick(J p) {
      final on = _picked(p);
      return Semantics(
        container: true,
        button: !closed,
        selected: on,
        label: p['title'] as String,
        excludeSemantics: true,
        child: GestureDetector(
          onTap: closed || (!on && mine.length >= 3) ? null : () => setState(() => _on[p['key'] as String] = !on),
          child: Container(
            constraints: const BoxConstraints(minHeight: 34),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: ShapeDecoration(
              color: on ? l.c.accentSoft : Colors.transparent,
              shape: StadiumBorder(side: BorderSide(color: on ? l.c.accentFill : l.c.lineStrong)),
            ),
            child: Text(
              p['title'] as String,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: ipoText(l, 13, w: mid, c: on ? l.c.accentInk : l.c.text2, h: 1.2),
            ),
          ),
        ),
      );
    }

    return DashCard(
      label: 'Close the day',
      strong: true,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: Text(closed ? 'Day closed' : 'Close the day', style: h(l))),
              if (streak > 1)
                Text(
                  '$streak-day streak',
                  style: k(l, c: l.place('ipo'), w: bold),
                ),
            ],
          ),
          const SizedBox(height: 12),
          if (closed) ...[
            Center(
              child: Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(color: l.c.successSoft, shape: BoxShape.circle),
                child: Icon(LucideIcons.check, size: 24, color: l.c.success),
              ),
            ),
            const SizedBox(height: 10),
            Text(
              mine.isEmpty ? 'Nothing planned for tomorrow' : 'Tomorrow starts with ${mine.length}',
              textAlign: TextAlign.center,
              style: ipoText(l, 14, w: mid, h: 1.3),
            ),
            const SizedBox(height: 10),
            Wrap(alignment: WrapAlignment.center, spacing: 6, runSpacing: 6, children: [for (final p in mine) pick(p)]),
            const SizedBox(height: 6),
            Center(child: Pill('Change', onTap: () => setState(() => _again = true))),
          ] else ...[
            for (final t in left)
              Container(
                margin: const EdgeInsets.only(bottom: 6),
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
                decoration: ShapeDecoration(color: l.c.raised, shape: ipoShape(14)),
                child: Row(
                  children: [
                    Container(
                      width: 8,
                      height: 8,
                      decoration: BoxDecoration(color: l.c.warning, shape: BoxShape.circle),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        t['title'] as String,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ipoText(l, 14, h: 1.3),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Pill(
                      'Tomorrow',
                      height: 30,
                      label: 'Tomorrow: ${t['title']}',
                      onTap: () => _move(t['id'] as String, 'tomorrow'),
                    ),
                    const SizedBox(width: 8),
                    Pill(
                      'Let go',
                      height: 30,
                      bg: Colors.transparent,
                      label: 'Let go: ${t['title']}',
                      onTap: () => _move(t['id'] as String, 'let_go'),
                    ),
                  ],
                ),
              ),
            if (filed > 0 || left.isEmpty)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: ShapeDecoration(color: l.c.successSoft, shape: ipoShape(14)),
                child: Row(
                  children: [
                    Icon(LucideIcons.check, size: 16, color: l.c.success),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        filed > 0 ? '$filed ${filed == 1 ? 'payment' : 'payments'} filed' : 'Nothing left open',
                        style: ipoText(l, 14, w: mid, c: l.c.success, h: 1.25),
                      ),
                    ),
                    if (widget.tomorrowMinor != null) Text('tomorrow ${inr(widget.tomorrowMinor!)}', style: k(l)),
                  ],
                ),
              ),
            if (picks.isNotEmpty) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(2, 14, 2, 8),
                child: Text('Tomorrow’s three', style: k(l)),
              ),
              Wrap(spacing: 6, runSpacing: 6, children: [for (final p in picks) pick(p)]),
            ],
            const SizedBox(height: 14),
            Pill('Close the day', look: 'p', height: 46, onTap: _busy ? null : () => _close(mine)),
          ],
        ],
      ),
    );
  }
}

class AllotmentCard extends StatelessWidget {
  const AllotmentCard(this.a, {super.key, required this.onTap});
  final J a;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final rows = jl(a['rows']).take(6).toList();
    final n = rows.length;
    final across = n == 1 || n == 2 || n == 4 ? math.min(n, 2) : 3;
    Widget one(J r) {
      final good = r['tone'] == 'good';
      final me = r['me'] == true;
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
        decoration: ShapeDecoration(color: l.c.raised, shape: ipoShape(14)),
        child: Column(
          children: [
            Face(r['name'] as String, me: me),
            const SizedBox(height: 8),
            Text(
              me ? 'You' : firstName(r['name'] as String),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: ipoText(l, 13, h: 1.25),
            ),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: ShapeDecoration(color: good ? l.c.successSoft : l.c.sunken, shape: const StadiumBorder()),
              child: Text(
                r['result'] as String,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: k(l, c: good ? l.c.success : l.c.text2, w: bold, size: 11),
              ),
            ),
          ],
        ),
      );
    }

    return DashCard(
      label: '${a['name']} allotment',
      padding: const EdgeInsets.all(14),
      onTap: onTap,
      child: Column(
        children: [
          Row(
            children: [
              Expanded(child: Text('${a['name']} allotment', style: h(l))),
              if (a['checkedAt'] != null) Text('checked ${a['checkedAt']}', style: k(l)),
            ],
          ),
          const SizedBox(height: 12),
          for (var i = 0; i < n; i += across) ...[
            if (i > 0) const SizedBox(height: 8),
            Row(
              children: [
                for (var x = i; x < math.min(n, i + across); x++) ...[
                  if (x > i) const SizedBox(width: 8),
                  Expanded(child: one(rows[x])),
                ],
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class TomorrowCard extends ConsumerWidget {
  const TomorrowCard(this.t, {super.key, required this.acts});
  final J t;
  final HomeActions acts;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final upi = ref.watch(upiAppProvider).value ?? false;
    final first = jm(t['first']), weather = jm(t['weather']), due = jm(t['due']);
    final high = weather?['high'] as num?;
    final tasks = _n(t['tasks']).toInt();
    Widget tile(String a, String big, String small, {bool warn = false, VoidCallback? onTap}) => Expanded(
      child: Semantics(
        container: true,
        button: onTap != null,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(10),
            decoration: ShapeDecoration(color: warn ? l.c.warningSoft : l.c.raised, shape: ipoShape(14)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(a, style: k(l, c: warn ? l.c.warning : null)),
                const SizedBox(height: 2),
                Text(
                  big,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: ipoText(l, 14, w: bold, c: warn ? l.c.warning : null, h: 1.3),
                ),
                Text(
                  small,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: warn
                      ? k(
                          l,
                          c: l.c.warning,
                          w: mid,
                        ).copyWith(decoration: TextDecoration.underline, decorationColor: l.c.warning)
                      : k(l),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    final tiles = [
      tile(
        'First',
        first == null ? 'Free' : hhmm(_n(first['atMin'])),
        first?['title'] as String? ?? 'no meetings',
        onTap: () => acts.go('/today'),
      ),
      if (weather != null)
        tile(
          'Weather',
          high == null ? weather['sky'] as String : '${high.round()}°',
          high == null ? '' : weather['sky'] as String,
        ),
      if (due != null)
        tile(
          'Card due',
          shortInr(_n(due['amountMinor'])),
          upi ? 'Pay now' : 'See it',
          warn: true,
          onTap: upi ? acts.openUpi : () => acts.go('/money'),
        )
      else
        tile('Tasks', '$tasks', tasks == 0 ? 'nothing yet' : 'planned', onTap: () => acts.go('/today')),
    ];
    return DashCard(
      label: 'Tomorrow',
      padding: const EdgeInsets.all(14),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(child: Text('Tomorrow', style: h(l))),
              Text('${t['day']} · ${t['note']}', style: k(l)),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              for (final (i, x) in tiles.indexed) ...[if (i > 0) const SizedBox(width: 8), x],
            ],
          ),
        ],
      ),
    );
  }
}
