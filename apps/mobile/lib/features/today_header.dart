import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/day_timeline.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import 'today_rows.dart';

/// The day Today shows; null is today, and follows the clock past midnight. Shared by the title in the top band and
/// the screen under it; forgotten when Today is left.
final pickedDayProvider = NotifierProvider.autoDispose<PickedDay, String?>(PickedDay.new);

class PickedDay extends Notifier<String?> {
  @override
  String? build() => null;
  void pick(String? day) => state = day == dayKey(ref.read(clockProvider)()) ? null : day;
}

const _wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _short(DateTime d, DateTime now) =>
    '${_wd[d.weekday - 1]} ${d.day} ${_mo[d.month - 1]}${d.year == now.year ? '' : ' ${d.year}'}';

/// "Today  Mon 21 Dec ⌄" in the top band, beside the bell (spec 0033 §2). The date opens a month.
class TodayTitle extends ConsumerWidget {
  const TodayTitle({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final today = dayKey(now);
    final day = ref.watch(pickedDayProvider) ?? today;
    final d = DateTime.parse(day);
    final name = day == today ? 'Today' : (day == addDays(today, 1) ? 'Tomorrow' : _wd[d.weekday - 1]);
    final date = _short(d, now);
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.15,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            header: true,
            label: '$name, page',
            excludeSemantics: true,
            child: Text(name, style: OrvText.title(l).copyWith(fontSize: 24, letterSpacing: -0.6, height: 1.2)),
          ),
          Flexible(
            child: Semantics(
              container: true,
              button: true,
              label: '$date, pick a day',
              excludeSemantics: true,
              child: InkWell(
                customBorder: smoothShape(OrvTokens.radiusSm),
                onTap: () async {
                  await HapticFeedback.selectionClick();
                  if (!context.mounted) return;
                  final v = await _pickDay(context, day, today);
                  if (v != null) ref.read(pickedDayProvider.notifier).pick(v);
                },
                child: SizedBox(
                  height: OrvTokens.sizeTouch,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            date,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.callout(l).copyWith(color: l.c.text2),
                          ),
                        ),
                        const SizedBox(width: 7),
                        Icon(LucideIcons.chevronDown, size: 14, color: l.c.text2),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

Future<String?> _pickDay(BuildContext context, String day, String today) {
  final look = context.orv;
  return showGeneralDialog<String>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Close the month',
    barrierColor: look.c.scrim.withValues(alpha: 0.12),
    transitionDuration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
    transitionBuilder: (_, a, _, child) => FadeTransition(
      opacity: a,
      child: SlideTransition(
        position: Tween(begin: const Offset(0, -0.02), end: Offset.zero).animate(a),
        child: child,
      ),
    ),
    pageBuilder: (context, _, _) => OrvTheme(
      look: look,
      child: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 56, 14, 14),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: _Month(day: day, today: today),
            ),
          ),
        ),
      ),
    ),
  );
}

class _Month extends ConsumerStatefulWidget {
  const _Month({required this.day, required this.today});
  final String day;
  final String today;
  @override
  ConsumerState<_Month> createState() => _MonthState();
}

class _MonthState extends ConsumerState<_Month> {
  late DateTime _first = () {
    final d = DateTime.parse(widget.day);
    return DateTime(d.year, d.month);
  }();

  void _go(int n) => setState(() => _first = DateTime(_first.year, _first.month + n));

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final loc = MaterialLocalizations.of(context);
    final planned = tasksPerDay(ref.watch(tasksProvider).value ?? const []);
    final days = DateTime(_first.year, _first.month + 1, 0).day;
    final lead = _first.weekday - 1;
    Widget cell(int n) {
      final d = DateTime(_first.year, _first.month, n);
      final k = dayKey(d);
      final on = k == widget.day;
      final count = planned[k] ?? 0;
      return Semantics(
        container: true,
        button: true,
        selected: on,
        label: '${loc.formatFullDate(d)}${count == 0 ? '' : ', $count planned'}',
        excludeSemantics: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => Navigator.of(context).pop(k),
          child: Container(
            height: 42,
            decoration: ShapeDecoration(color: on ? c.inverse : Colors.transparent, shape: smoothShape(12)),
            child: Stack(
              alignment: Alignment.center,
              children: [
                Text(
                  '$n',
                  style: OrvText.callout(l).copyWith(
                    fontWeight: on || k == widget.today ? FontWeight.w600 : FontWeight.w400,
                    color: on ? c.onInverse : (k == widget.today ? c.accentInk : c.text),
                  ),
                ),
                if (count > 0)
                  Positioned(
                    bottom: 5,
                    child: Container(
                      width: 4,
                      height: 4,
                      decoration: BoxDecoration(shape: BoxShape.circle, color: on ? c.onInverse : c.text3),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    return Material(
      type: MaterialType.transparency,
      child: GestureDetector(
        onHorizontalDragEnd: (e) {
          if ((e.primaryVelocity ?? 0).abs() > 200) _go(e.primaryVelocity! < 0 ? 1 : -1);
        },
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: ShapeDecoration(
            color: l.dark ? c.raised : c.surface,
            shape: smoothShape(22, side: BorderSide(color: c.line)),
            shadows: OrvDepth.big(l),
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        loc.formatMonthYear(_first),
                        style: OrvText.body(l).copyWith(fontSize: 16, fontWeight: FontWeight.w600),
                      ),
                    ),
                    OrvIconButton(
                      icon: LucideIcons.chevronLeft,
                      label: 'Previous month',
                      bare: true,
                      onTap: () => _go(-1),
                    ),
                    OrvIconButton(icon: LucideIcons.chevronRight, label: 'Next month', bare: true, onTap: () => _go(1)),
                  ],
                ),
                Row(
                  children: [
                    for (final d in _wd)
                      Expanded(
                        child: ExcludeSemantics(
                          child: Text(
                            d.substring(0, 2),
                            textAlign: TextAlign.center,
                            style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                for (var r = 0; r * 7 < lead + days; r++)
                  Row(
                    children: [
                      for (var k = 0; k < 7; k++)
                        Expanded(
                          child: switch (r * 7 + k - lead + 1) {
                            final n when n >= 1 && n <= days => cell(n),
                            _ => const SizedBox(height: 42),
                          },
                        ),
                    ],
                  ),
                if (widget.day != widget.today || dayKey(_first).substring(0, 7) != widget.today.substring(0, 7))
                  Align(
                    alignment: Alignment.centerRight,
                    child: SectionButton(
                      label: 'Back to today',
                      tone: c.accentInk,
                      onTap: () => Navigator.of(context).pop(widget.today),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
