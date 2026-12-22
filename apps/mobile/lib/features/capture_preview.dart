import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/smart_add.dart' show repeatLabel;
import '../app/state.dart';
import '../app/today.dart';
import '../capture/capture_actions.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../money/money.dart';

/// The pieces of the Capture sheet that show what will be made (spec 0028 Â§B3): kind icons and colours, the
/// Becomes row, the preview card for each kind, and the compact list for several items.

IconData captureIcon(String kind) => switch (kind) {
  'task' => LucideIcons.circleCheck,
  'payment' || 'expense' || 'income' => LucideIcons.wallet,
  'event' => LucideIcons.calendarClock,
  'note' => LucideIcons.fileText,
  'ask' => LucideIcons.sparkles,
  'find' => LucideIcons.search,
  'go' => LucideIcons.arrowUpRight,
  'drop' => LucideIcons.arrowDownToLine,
  _ => LucideIcons.circleDashed,
};

Color captureTone(OrvLook l, String kind) => switch (kind) {
  'task' || 'event' => l.place('today'),
  'payment' || 'expense' || 'income' => l.place('money'),
  'note' => l.place('library'),
  'ask' => l.place('assistant'),
  'drop' => l.place('drop'),
  _ => l.c.text2,
};

String captureKindName(String kind) => switch (kind) {
  'task' => 'Task',
  'payment' => 'Payment',
  'event' => 'Event',
  'note' => 'Note',
  'ask' => 'Ask',
  'find' => 'Find',
  'go' => 'Go',
  _ => kind,
};

