import 'dart:math' as math;

import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import '../../vault/smart.dart' show vaultHealth;
import '../../vault/vault.dart';
import '../ipo/kit.dart' show ipoShape, ipoText;
import '../ipo/look.dart' show companyLetters;
import 'data.dart';
import 'kit.dart';
import 'words.dart';

J? jm(Object? x) => (x as Map?)?.cast<String, dynamic>();
List<J> jl(Object? x) => [for (final e in x as List? ?? const []) (e as Map).cast<String, dynamic>()];
num _n(Object? x) => x as num? ?? 0;

// ------------------------------------------------------------------ the four at the top

class _Stat extends StatelessWidget {
  const _Stat({required this.k1, this.aside, this.asideInk, required this.big, required this.children});
  final String k1;
  final String? aside;
  final Color? asideInk;
  final String big;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(k1, maxLines: 1, overflow: TextOverflow.ellipsis, style: k(l)),
            ),
            if (aside != null)
              Text(
                aside!,
                style: k(l, c: asideInk, w: bold),
              ),
          ],
        ),
        const SizedBox(height: 6),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(big, maxLines: 1, style: ipoText(l, 24, w: bold, ls: -0.48, h: 1.25)),
        ),
        const SizedBox(height: 10),
        ...children,
      ],
    );
  }
}

const _pad = EdgeInsets.all(14);

class SafeCard extends StatelessWidget {
  const SafeCard(this.s, {super.key, required this.month, required this.onTap});
  final J s;
  final num month;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final allow = s['allowMinor'] as num?;
    final spent = _n(s['spentMinor']);
    final over = allow != null && spent > allow;
    return DashCard(
      padding: _pad,
      onTap: onTap,
      child: _Stat(
        k1: allow == null ? 'Spent today' : 'Safe to spend',
        big: inr(allow == null ? spent : math.max(0, allow)),
        children: [
          Bar(allow == null || allow == 0 ? (over ? 1 : 0) : spent / allow, over ? l.c.warning : l.place('money')),
          const SizedBox(height: 6),
          Text(
            allow == null
                ? '${shortInr(month)} this month'
                : (over ? '${shortInr(spent - allow)} over' : '${inr(spent)} spent'),
            style: k(l, c: over ? l.c.warning : null),
          ),
        ],
      ),
    );
  }
}

class NextCard extends StatelessWidget {
  const NextCard(this.n, {super.key, required this.now, required this.acts});
  final J n;
  final int now;
  final HomeActions acts;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    var e = jm(n['event']);
    if (e != null && e['day'] == 0 && _n(e['endMin']) <= now) e = null;
    final on = e != null && e['day'] == 0 && _n(e['startMin']) <= now;
    final join = e?['joinUrl'] as String?;
    return DashCard(
      padding: _pad,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  e == null
                      ? 'Next'
                      : (on ? 'Now' : (e['day'] == 1 ? 'Tomorrow · ${hhmm(_n(e['startMin']))}' : 'Next')),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: k(l),
                ),
              ),
              if (e != null && e['day'] == 0)
                Text(
                  on ? '${leftWords(_n(e['endMin']) - now)} left' : leftWords(_n(e['startMin']) - now),
                  style: k(l, c: l.place('today'), w: bold),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            e == null ? 'Nothing planned' : e['title'] as String,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: ipoText(l, 15, w: bold, h: 1.3),
          ),
          const Spacer(),
          SizedBox(
            width: double.infinity,
            child: join != null
                ? Pill('Join', look: 'p', height: 32, onTap: () => acts.open({'url': join}))
                : Pill(
                    e == null ? '${spanWords(_n(n['freeMin']))} free' : 'Open',
                    height: 32,
                    onTap: () => acts.go('/today'),
                  ),
          ),
        ],
      ),
    );
  }
}

class TasksCard extends StatelessWidget {
  const TasksCard({
    super.key,
    required this.done,
    required this.total,
    required this.overdue,
    required this.onTap,
    this.onAdd,
  });
  final int done;
  final int total;
  final int overdue;
  final VoidCallback onTap;

