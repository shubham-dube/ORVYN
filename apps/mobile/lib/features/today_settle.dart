import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/day_timeline.dart';
import '../app/repeat.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import 'today_calendar.dart' show labelColour;
import 'today_move.dart';
import 'today_rows.dart';

/// Overdue tasks one at a time, full screen (spec 0033 §4): did it, today, tomorrow, or skip.
Future<void> openSettle(BuildContext context) {
  final look = context.orv;
  return Navigator.of(context, rootNavigator: true).push(
    PageRouteBuilder<void>(
      transitionDuration: context.reduceMotion ? Duration.zero : OrvTokens.durationSlow,
      reverseTransitionDuration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
      pageBuilder: (_, _, _) => SettleScreen(look: look),
      transitionsBuilder: (_, a, _, child) => FadeTransition(opacity: a, child: child),
    ),
  );
}

class SettleScreen extends ConsumerStatefulWidget {
  const SettleScreen({super.key, required this.look});

  /// the app's own look: the card on the ink wears it
  final OrvLook look;
  @override
  ConsumerState<SettleScreen> createState() => _SettleScreenState();
}

class _SettleScreenState extends ConsumerState<SettleScreen> {
  VoidCallback? _undo;
  bool _busy = false;

  Future<void> _act(TaskItem t, Future<VoidCallback> Function(TaskActs a) run) async {
    if (_busy) return;
    _busy = true;
    unawaited(HapticFeedback.mediumImpact());
    final undo = await run(TaskActs(context, ref, quiet: true));
    _busy = false;
    if (mounted) setState(() => _undo = undo);
  }