/// `Task Â· Payment Â· Event Â· Note Â· Ask`: the router's pick selected, the others one tap away.
class BecomesRow extends StatelessWidget {
  const BecomesRow({super.key, required this.draft, required this.onPick});
  final CaptureDraft draft;
  final ValueChanged<String> onPick;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final kinds = [
      for (final k in becomesKinds)
        if (k == 'payment' ? draft.ctx.has('money') : draft.can(k)) k,
    ];
    return Semantics(
      container: true,
      label: 'Becomes',
      explicitChildNodes: true,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: Text('Becomes', style: OrvText.caption(l)),
            ),
            for (final k in kinds)
              Padding(
                padding: const EdgeInsets.only(right: 6),
                child: _KindChip(
                  kind: k,
                  selected: draft.kind == k,
                  enabled: draft.can(k),
                  onTap: () {
                    HapticFeedback.selectionClick();
                    onPick(k);
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _KindChip extends StatelessWidget {
  const _KindChip({required this.kind, required this.selected, required this.enabled, required this.onTap});
  final String kind;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final tone = captureTone(l, kind);
    return Semantics(
      button: true,
      selected: selected,
      enabled: enabled,
      label: 'Make it a ${captureKindName(kind).toLowerCase()}',
      excludeSemantics: true,
      child: GestureDetector(
        onTap: enabled ? onTap : null,
        child: AnimatedContainer(
          duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
          height: 32,
          padding: const EdgeInsets.symmetric(horizontal: 11),
          decoration: ShapeDecoration(
            color: selected ? l.tint(tone) : Colors.transparent,
            shape: smoothShape(
              OrvTokens.radiusSm,
              side: BorderSide(color: selected ? tone.withValues(alpha: 0.5) : c.line),
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(captureIcon(kind), size: 14, color: enabled ? (selected ? tone : c.text2) : c.text3),
              const SizedBox(width: 6),
              Text(
                captureKindName(kind),
                style: OrvText.small(l).copyWith(
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  color: enabled ? (selected ? c.text : c.text2) : c.text3,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A small chip inside a preview: what was understood ("Tomorrow", "5:00 pm", "Food").
class PreviewChip extends StatelessWidget {
  const PreviewChip({super.key, required this.icon, required this.label, this.onTap, this.ghost = false, this.tone});
  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  /// a suggestion rather than a reading ("Today" for an Inbox task)
  final bool ghost;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final fg = ghost ? c.text2 : (tone ?? c.accentInk);
    final chip = Container(
      height: 28,
      padding: const EdgeInsets.symmetric(horizontal: 9),
      decoration: ShapeDecoration(
        color: ghost ? Colors.transparent : (tone == null ? c.accentSoft : l.tint(tone!)),
        shape: smoothShape(OrvTokens.radiusSm, side: ghost ? BorderSide(color: c.line) : BorderSide.none),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: fg),
          const SizedBox(width: 5),
          Text(
            label,
            style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: fg),
          ),
        ],
      ),
    );
    if (onTap == null) return chip;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(onTap: onTap, child: chip),
    );
  }
}

String _when(DateTime d, DateTime now, MaterialLocalizations loc) =>
    '${dayWords(dayKey(d), now)}, ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(d))}';

/// Exactly what one item will make (spec 0028 Â§B3).
class PreviewCard extends ConsumerWidget {
  const PreviewCard({super.key, required this.draft, required this.onToday, this.trailing});
  final CaptureDraft draft;

  /// "Today" tapped on an Inbox task
  final VoidCallback onToday;
  final Widget? trailing;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final kind = draft.kind;
    final tone = captureTone(l, kind);
    final rows = <Widget>[];
    String title;
    String? sub;
    switch (kind) {
      case 'task':
        final t = draft.task!.task;
        title = t.title;
        final at = t.dueAt != null ? DateTime.parse(t.dueAt!).toLocal() : null;
        rows.add(
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              if (at != null) ...[
                PreviewChip(icon: LucideIcons.calendar, label: dayWords(dayKey(at), now)),
                PreviewChip(icon: LucideIcons.clock, label: loc.formatTimeOfDay(TimeOfDay.fromDateTime(at))),
              ] else if (t.dueDate != null)
                PreviewChip(icon: LucideIcons.calendar, label: dayWords(t.dueDate!, now))
              else if (draft.planToday)
                PreviewChip(icon: LucideIcons.calendar, label: 'Today', onTap: onToday)
              else ...[
                PreviewChip(icon: LucideIcons.inbox, label: 'Inbox', ghost: true),
                PreviewChip(icon: LucideIcons.sun, label: 'Today', ghost: true, onTap: onToday),
              ],
              if (t.durationMin != null)
                PreviewChip(
                  icon: LucideIcons.timer,
                  label: t.durationMin! >= 60
                      ? '${t.durationMin! ~/ 60} h${t.durationMin! % 60 > 0 ? ' ${t.durationMin! % 60} min' : ''}'
                      : '${t.durationMin} min',
                ),
              if (t.rrule != null) PreviewChip(icon: LucideIcons.repeat, label: repeatLabel(t.rrule!)),
              if (t.priority > 0)
                PreviewChip(
                  icon: LucideIcons.flag,
                  label: const ['', 'Low', 'Medium', 'High'][t.priority.clamp(0, 3)],
                  tone: t.priority >= 3 ? c.danger : c.warning,
                ),
              if (t.projectName != null || t.projectId != null)
                PreviewChip(
                  icon: LucideIcons.folder,
                  label: t.projectName ?? draft.ctx.projects.where((p) => p.id == t.projectId).firstOrNull?.name ?? '',
                ),
              if (t.deadline != null)
                PreviewChip(
                  icon: LucideIcons.flagTriangleRight,
                  label: 'by ${dayWords(t.deadline!, now).toLowerCase()}',
                  tone: c.warning,
                ),
              for (final tag in t.tags) PreviewChip(icon: LucideIcons.hash, label: tag),
            ],
          ),
        );
      case 'payment':
        final m = draft.payment!;
        final s = m.spend;
        final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
        final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
        final cat =
            cats.where((x) => x.id == m.categoryId).firstOrNull ??
            cats.where((x) => x.slug != null && x.slug == s.category).firstOrNull;
        final account = accounts.where((a) => a.id == m.accountId).firstOrNull;
        title = '${s.direction == 'credit' ? '+' : ''}${formatMoney(s.amountMinor)}';
        sub = s.merchant.isNotEmpty ? s.merchant : (s.note.isNotEmpty ? s.note : null);
        rows.add(
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              PreviewChip(
                icon: LucideIcons.tag,
                label: cat?.name ?? (s.category == null ? 'No category' : _cap(s.category!)),
                ghost: cat == null && s.category == null,
                tone: l.place('money'),
              ),
              if (account != null) PreviewChip(icon: LucideIcons.creditCard, label: account.name),
              PreviewChip(
                icon: LucideIcons.calendar,
                label: s.date == null ? 'Today' : dayWords(s.date!, now),
                ghost: s.date == null,
              ),
              if (s.direction == 'credit') PreviewChip(icon: LucideIcons.arrowDownLeft, label: 'Money in'),
            ],
          ),
        );
      case 'event':
        final e = draft.event!;
        title = e.title;
        final s = DateTime.parse(e.start).toLocal();
        final end = DateTime.parse(e.end).toLocal();
        rows.add(
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              PreviewChip(
                icon: LucideIcons.clock,
                label: '${_when(s, now, loc)} â€“ ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(end))}',
              ),
              PreviewChip(icon: LucideIcons.timer, label: '${e.durationMin} min', ghost: true),
            ],
          ),
        );
      case 'note':
        final link = draft.link;
        final n = draft.note!;
        title = link?.title ?? n.title;
        sub = link != null ? link.url : (n.text.trim() == n.title.trim() ? null : n.text.trim());
        rows.add(
          Row(
            children: [
              Icon(LucideIcons.libraryBig, size: 13, color: c.text3),
              const SizedBox(width: 6),
              Text('Goes to Library', style: OrvText.caption(l)),
            ],
          ),
        );
      default:
        title = draft.text;
    }

    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          IconTile(icon: captureIcon(kind), colour: tone, size: 34),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  key: const Key('capture-preview-title'),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: kind == 'payment' ? OrvText.title2(l) : OrvText.heading(l),
                ),
                if (sub != null) ...[
                  const SizedBox(height: 2),
                  Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: OrvText.muted(l)),
                ],
                const SizedBox(height: 10),
                ...rows,
              ],
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }
}