  /// with a row to itself it offers the next step too
  final VoidCallback? onAdd;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return DashCard(
      padding: _pad,
      onTap: onTap,
      child: Row(
        children: [
          Ring(done: done, total: total),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Tasks', style: k(l)),
                const SizedBox(height: 4),
                Text(
                  overdue > 0
                      ? '$overdue overdue'
                      : (total == 0 ? 'none due' : (done >= total ? 'all done' : '${total - done} to go')),
                  style: k(l, c: overdue > 0 ? l.c.warning : (total > 0 && done >= total ? l.c.success : l.c.text2)),
                ),
              ],
            ),
          ),
          if (onAdd != null) Pill('Add a task', onTap: onAdd),
        ],
      ),
    );
  }
}

class ClosingCard extends StatelessWidget {
  const ClosingCard(this.i, {super.key, required this.now, required this.onTap});
  final J i;
  final int now;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final of = _n(i['of']).toInt(), applied = _n(i['applied']).toInt();
    final parts = math.min(8, math.max(1, of));
    final gmp = i['gmpPct'] as num?;
    final left = _n(i['closesMin']) - now;
    return DashCard(
      padding: _pad,
      onTap: onTap,
      label: '${i['name']} closes ${i['closes']}',
      child: _Stat(
        k1: i['name'] as String,
        aside: gmp == null ? null : pctWords(gmp),
        asideInk: gmp == null || gmp >= 0 ? l.c.success : l.c.danger,
        big: left > 0 ? leftWords(left) : 'Closed',
        children: [
          Row(
            children: [
              for (var x = 0; x < parts; x++) ...[
                if (x > 0) const SizedBox(width: 3),
                Expanded(
                  child: Container(
                    height: 5,
                    decoration: BoxDecoration(
                      color: x < (applied / math.max(1, of) * parts).round() ? l.place('ipo') : l.c.sunken,
                      borderRadius: BorderRadius.circular(9),
                    ),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 6),
          Text('$applied/$of applied', style: k(l)),
        ],
      ),
    );
  }
}

String dueWhen(num days) =>
    days < 0 ? 'late' : (days == 0 ? 'today' : (days == 1 ? 'tomorrow' : 'in ${days.toInt()} days'));

class DueCard extends StatelessWidget {
  const DueCard(this.d, {super.key, required this.onTap});
  final J d;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final days = _n(d['days']);
    return DashCard(
      padding: _pad,
      onTap: onTap,
      child: _Stat(
        k1: 'Card due',
        aside: dueWhen(days),
        asideInk: days <= 1 ? l.c.warning : l.c.text2,
        big: inr(_n(d['amountMinor'])),
        children: [
          Bar(math.max(0.04, 1 - math.min(14, math.max(0, days)) * 0.07), l.c.warning),
          const SizedBox(height: 6),
          Text(d['name'] as String, maxLines: 1, overflow: TextOverflow.ellipsis, style: k(l)),
        ],
      ),
    );
  }
}

class PcCard extends StatelessWidget {
  const PcCard(this.min, {super.key, required this.onTap});
  final num min;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return DashCard(
      padding: _pad,
      onTap: onTap,
      child: _Stat(
        k1: 'Focus',
        big: leftWords(min),
        children: [
          Bar(min / 360, l.c.accentFill),
          const SizedBox(height: 6),
          Text('on your PC', style: k(l)),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ your day

class DayCard extends StatelessWidget {
  const DayCard(this.line, {super.key, required this.now, required this.onTap});
  final J line;
  final int now;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    const len = 480.0;
    final lo = _n(line['fromMin']).toDouble(), hi = _n(line['toMin']).toDouble();
    // eight hours of it, the past a quarter
    final from = math.min(math.max(lo, now - 130.0), hi - len);
    final meets = jl(line['meets']), focus = jl(line['focus']), pins = jl(line['pins']);
    final free = _n(line['freeMin']);
    double at(num m) => (m - from) / len;
    var first = (from / 60).ceil();
    if (first.isEven) first++;
    return DashCard(
      label: 'Your day',
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
      onTap: onTap,
      child: Column(
        children: [
          Row(
            children: [
              Expanded(child: Text('Your day', style: h(l))),
              Text(
                meets.isEmpty && focus.isEmpty ? 'all yours' : (free > 0 ? '${spanWords(free)} free' : 'no gaps left'),
                style: k(l),
              ),
            ],
          ),
          const SizedBox(height: 8),
          SizedBox(
            height: 78,
            child: LayoutBuilder(
              builder: (context, box) {
                final w = box.maxWidth;
                Widget block(J s, bool f) {
                  final a = _n(s['startMin']), b = _n(s['endMin']);
                  final left = at(a) * w;
                  final wide = math.max(10.0, (b - a) / len * w - 2);
                  return Positioned(
                    left: left,
                    top: f ? 40 : 12,
                    width: wide,
                    height: 24,
                    child: CustomPaint(
                      foregroundPainter: f ? Dashed(l.c.accentFill.withValues(alpha: 0.6)) : null,
                      child: Container(
                        alignment: Alignment.centerLeft,
                        padding: const EdgeInsets.only(left: 6),
                        decoration: f
                            ? null
                            : ShapeDecoration(
                                color: Color.alphaBlend(l.place('today').withValues(alpha: 0.15), l.c.surface),
                                shape: ipoShape(7),
                              ),
                        child: Text(
                          s['title'] as String,
                          maxLines: 1,
                          softWrap: false,
                          overflow: TextOverflow.fade,
                          style: ipoText(l, 11, w: mid, c: f ? l.place('core') : l.place('today'), h: 1.1),
                        ),
                      ),
                    ),
                  );
                }

                bool seen(J s) => _n(s['endMin']) > from && _n(s['startMin']) < from + len;
                final gone = at(now).clamp(0.0, 1.0) * w;
                return ClipRect(
                  child: Stack(
                    children: [
                      Positioned(
                        left: 0,
                        top: 0,
                        bottom: 18,
                        width: gone,
                        child: CustomPaint(painter: Hatch(l.c.sunken)),
                      ),
                      for (var x = first; x * 60 <= from + len; x += 2) ...[
                        Positioned(
                          left: at(x * 60) * w,
                          top: 0,
                          bottom: 18,
                          child: CustomPaint(painter: _Tick(l.c.line), size: const Size(1, 60)),
                        ),
                        Positioned(
                          left: at(x * 60) * w - 20,
                          width: 40,
                          bottom: 0,
                          child: Text(
                            (x % 24).toString().padLeft(2, '0'),
                            textAlign: TextAlign.center,
                            style: k(l, size: 11),
                          ),
                        ),
                      ],
                      for (final s in meets.where(seen)) block(s, false),
                      for (final s in focus.where(seen)) block(s, true),
                      for (final p in pins)
                        if (_n(p['atMin']) >= from && _n(p['atMin']) <= from + len)
                          Positioned(
                            left: math.min(at(_n(p['atMin'])) * w, w) - 18,
                            top: 0,
                            width: 18,
                            bottom: 18,
                            child: Semantics(label: p['title'] as String, child: _Pin(p['kind'] == 'ipo')),
                          ),
                      Positioned(
                        left: gone - 1,
                        top: 0,
                        bottom: 14,
                        width: 2,
                        child: ColoredBox(color: l.c.accentFill),
                      ),
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _Pin extends StatelessWidget {
  const _Pin(this.ipo);
  final bool ipo;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.place(ipo ? 'ipo' : 'money');
    return Stack(
      alignment: Alignment.topRight,
      children: [
        Positioned(right: 0, top: 0, bottom: 0, width: 2, child: ColoredBox(color: c)),
        Container(
          width: 18,
          height: 18,
          decoration: ShapeDecoration(color: c, shape: ipoShape(6)),
          child: Icon(ipo ? LucideIcons.trendingUp : LucideIcons.wallet, size: 11, color: l.c.surface),
        ),
      ],
    );
  }
}

class _Tick extends CustomPainter {
  _Tick(this.colour);
  final Color colour;
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = colour
      ..strokeWidth = 1;
    for (var y = 0.0; y < size.height; y += 6) {
      canvas.drawLine(Offset(0.5, y), Offset(0.5, math.min(size.height, y + 3)), p);
    }
  }

  @override
  bool shouldRepaint(_Tick o) => o.colour != colour;
}

// ------------------------------------------------------------------ needs you

const _groups = [
  ('all', 'All'),
  ('money', 'Money'),
  ('mail', 'Mail'),
  ('ipo', 'IPO'),
  ('docs', 'Docs'),
  ('work', 'Work'),
];
const _shown = 6;

class NeedsCard extends ConsumerStatefulWidget {
  const NeedsCard(this.dash, {super.key, required this.acts});
  final J dash;
  final HomeActions acts;
  @override
  ConsumerState<NeedsCard> createState() => _NeedsCardState();
}

class _NeedsCardState extends ConsumerState<NeedsCard> {
  String _group = 'all';
  bool _all = false;

  (IconData, Color) _look(OrvLook l, Object? icon) => switch (icon) {
    'mail' => (LucideIcons.mail, l.place('mail')),
    'money' => (LucideIcons.wallet, l.place('money')),
    'bill' => (LucideIcons.receiptText, l.c.warning),
    'drop' => (LucideIcons.inbox, l.place('core')),
    'people' => (LucideIcons.userRound, l.place('ipo')),
    'shield' => (LucideIcons.shield, l.place('library')),
    'ipo' => (LucideIcons.trendingUp, l.place('ipo')),
    'code' => (LucideIcons.gitPullRequest, l.place('devices')),
    _ => (LucideIcons.sparkles, l.place('core')),
  };

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final gone = ref.watch(homeGoneProvider);
    final live = jl(widget.dash['needs']).where((n) => !gone.contains(n['id'])).toList();
    var first = jm(widget.dash['first']);
    if (first != null && gone.contains(first['id'])) first = null;
    int count(String g) => g == 'all' ? live.length : live.where((n) => n['group'] == g).length;
    final g = _group != 'all' && count(_group) == 0 && first?['group'] != _group ? 'all' : _group;
    final rows = live.where((n) => g == 'all' || n['group'] == g).toList();
    final top = first != null && (g == 'all' || g == first['group']) ? first : null;
    final total = live.isEmpty && first != null ? 1 : live.length;
    final shown = _all ? rows : rows.take(_shown).toList();
    return DashCard(
      label: 'Needs you',
      padding: const EdgeInsets.fromLTRB(8, 12, 8, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 0, 8, 10),
            child: Row(
              children: [
                Text('Needs you', style: h(l)),
                if (total > 0) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: ShapeDecoration(color: l.c.inverse, shape: const StadiumBorder()),
                    child: Text(
                      '$total',
                      style: k(l, c: l.c.onInverse, w: bold),
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (live.length > 1)
            SizedBox(
              height: top == null ? 34 : 40,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: EdgeInsets.fromLTRB(8, 0, 8, top == null ? 4 : 10),
                children: [
                  for (final (id, name) in _groups)
                    if (id == 'all' || count(id) > 0) ...[
                      _Chip('$name ${count(id)}', on: g == id, onTap: () => setState(() => _group = id)),
                      const SizedBox(width: 6),
                    ],
                ],
              ),
            ),
          if (top != null) _first(l, top),
          if (shown.isNotEmpty)
            for (final (i, n) in shown.indexed) _row(l, n, i > 0)
          else if (top == null)
            Padding(
              padding: const EdgeInsets.fromLTRB(22, 14, 22, 22),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(LucideIcons.check, size: 18, color: l.c.success),
                  const SizedBox(width: 8),
                  Text('All clear', style: ipoText(l, 14, c: l.c.text2, h: 1.2)),
                ],
              ),
            ),
          if (rows.length > _shown)
            Center(
              child: TextButton(
                onPressed: () => setState(() => _all = !_all),
                child: Text(
                  _all ? 'Show fewer' : 'Open all ${rows.length}',
                  style: k(l, c: l.c.accentInk, w: mid),
                ),
              ),
            )
          else if (shown.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(0, 6, 0, 2),
              child: Text('Swipe right to do · left to snooze', textAlign: TextAlign.center, style: k(l)),
            ),
        ],
      ),
    );
  }

  Widget _first(OrvLook l, J n) {
    final a = widget.acts;
    final mandate = jm(n['act'])?['kind'] == 'approved';
    return Container(
      margin: const EdgeInsets.fromLTRB(4, 0, 4, 6),
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
      decoration: ShapeDecoration(color: l.c.accentSoft, shape: ipoShape(14)),
      child: Column(
        children: [
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => a.open(n),
            child: Row(
              children: [
                Container(
                  width: 30,
                  height: 30,
                  decoration: ShapeDecoration(color: l.c.accentFill, shape: ipoShape(10)),
                  child: Icon(LucideIcons.sparkles, size: 15, color: l.c.onAccent),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        n['title'] as String,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ipoText(l, 14, w: bold, c: l.c.accentInk, h: 1.25),
                      ),
                      const SizedBox(height: 1),
                      Text(
                        // the button beside it says which app
                        (n['meta'] as String).replaceFirst(' · in your UPI app', ''),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: k(l),
                      ),
                    ],
                  ),
                ),
                if (!mandate)
                  IconButton(
                    tooltip: 'Snooze till tomorrow',
                    visualDensity: VisualDensity.compact,
                    onPressed: () => a.snooze(n),
                    icon: Icon(LucideIcons.clock, size: 16, color: l.c.text3),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              if (n['upi'] == true && (ref.watch(upiAppProvider).value ?? false)) ...[
                Expanded(child: Pill('Open UPI app', onTap: a.openUpi)),
                const SizedBox(width: 8),
              ],
              Expanded(
                child: Pill(jm(n['act'])?['label'] as String? ?? 'Open', look: 'i', onTap: () => a.act(n)),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _row(OrvLook l, J n, bool line) {
    final a = widget.acts;
    final (icon, tint) = _look(l, n['icon']);
    final act = jm(n['act']);
    final cat = act?['kind'] == 'file_payment' ? jl(act!['suggestions']).firstOrNull : null;
    final label = cat != null
        ? cat['name'] as String
        : (act?['kind'] == 'file_payment'
              ? 'File'
              : (act?['kind'] == 'mark_paid' ? 'Paid' : (act?['label'] as String? ?? 'Open')));
    Future<void> go() => a.act(n, categoryId: cat?['categoryId'] as String?);
    final leaves = HomeActions.leaves(n) && (act?['kind'] != 'file_payment' || cat != null);
    Widget back(bool right) => Container(
      alignment: right ? Alignment.centerLeft : Alignment.centerRight,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      color: right ? l.c.successSoft : l.c.warningSoft,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(right ? LucideIcons.check : LucideIcons.clock, size: 17, color: right ? l.c.success : l.c.warning),
          const SizedBox(width: 6),
          Text(
            right ? label : 'Tomorrow',
            style: ipoText(l, 13, w: bold, c: right ? l.c.success : l.c.warning, h: 1.2),
          ),
        ],
      ),
    );
    final row = Container(
      constraints: const BoxConstraints(minHeight: 66),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: l.c.surface,
        border: line ? Border(top: BorderSide(color: l.c.line)) : null,
      ),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              container: true,
              button: true,
              label: '${n['title']}, ${phoneMeta(n)}',
              excludeSemantics: true,
              customSemanticsActions: {const CustomSemanticsAction(label: 'Snooze till tomorrow'): () => a.snooze(n)},
              onTap: () => a.open(n),
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => a.open(n),
                child: Row(
                  children: [
                    DashTile(icon, tint),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            n['title'] as String,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: ipoText(l, 14, w: mid, h: 1.25),
                          ),
                          const SizedBox(height: 1),
                          Text(
                            cat != null ? '$label?' : phoneMeta(n),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: k(l, c: toneInk(l, n['tone'])),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                  ],
                ),
              ),
            ),
          ),
          Pill(label, look: label == 'Reply' ? 'p' : '', label: '$label: ${n['title']}', onTap: go),
        ],
      ),
    );
    return Dismissible(
      key: ValueKey('need-${n['id']}'),
      background: back(true),
      secondaryBackground: back(false),
      // opening or writing to someone leaves the row where it is
      confirmDismiss: (d) async {
        if (d == DismissDirection.endToStart || leaves) return true;
        await go();
        return false;
      },
      onDismissed: (d) => d == DismissDirection.endToStart ? a.snooze(n) : go(),
      child: row,
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.text, {required this.on, required this.onTap});
  final String text;
  final bool on;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      selected: on,
      label: text,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 11),
          alignment: Alignment.center,
          decoration: ShapeDecoration(
            color: on ? l.c.inverse : l.c.surface,
            shape: StadiumBorder(side: BorderSide(color: on ? l.c.inverse : l.c.line)),
          ),
          child: Text(
            text,
            style: k(l, c: on ? l.c.onInverse : l.c.text2, w: mid),
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ today, money, IPO

class TodayRows extends StatelessWidget {
  const TodayRows(this.rows, {super.key, required this.onTick, required this.onOpen});
  final List<J> rows;
  final void Function(J task, bool done) onTick;
  final VoidCallback onOpen;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return DashCard(
      label: 'Today',
      padding: const EdgeInsets.fromLTRB(14, 8, 14, 10),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(child: Text('Today', style: h(l))),
              Pill('Plan', height: 30, label: 'Plan today', onTap: onOpen),
            ],
          ),
          if (rows.isEmpty)
            SizedBox(
              height: 46,
              child: Row(
                children: [
                  Icon(LucideIcons.check, size: 18, color: l.c.success),
                  const SizedBox(width: 8),
                  Text('Nothing due today', style: ipoText(l, 14, c: l.c.text2, h: 1.2)),
                ],
              ),
            )
          else
            DashRows(min: 46, [
              for (final r in rows.take(6))
                Row(
                  children: [
                    DashCheck(
                      done: r['done'] == true,
                      label: 'Complete ${r['title']}',
                      onTap: () => onTick(r, r['done'] != true),
                    ),
                    Expanded(
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: onOpen,
                        child: Text(
                          r['title'] as String,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: ipoText(l, 14, c: r['done'] == true ? l.c.text3 : l.c.text, h: 1.3).copyWith(
                            decoration: r['done'] == true ? TextDecoration.lineThrough : null,
                            decorationColor: l.c.text3,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      r['late'] as String? ??
                          (r['atMin'] != null
                              ? hhmm(_n(r['atMin']))
                              : (r['durationMin'] != null ? '${r['durationMin']} m' : '')),
                      style: k(l, c: r['late'] != null ? l.c.warning : null),
                    ),
                  ],
                ),
            ]),
        ],
      ),
    );
  }
}

class MoneyBox extends StatelessWidget {
  const MoneyBox(this.m, {super.key, this.spentToday, this.due, this.people, required this.onTap});
  final J m;
  final num? spentToday;
  final J? due;
  final J? people;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cats = jl(m['cats']);
    final all = cats.fold<num>(0, (s, x) => s + _n(x['minor']));
    final inks = [l.place('today'), l.place('ipo'), l.place('vault'), l.place('mail'), l.c.lineStrong];
    final hand = m['inHandMinor'] as num?;
    final under = m['underMinor'] as num?;
    final net = _n(people?['netMinor']);
    final foot = <(String, String, Color)>[
      ('Today', inr(spentToday ?? 0), l.c.text),
      if (due != null) ('Card due', shortInr(_n(due!['amountMinor'])), l.c.warning),
      if (people != null)
        ('People', shortInr(net, plus: true), net > 0 ? l.c.success : (net < 0 ? l.c.danger : l.c.text))
      else if (hand != null)
        ('This month', shortInr(_n(m['spentMinor'])), l.c.text),
    ];
    return DashCard(
      label: 'Money',
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text('Money', style: h(l))),
              if (under != null)
                Text(
                  under.abs() < 10000 ? 'as usual' : '${shortInr(under.abs())} ${under >= 0 ? 'under' : 'over'}',
                  style: k(l, c: under.abs() < 10000 ? null : (under >= 0 ? l.c.success : l.c.warning), w: bold),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(inr(hand ?? _n(m['spentMinor'])), style: ipoText(l, 22, w: bold, ls: -0.44, h: 1.25)),
                  Text(hand == null ? 'spent so far' : 'in hand', style: k(l)),
                ],
              ),
              const SizedBox(width: 12),
              if ((m['curve'] as List).any((x) => _n(x) > 0) || (m['usual'] as List).any((x) => _n(x) > 0))
                Expanded(
                  child: SizedBox(
                    height: 44,
                    child: CustomPaint(
                      painter: MonthPaint(
                        curve: (m['curve'] as List).cast<num>(),
                        usual: (m['usual'] as List).cast<num>(),
                        days: _n(m['days']).toInt(),
                        colour: l.place('money'),
                        dash: l.c.lineStrong,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          if (all > 0) ...[
            const SizedBox(height: 10),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: SizedBox(
                height: 7,
                child: Row(
                  children: [
                    for (final (i, x) in cats.indexed) ...[
                      if (i > 0) const SizedBox(width: 2),
                      Expanded(
                        flex: math.max(1, (_n(x['minor']) / all * 1000).round()),
                        child: ColoredBox(color: inks[math.min(i, 4)], child: const SizedBox.expand()),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
          // today's nothing says nothing new under a month of nothing
          if (foot.length > 1) const SizedBox(height: 12),
          if (foot.length > 1)
            Row(
              children: [
                for (final (i, (name, value, ink)) in foot.indexed) ...[
                  if (i > 0) const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(name, style: k(l)),
                        const SizedBox(height: 1),
                        Text(
                          value,
                          style: ipoText(l, 14, w: bold, c: ink, h: 1.25),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
        ],
      ),
    );
  }
}

class DeskCard extends StatelessWidget {
  const DeskCard(this.d, {super.key, required this.onOpen});
  final J d;
  final void Function(String href) onOpen;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final blocked = _n(d['blockedMinor']);
    return DashCard(
      label: 'IPO desk',
      child: Column(
        children: [
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => onOpen('/ipo'),
            child: Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                children: [
                  Expanded(child: Text('IPO desk', style: h(l))),
                  if (blocked > 0) Text('${shortInr(blocked)} blocked', style: k(l)),
                ],
              ),
            ),
          ),
          DashRows(min: 52, [
            for (final r in jl(d['rows']))
              Semantics(
                button: true,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => onOpen('/ipo/${r['id']}'),
                  child: Row(
                    children: [
                      Container(
                        width: 34,
                        height: 34,
                        alignment: Alignment.center,
                        decoration: ShapeDecoration(
                          color: l.c.raised,
                          shape: ipoShape(10, side: BorderSide(color: l.c.line)),
                        ),
                        child: Text(
                          companyLetters(r['name'] as String),
                          style: ipoText(l, 11, w: bold, c: l.c.text2, h: 1),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              r['name'] as String,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: ipoText(l, 14, w: mid, h: 1.25),
                            ),
                            Text(
                              r['short'] as String,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: k(l, c: toneInk(l, r['tone'])),
                            ),
                          ],
                        ),
                      ),
                      if (r['gmpPct'] != null)
                        Text(
                          pctWords(_n(r['gmpPct'])),
                          style: ipoText(
                            l,
                            13,
                            w: bold,
                            c: _n(r['gmpPct']) >= 10 ? l.c.success : (_n(r['gmpPct']) > 0 ? l.c.warning : l.c.danger),
                            h: 1.2,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
          ]),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ at a glance

class GlanceGrid extends ConsumerWidget {
  const GlanceGrid(this.g, {super.key, required this.vault, required this.onOpen});
  final J g;
  final bool vault;
  final void Function(String href) onOpen;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final chats = jm(g['chats']), market = jm(g['market']), doc = jm(g['doc']), pc = jm(g['pc']);
    final days = _n(doc?['days']).toInt();
    final change = _n(market?['changePct']);
    final tiles = <(IconData, String, String, String, String)>[
      if (chats != null)
        (
          LucideIcons.messageCircle,
          'chat',
          _n(chats['unread']) > 0 ? '${chats['unread']} ${chats['unread'] == 1 ? 'chat' : 'chats'}' : 'Chat',
          _n(chats['unread']) > 0 ? (chats['names'] as List).join(' · ') : 'all read',
          '/chat',
        ),
      if (market != null)
        (
          LucideIcons.trendingUp,
          'ipo',
          '${market['name']} ${change >= 0 ? '▲' : '▼'}${change.abs().toStringAsFixed(2)}%',
          indian(_n(market['last'])),
          '/ipo',
        ),
      if (doc != null)
        (
          LucideIcons.bookOpen,
          'library',
          doc['title'] as String,
          days == 0 ? 'expires today' : '$days ${days == 1 ? 'day' : 'days'} left',
          '/library',
        ),
      if (pc != null)
        (
          LucideIcons.squareTerminal,
          'devices',
          pc['awake'] == true ? 'PC awake' : 'PC asleep',
          '${spanWords(_n(pc['focusMin']))} focus',
          '/day',
        ),
    ];
    // the Vault fills an odd place; its score is worked out here and goes nowhere (spec 0038 §4)
    if (vault && tiles.length.isOdd) {
      final v = ref.watch(vaultProvider);
      final open = v.status == VaultStatus.unlocked;
      final s = open ? vaultHealth(v.items) : null;
      tiles.add((
        LucideIcons.lockKeyhole,
        'vault',
        s == null ? 'Vault' : 'Vault ${s.score}',
        s == null
            ? (open ? '${v.items.length} ${v.items.length == 1 ? 'item' : 'items'}' : 'locked')
            : (s.reused > 0 ? '${s.reused} reused' : (s.weak > 0 ? '${s.weak} weak' : 'all strong')),
        '/vault',
      ));
    }
    if (tiles.isEmpty) return const SizedBox.shrink();
    Widget tile((IconData, String, String, String, String) t) => DashCard(
      radius: 16,
      padding: const EdgeInsets.all(12),
      onTap: () => onOpen(t.$5),
      child: Row(
        children: [
          DashTile(t.$1, l.place(t.$2), size: 30),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  t.$3,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: ipoText(l, 13, w: bold, h: 1.25),
                ),
                const SizedBox(height: 1),
                Text(t.$4, maxLines: 1, overflow: TextOverflow.ellipsis, style: k(l)),
              ],
            ),
          ),
        ],
      ),
    );
    return Twos([for (final t in tiles) tile(t)]);
  }
}

/// Two side by side, equally high; an odd last one takes the whole row.
class Twos extends StatelessWidget {
  const Twos(this.children, {super.key, this.gap = 10, this.min = 0});
  final List<Widget> children;
  final double gap;
  final double min;
  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (var i = 0; i < children.length; i += 2) ...[
        if (i > 0) SizedBox(height: gap),
        ConstrainedBox(
          constraints: BoxConstraints(minHeight: i + 1 < children.length ? min : 0),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: children[i]),
                if (i + 1 < children.length) ...[SizedBox(width: gap), Expanded(child: children[i + 1])],
              ],
            ),
          ),
        ),
      ],
    ],
  );
}