  @override
  Widget build(BuildContext context) {
    final ink = OrvLook(dark: true, module: widget.look.module);
    final c = ink.c;
    final now = ref.watch(clockProvider)();
    final today = dayKey(now);
    final overdue = groupTasks(ref.watch(tasksProvider).value ?? const [], now).overdue;
    final card = overdue.firstOrNull;

    Widget big(String label, IconData i, Color fill, Color fg, Future<VoidCallback> Function(TaskActs a) run) =>
        Expanded(
          child: Semantics(
            container: true,
            button: true,
            label: label,
            excludeSemantics: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => _act(card!, run),
              child: Column(
                children: [
                  Container(
                    width: 64,
                    height: 64,
                    decoration: ShapeDecoration(color: fill, shape: smoothShape(24)),
                    child: Icon(i, size: 26, color: fg),
                  ),
                  const SizedBox(height: 9),
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.small(ink).copyWith(color: c.text, fontWeight: FontWeight.w500),
                  ),
                ],
              ),
            ),
          ),
        );

    return OrvTheme(
      look: ink,
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.light,
        child: Material(
          color: c.surface,
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
              child: Column(
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          card == null ? '' : '${overdue.length} ${overdue.length == 1 ? 'task' : 'tasks'} to settle',
                          style: OrvText.body(ink).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                        ),
                      ),
                      if (_undo != null)
                        SectionButton(
                          label: 'Undo',
                          tone: c.skipped,
                          onTap: () {
                            _undo!();
                            setState(() => _undo = null);
                          },
                        ),
                      OrvIconButton(
                        icon: LucideIcons.x,
                        label: 'Close',
                        bare: true,
                        onTap: () => Navigator.of(context).pop(),
                      ),
                    ],
                  ),
                  if (card == null)
                    const Expanded(child: _AllSettled())
                  else ...[
                    const SizedBox(height: 26),
                    Expanded(
                      child: Stack(
                        clipBehavior: Clip.none,
                        children: [
                          if (overdue.length > 2) _behind(36, -24, c.lineStrong),
                          if (overdue.length > 1) _behind(18, -12, c.text3),
                          Positioned.fill(
                            child: AnimatedSwitcher(
                              duration: context.reduceMotion ? Duration.zero : OrvTokens.durationSlow,
                              switchInCurve: springSmooth,
                              transitionBuilder: (w, a) => FadeTransition(
                                opacity: a.drive(Tween(begin: 0.0, end: 1.0)).drive(CurveTween(curve: _clamped)),
                                child: ScaleTransition(scale: Tween(begin: 0.96, end: 1.0).animate(a), child: w),
                              ),
                              child: OrvTheme(
                                key: ValueKey(card.id),
                                look: widget.look,
                                child: _Card(
                                  task: card,
                                  now: now,
                                  tonight: tonightFor(ref, card),
                                  onTonight: (at) => _act(card, (a) => a.moveAt(card, at)),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 32),
                    Row(
                      children: [
                        big('I did it', LucideIcons.check, c.onTime, c.onInverse, (a) => a.finish(card)),
                        big('Do today', LucideIcons.sun, c.inverse, c.onInverse, (a) => a.moveTo(card, today)),
                        big(
                          'Tomorrow',
                          LucideIcons.arrowRight,
                          c.lineStrong,
                          c.text,
                          (a) => a.moveTo(card, addDays(today, 1)),
                        ),
                        big('Skip', LucideIcons.skipForward, c.skipped, c.onInverse, (a) => a.skip(card, null)),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _behind(double inset, double top, Color fill) => Positioned(
    left: inset,
    right: inset,
    top: top,
    height: 80,
    child: DecoratedBox(
      decoration: ShapeDecoration(color: fill, shape: smoothShape(OrvTokens.radiusXl)),
    ),
  );
}

/// springs overshoot 1; opacity must not
const _clamped = Interval(0, 1, curve: Curves.easeOut);

class _Card extends ConsumerWidget {
  const _Card({required this.task, required this.now, required this.tonight, required this.onTonight});
  final TaskItem task;
  final DateTime now;
  final DateTime? tonight;
  final ValueChanged<DateTime> onTonight;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final project = (ref.watch(projectsProvider).value ?? const <ProjectItem>[])
        .where((p) => p.id == task.projectId)
        .firstOrNull;
    final day = task.day ?? task.deadline;
    final spec = task.rrule == null ? null : parseRepeat(task.rrule!);
    final notes = [
      if (spec != null) describeSpec(spec),
      if (task.moves > 0) 'Moved ${timesWords(task.moves)} already',
    ].join(', ');
    final n = task.title.length;
    final size = n <= 32 ? 40.0 : (n <= 70 ? 31.0 : 24.0);
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 26, 24, 24),
      decoration: ShapeDecoration(
        color: l.dark ? c.raised : c.surface,
        shape: smoothShape(28, side: l.dark ? BorderSide(color: c.lineStrong) : BorderSide.none),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (project != null)
                    Row(
                      children: [
                        Container(
                          width: 9,
                          height: 9,
                          margin: const EdgeInsets.only(right: 8),
                          decoration: BoxDecoration(shape: BoxShape.circle, color: labelColour(l, project.colour)),
                        ),
                        Flexible(
                          child: Text(project.name, style: OrvText.callout(l).copyWith(color: c.text2)),
                        ),
                      ],
                    ),
                  const SizedBox(height: 12),
                  Semantics(
                    header: true,
                    child: Text(
                      task.title,
                      style: OrvText.title(l).copyWith(fontSize: size, height: 1.12, letterSpacing: size * -0.035),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (day != null)
                    Text(
                      'Was due ${dayWords(day, now).replaceFirst('Yesterday', 'yesterday')}'
                      '${task.moment == null ? '' : ', ${clockWords(context, task.moment!)}'}',
                      style: OrvText.body(l).copyWith(fontSize: 16, fontWeight: FontWeight.w500, color: c.warning),
                    ),
                  if (notes.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Text(notes, style: OrvText.body(l).copyWith(color: c.text2)),
                    ),
                ],
              ),
            ),
          ),
          if (tonight != null)
            Container(
              margin: const EdgeInsets.only(top: 12),
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              decoration: ShapeDecoration(color: c.skippedSoft, shape: smoothShape(OrvTokens.radiusLg)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('You’re free tonight from ${hourWords(context, tonight!)}. Do it then?', style: OrvText.body(l)),
                  const SizedBox(height: 12),
                  Semantics(
                    container: true,
                    button: true,
                    label: 'Tonight at ${hourWords(context, tonight!)}',
                    excludeSemantics: true,
                    child: Material(
                      color: c.skippedInk,
                      shape: smoothShape(OrvTokens.radiusMd),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () => onTonight(tonight!),
                        child: SizedBox(
                          height: 46,
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Icon(LucideIcons.sunset, size: 17, color: c.surface),
                              const SizedBox(width: 8),
                              Text(
                                'Tonight at ${hourWords(context, tonight!)}',
                                style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, color: c.surface),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _AllSettled extends StatelessWidget {
  const _AllSettled();
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Container(
          width: 88,
          height: 88,
          decoration: ShapeDecoration(color: l.c.onTime, shape: smoothShape(34)),
          child: Icon(LucideIcons.check, size: 42, color: l.c.onInverse),
        ),
        const SizedBox(height: 24),
        Text(
          'Nothing hanging over you',
          textAlign: TextAlign.center,
          style: OrvText.title(l).copyWith(fontSize: 28, letterSpacing: -0.84),
        ),
        const SizedBox(height: 24),
        OrvButton(label: 'Back to today', variant: ButtonVariant.primary, onPressed: () => Navigator.of(context).pop()),
      ],
    );
  }
}