String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

/// One line of the several-items list: kind, what, a switch and a remove.
class DraftRow extends ConsumerWidget {
  const DraftRow({super.key, required this.draft, required this.onKind, required this.onRemove});
  final CaptureDraft draft;
  final ValueChanged<String> onKind;
  final VoidCallback onRemove;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final now = ref.watch(clockProvider)();
    final loc = MaterialLocalizations.of(context);
    final kind = draft.kind;
    final (String what, String detail) = switch (kind) {
      'task' => () {
        final t = draft.task!.task;
        final at = t.dueAt != null ? DateTime.parse(t.dueAt!).toLocal() : null;
        return (
          t.title,
          at != null
              ? _when(at, now, loc)
              : (t.dueDate != null ? dayWords(t.dueDate!, now) : (draft.planToday ? 'Today' : 'Inbox')),
        );
      }(),
      'payment' => () {
        final s = draft.payment!.spend;
        return (formatMoney(s.amountMinor), [s.merchant, s.category ?? ''].where((x) => x.isNotEmpty).join(' Â· '));
      }(),
      'event' => () {
        final e = draft.event!;
        return (e.title, _when(DateTime.parse(e.start).toLocal(), now, loc));
      }(),
      'note' => (draft.note!.title, 'Library'),
      _ => (draft.text, captureKindName(kind)),
    };
    final options = [
      for (final k in const ['task', 'payment', 'event', 'note'])
        if (draft.can(k)) k,
    ];
    return Semantics(
      container: true,
      label: '${captureKindName(kind)}: $what',
      child: SizedBox(
        height: OrvTokens.sizeRow + 4,
        child: Row(
          children: [
            PopupMenuButton<String>(
              tooltip: 'Change what it becomes',
              onSelected: onKind,
              itemBuilder: (_) => [
                for (final k in options)
                  PopupMenuItem(
                    value: k,
                    child: Row(
                      children: [
                        Icon(captureIcon(k), size: 16, color: captureTone(l, k)),
                        const SizedBox(width: 10),
                        Text(captureKindName(k)),
                      ],
                    ),
                  ),
              ],
              child: IconTile(icon: captureIcon(kind), colour: captureTone(l, kind), size: 32),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    what,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                  ),
                  if (detail.isNotEmpty)
                    Text(
                      detail,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.caption(l).copyWith(color: detail == 'Inbox' ? c.text3 : c.accentInk),
                    ),
                ],
              ),
            ),
            OrvIconButton(
              icon: LucideIcons.x,
              label: 'Remove â€œ$whatâ€',
              bare: true,
              color: c.text3,
              onTap: onRemove,
            ),
          ],
        ),
      ),
    );
  }
}
