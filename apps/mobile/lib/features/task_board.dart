import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/today.dart';
import '../design/theme.dart';
import 'today_move.dart';
import 'today_rows.dart';

/// The board (spec 0033 §5): how many are To do, Doing, Done and Skipped as four tiles; the picked one's tasks are
/// the cards under them. A card says Done or Move or skip in one tap, and starts or stops with the small button.
class TaskBoard extends ConsumerStatefulWidget {
  const TaskBoard({super.key, required this.tasks, required this.row, required this.day});
  final List<TaskItem> tasks;
  final RowCtx row;

  /// Done and Skipped are what was closed on this day
  final String day;
  @override
  ConsumerState<TaskBoard> createState() => _TaskBoardState();
}

const _columns = [
  ('todo', 'To do', 'All clear.'),
  ('doing', 'Doing', 'Start a task and it shows here.'),
  ('done', 'Done', 'Nothing finished yet.'),
  ('skipped', 'Skipped', 'Nothing skipped.'),
];

class _TaskBoardState extends ConsumerState<TaskBoard> {
  String _column = 'todo';

  List<TaskItem> _of(String k) {
    bool closedHere(TaskItem t) => t.done && dayKey(t.completedAt!) == widget.day;
    final items = [
      for (final t in widget.tasks)
        if (switch (k) {
          'done' => closedHere(t) && !t.skipped,
          'skipped' => closedHere(t) && t.skipped,
          _ => !t.done && t.status == k,
        })
          t,
    ];
    items.sort((a, b) {
      if (a.done && b.done) return b.completedAt!.compareTo(a.completedAt!);
      final d = (a.day ?? '9999').compareTo(b.day ?? '9999');
      if (d != 0) return d;
      final am = a.moment?.millisecondsSinceEpoch ?? 1 << 62;
      final bm = b.moment?.millisecondsSinceEpoch ?? 1 << 62;
      return am != bm ? am.compareTo(bm) : b.priority.compareTo(a.priority);
    });
    return items;
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final items = {for (final (k, _, _) in _columns) k: _of(k)};
    final shown = items[_column]!;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.2,
          child: Row(
            spacing: 6,
            children: [
              for (final (k, name, _) in _columns)
                Expanded(
                  child: Semantics(
                    container: true,
                    button: true,
                    selected: _column == k,
                    label: '$name, ${items[k]!.length}',
                    excludeSemantics: true,
                    child: GestureDetector(
                      onTap: () {
                        HapticFeedback.selectionClick();
                        setState(() => _column = k);
                      },
                      child: AnimatedContainer(
                        duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
                        padding: const EdgeInsets.fromLTRB(11, 9, 4, 9),
                        decoration: ShapeDecoration(
                          color: _column == k ? c.inverse : c.surface,
                          shape: smoothShape(
                            OrvTokens.radiusMd,
                            side: BorderSide(color: _column == k ? c.inverse : c.line),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${items[k]!.length}',
                              style: OrvText.title2(l).copyWith(color: _column == k ? c.onInverse : null),
                            ),
                            Text(
                              name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.small(l)
                                  .copyWith(fontWeight: FontWeight.w500, color: _column == k ? c.onInverse : c.text),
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
        const SizedBox(height: 12),
        if (shown.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 40),
            child: Text(
              _columns.firstWhere((x) => x.$1 == _column).$3,
              textAlign: TextAlign.center,
              style: OrvText.callout(l).copyWith(color: c.text2),
            ),
          ),
        for (final t in shown) _BoardCard(key: ValueKey(t.id), task: t, row: widget.row),
      ],
    );
  }
}

class _BoardCard extends ConsumerWidget {
  const _BoardCard({super.key, required this.task, required this.row});
  final TaskItem task;
  final RowCtx row;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final t = task;
    final picked = row.picked.contains(t.id);
    final overdue = !t.done && t.day != null && t.day!.compareTo(dayKey(row.now)) < 0;
    final doing = t.status == 'doing';

    Widget button(IconData i, String label, String say, VoidCallback tap) => Expanded(
      child: Semantics(
        container: true,
        button: true,
        label: say,
        excludeSemantics: true,
        child: Material(
          color: c.surface,
          shape: smoothShape(13, side: BorderSide(color: c.lineStrong)),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: tap,
            child: SizedBox(
              height: OrvTokens.sizeTouch,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(i, size: 16, color: c.text),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Material(
        color: picked ? c.selected : c.surface,
        shape: smoothShape(
          18,
          side: picked
              ? BorderSide(color: c.accentFill, width: 1.5)
              : overdue
              ? BorderSide(color: c.warningLine, width: 1.5)
              : BorderSide(color: c.line),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => row.onOpen(t),
          onLongPress: () {
            HapticFeedback.mediumImpact();
            row.onHold(t);
          },
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        t.title,
                        maxLines: 4,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.body(l).copyWith(fontSize: 16, fontWeight: FontWeight.w500, height: 1.35),
                      ),
                    ),
                    if (!t.done && !row.selecting)
                      Semantics(
                        container: true,
                        button: true,
                        label: '${doing ? 'Stop' : 'Start'} ${t.title}',
                        excludeSemantics: true,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () {
                            HapticFeedback.selectionClick();
                            ref.read(todayActionsProvider).update(t.id, {'status': doing ? 'todo' : 'doing'});
                          },
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(14, 1, 0, 0),
                            child: Row(
                              children: [
                                Icon(doing ? LucideIcons.pause : LucideIcons.play, size: 14, color: c.text2),
                                const SizedBox(width: 5),
                                Text(
                                  doing ? 'Stop' : 'Start',
                                  style: OrvText.small(l).copyWith(fontWeight: FontWeight.w500),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 3),
                if (t.done)
                  Text('${howEnded(t)}, ${clockWords(context, t.completedAt!)}', style: OrvText.small(l))
                else
                  TaskMeta(task: t, now: row.now),
                if (!row.selecting) ...[
                  const SizedBox(height: 12),
                  Row(
                    spacing: 8,
                    children: t.done
                        ? [
                            button(
                              LucideIcons.rotateCcw,
                              'Reopen',
                              'Reopen ${t.title}',
                              () => TaskActs(context, ref).reopen(t),
                            ),
                          ]
                        : [
                            button(LucideIcons.check, 'Done', 'Complete ${t.title}', () {
                              HapticFeedback.mediumImpact();
                              TaskActs(context, ref).finish(t);
                            }),
                            button(
                              LucideIcons.skipForward,
                              'Move or skip',
                              'Move or skip ${t.title}',
                              () => openMoveSheet(context, t),
                            ),
                          ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
