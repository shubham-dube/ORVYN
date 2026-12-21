import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/day_timeline.dart';
import '../app/state.dart';
import '../app/task_moves.dart';
import '../app/today.dart';
import '../design/theme.dart';
import 'schedule.dart';
import 'sheets.dart';
import 'today_kit.dart';
import 'today_rows.dart';

/// Move it, or skip it (spec 0033 §4): six places and five reasons, each one tap, each with an Undo.
Future<void> openMoveSheet(BuildContext context, TaskItem t) {
  HapticFeedback.selectionClick();
  return showGlassSheet<void>(context, (_) => MoveSheet(task: t), color: context.orv.c.surface);
}

/// The first free stretch this evening, around today's meetings and timed tasks.
DateTime? tonightFor(WidgetRef ref, TaskItem? task) {
  final now = ref.read(clockProvider)();
  final today = dayKey(now);
  return tonightSlot(now, [
    for (final m in ref.watch(dayMeetingsProvider(today)).timed) (start: m.start, end: m.end),
    for (final t in ref.watch(tasksProvider).value ?? const <TaskItem>[])
      if (!t.done && t.moment != null && t.id != task?.id && t.day == today)
        (start: t.moment!, end: t.moment!.add(Duration(minutes: t.durationMin ?? 30))),
  ], minutes: task?.durationMin ?? 30);
}

const _icons = {
  'tonight': LucideIcons.sunset,
  'tomorrow': LucideIcons.arrowRight,
  'weekend': LucideIcons.coffee,
  'week': LucideIcons.calendarDays,
  'pick': LucideIcons.calendarSearch,
  'someday': LucideIcons.archive,
};

class MoveSheet extends ConsumerWidget {
  const MoveSheet({super.key, required this.task});
  final TaskItem task;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final now = ref.watch(clockProvider)();
    final tonight = tonightFor(ref, task);
    final planned = tasksPerDay(ref.watch(tasksProvider).value ?? const []);
    final tiles = places(now, repeats: task.repeats);
    final project = (ref.watch(projectsProvider).value ?? const <ProjectItem>[])
        .where((p) => p.id == task.projectId)
        .firstOrNull;
    final late = task.day != null && task.day!.compareTo(dayKey(now)) < 0;
    final meta = [
      if (task.day != null) dayWords(task.day!, now),
      if (task.moment != null) clockWords(context, task.moment!),
      if (task.durationMin != null) hm(task.durationMin!),
      if (project != null) project.name,
    ].join(', ');

    String say(Place p) => switch (p.key) {
      'tonight' => tonight == null ? 'Evening is full' : '${hourWords(context, tonight)} is free',
      'pick' => 'Calendar',
      'someday' => 'To Inbox',
      'week' => dayWordsShort(p.day!),
      _ => (planned[p.day] ?? 0) == 0 ? 'Nothing yet' : '${planned[p.day]} planned',
    };

    Future<void> go(Place p) async {
      final acts = TaskActs(context, ref);
      final nav = Navigator.of(context);
      var day = p.day;
      if (p.key == 'pick') {
        final d = await showDatePicker(
          context: context,
          initialDate: now,
          firstDate: DateTime(now.year, now.month, now.day),
          lastDate: DateTime(now.year + 5),
        );
        if (d == null) return;
        day = dayKey(d);
      }
      nav.pop();
      await switch (p.key) {
        'tonight' => acts.moveAt(task, tonight!),
        'someday' => acts.someday(task),
        _ => acts.moveTo(task, day!),
      };
    }

    Widget heading(String a, String b) => Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: a,
              style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            TextSpan(text: ' $b', style: OrvText.small(l)),
          ],
        ),
      ),
    );

    Widget tile(Place p) {
      final off = p.key == 'tonight' && tonight == null;
      return Semantics(
        container: true,
        button: true,
        enabled: !off,
        label: '${p.label}, ${say(p)}',
        excludeSemantics: true,
        child: Opacity(
          opacity: off ? 0.5 : 1,
          child: Material(
            color: c.raised,
            shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: c.line)),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: off ? null : () => go(p),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 12, 8, 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(_icons[p.key], size: 18, color: c.accentFill),
                    const SizedBox(height: 8),
                    Text(
                      p.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                    ),
                    Text(
                      say(p),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(18, 10, 18, 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          const SheetHandle(),
          const SizedBox(height: 16),
          Semantics(
            header: true,
            child: Text(
              task.title,
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: OrvText.heading(l).copyWith(fontSize: 20, letterSpacing: -0.3),
            ),
          ),
          if (meta.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(meta, style: OrvText.small(l).copyWith(color: late ? c.warning : null)),
            ),
          const SizedBox(height: 16),
          if (task.moves >= 2)
            Container(
              margin: const EdgeInsets.only(bottom: 16),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
              decoration: ShapeDecoration(color: c.skippedSoft, shape: smoothShape(OrvTokens.radiusMd)),
              child: Text('Moved ${task.moves} times. It’s fine to let it go.', style: OrvText.callout(l)),
            ),
          heading('Move it', 'it stays on your list'),
          for (var i = 0; i < tiles.length; i += 3) ...[
            if (i > 0) const SizedBox(height: 8),
            Row(
              children: [
                for (var k = i; k < i + 3; k++) ...[
                  if (k > i) const SizedBox(width: 8),
                  Expanded(child: k < tiles.length ? tile(tiles[k]) : const SizedBox.shrink()),
                ],
              ],
            ),
          ],
          const SizedBox(height: 18),
          heading('Skip it', task.repeats ? 'just this time, tap why' : 'closes it, tap why'),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (reason, label) in [for (final e in skipLabels.entries) (e.key, e.value), (null, 'No reason')])
                Semantics(
                  container: true,
                  button: true,
                  label: 'Skip: $label',
                  excludeSemantics: true,
                  child: Material(
                    color: c.surface,
                    shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: c.skipped.withValues(alpha: 0.4))),
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: () async {
                        final acts = TaskActs(context, ref);
                        Navigator.of(context).pop();
                        await acts.skip(task, reason);
                      },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        child: Text(
                          label,
                          style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500, color: c.skippedInk),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// "Mon 28"
String dayWordsShort(String day) {
  final d = DateTime.parse(day);
  return '${const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d.weekday - 1]} ${d.day}';
}
