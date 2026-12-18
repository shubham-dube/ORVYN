import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/brain.dart';
import '../money/money.dart';
import '../money/parse.dart' show cleanMerchant;
import 'money_manage.dart' show showAddTransaction;
import 'sheets.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';

/// The money brain on the phone (spec 0013): the month read for you (insights from the server, rules only), the
/// merchant sheet, quick filing of payments without a category, and a check for double charges.

typedef J = Map<String, dynamic>;

/// The month's pace and cards. Re-read when the local payments change (they reach the server through sync).
final moneyInsightsProvider = FutureProvider.autoDispose.family<J, String>((ref, month) async {
  ref.watch(transactionsProvider.select((v) => v.value?.length));
  ref.keepAlive(); // one per month looked at: few, and coming back shows them at once
  return ref.read(apiProvider).get<J>('/money/insights', query: {'month': month});
});

// ------------------------------------------------------------------ insight cards

Color insightTone(OrvLook l, String? tone) => switch (tone) {
  'alert' => l.c.danger,
  'warn' => l.c.warning,
  'good' => l.c.success,
  _ => l.accent,
};

IconData _icon(String? kind) => switch (kind) {
  'unusual' => LucideIcons.triangleAlert,
  'duplicate' => LucideIcons.copy,
  'price' => LucideIcons.trendingUp,
  'new-subscription' => LucideIcons.repeat,
  'upcoming' => LucideIcons.calendarClock,
  'top' => LucideIcons.store,
  'uncategorised' => LucideIcons.tags,
  'weekend' => LucideIcons.partyPopper,
  'refund' => LucideIcons.undo2,
  'streak' => LucideIcons.leaf,
  _ => LucideIcons.sparkles,
};

/// Does what an insight card offers (spec 0013; 0027 adds linking a refund).
Future<void> actOnInsight(BuildContext context, WidgetRef ref, J card, {required ValueChanged<String> onOpenTx}) async {
  final a = card['action'] as Map?;
  if (a == null) return;
  switch (a['kind']) {
    case 'open-tx':
      onOpenTx(a['txId'] as String);
    case 'open-merchant':
      await openMerchant(context, a['merchant'] as String);
    case 'track-recurring':
      await trackRecurring(context, ref, a['merchant'] as String, (a['amountMinor'] as num).toInt());
    case 'categorise':
      await showGlassSheet<void>(context, (_) => const QuickFileSheet());
    case 'review-duplicates':
      await showGlassSheet<void>(
        context,
        (_) => DuplicatesSheet(ids: [for (final x in a['txIds'] as List) x as String]),
      );
    case 'link-refund':
      final toaster = Toaster.of(context);
      // money back counts, and comes off what the original payment was filed under (spec 0027 §D)
      await ref.read(moneyActionsProvider).update(a['txId'] as String, {
        'refundOf': a['refundOf'],
        'counted': true,
        'reviewed': true,
      });
      toaster.show(
        a['refundOf'] == null ? 'Counted as a refund' : 'Linked as a refund',
        body: card['merchant'] as String?,
        tone: ToastTone.success,
      );
  }
}

/// Start tracking a charge that keeps coming back (a subscription the brain found) as a repeating payment.
Future<void> trackRecurring(BuildContext context, WidgetRef ref, String merchant, int minor) async {
  final txs = ref.read(transactionsProvider).value ?? const <TxItem>[];
  final last = txs.where((t) => merchantKey(t.merchant) == merchantKey(merchant)).toList()
    ..sort((x, y) => y.occurredAt.compareTo(x.occurredAt));
  final day = last.isEmpty ? 1 : last.first.occurredAt.day;
  await showAddTransaction(
    context,
    seed: {
      'amount': minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2),
      'merchant': merchant,
      'categoryId': last.isEmpty ? null : last.first.categoryId,
      'rrule': 'FREQ=MONTHLY;BYMONTHDAY=$day',
    },
  );
}

/// One insight as a small card for a row of them: a tinted mark, the line, and what a tap does.
class InsightCard extends ConsumerWidget {
  const InsightCard({super.key, required this.card, required this.onOpenTx});
  final J card;
  final ValueChanged<String> onOpenTx;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = insightTone(l, card['tone'] as String?);
    final action = card['action'] as Map?;
    final label = switch (action?['kind']) {
      'open-tx' => 'Look at it',
      'open-merchant' => 'See the history',
      'track-recurring' => 'Track it',
      'categorise' => 'File them',
      'review-duplicates' => 'Check them',
      'link-refund' => action?['refundOf'] == null ? 'Count as refund' : 'Yes, link it',
      null => null,
      _ => 'Open',
    };
    return Semantics(
      container: true,
      button: action != null,
      label: '${card['title']}${label == null ? '' : '. $label'}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: action == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                actOnInsight(context, ref, card, onOpenTx: onOpenTx);
              },
        child: Glass(
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  IconTile(icon: _icon(card['kind'] as String?), colour: c, size: OrvTokens.sizeXs),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      card['title'] as String,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, height: 1.3),
                    ),
                  ),
                ],
              ),
              const Spacer(),
              if (label != null)
                Row(
                  children: [
                    Text(
                      label,
                      style: OrvText.caption(l).copyWith(color: c, fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(width: 2),
                    Icon(LucideIcons.arrowRight, size: 13, color: c),
                  ],
                )
              else if ((card['body'] as String?)?.isNotEmpty ?? false)
                Text(
                  card['body'] as String,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ the merchant sheet

Future<void> openMerchant(BuildContext context, String merchant) =>
    showGlassSheet<void>(context, (_) => MerchantSheet(merchant: merchant));

/// Everything about one merchant from your history: totals, the last 6 months, the usual category, recent payments;
/// file them all one way, or rename them everywhere (merging spellings).
class MerchantSheet extends ConsumerWidget {
  const MerchantSheet({super.key, required this.merchant});
  final String merchant;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final loc = MaterialLocalizations.of(context);
    final p = ref.watch(merchantProfilesProvider)[merchantKey(merchant)];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final actions = ref.read(moneyActionsProvider);
    if (p == null) {
      return StickySheet(
        title: merchant,
        footer: const SizedBox.shrink(),
        children: [Text('No payments to $merchant yet.', style: OrvText.muted(l))],
      );
    }
    final cat = cats.where((c) => c.id == p.categoryId).firstOrNull;
    final months = [for (var i = 5; i >= 0; i--) monthKey(DateTime(now.year, now.month - i))];
    final perMonth = {
      for (final m in months)
        m: p.txs.where((t) => monthKey(t.occurredAt) == m).fold<int>(0, (a, t) => a + t.amountMinor),
    };
    final top = perMonth.values.fold<int>(1, (a, b) => a > b ? a : b);
    final thisYear = p.txs.where((t) => t.occurredAt.year == now.year).fold<int>(0, (a, t) => a + t.amountMinor);

    Widget stat(String label, String value) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(value, style: OrvText.heading(l).copyWith(fontSize: 17)),
          Text(label, style: OrvText.muted(l).copyWith(fontSize: 11.5)),
        ],
      ),
    );

    return StickySheet(
      title: p.merchant,
      trailing: IconButton(
        tooltip: 'Rename everywhere',
        icon: Icon(LucideIcons.pencil, size: 18, color: l.c.text2),
        onPressed: () async {
          final c = TextEditingController(text: p.merchant);
          final name = await showGlassSheet<String>(
            context,
            (ctx) => StickySheet(
              title: 'Rename ${p.merchant}',
              footer: Align(
                alignment: Alignment.centerRight,
                child: OrvButton(
                  label: 'Rename ${p.count}',
                  variant: ButtonVariant.primary,
                  onPressed: () => Navigator.of(ctx).pop(c.text.trim()),
                ),
              ),
              children: [
                OrvField(label: 'Name', controller: c, autofocus: true),
                const SizedBox(height: 6),
                Text(
                  'Every payment to ${p.merchant} gets this name — handy to merge “AMZN MKTP” into Amazon.',
                  style: OrvText.muted(l).copyWith(fontSize: 12),
                ),
              ],
            ),
          );
          if (name == null || name.isEmpty || name == p.merchant) return;
          for (final t in p.txs) {
            await actions.update(t.id, {'merchant': name});
          }
          if (context.mounted) {
            Toaster.of(context).show('Renamed ${p.count} payments', body: name, tone: ToastTone.success);
            Navigator.of(context).pop();
          }
        },
      ),
      footer: Row(
        children: [
          Expanded(
            child: Text(
              cat == null ? 'Not filed yet' : 'Usually ${cat.name} · ${(p.categoryShare * 100).round()}%',
              style: OrvText.muted(l).copyWith(fontSize: 12),
            ),
          ),
          OrvButton(
            label: 'File all as…',
            small: true,
            icon: LucideIcons.tags,
            onPressed: () async {
              final v = await pickOne<String>(context, 'File all ${p.count} as', [
                for (final c in cats.where((c) => !c.archived && c.kind == (p.credit ? 'income' : 'expense')))
                  PickOption(c.id, c.name, colour: labelColour(l, c.colour), selected: c.id == p.categoryId),
              ]);
              if (v == null) return;
              var n = 0;
              for (final t in p.txs.where((t) => t.categoryId != v)) {
                await actions.update(t.id, {'categoryId': v, 'reviewed': true});
                n++;
              }
              if (context.mounted) {
                Toaster.of(context).show(
                  n == 0 ? 'Already filed that way' : 'Filed $n payments',
                  body: 'New ones from ${p.merchant} will be filed the same way.',
                  tone: ToastTone.success,
                );
              }
            },
          ),
        ],
      ),
      children: [
        Row(
          children: [
            stat('this year', formatMoney(thisYear)),
            stat('payments', '${p.count}'),
            stat('usually', formatMoney(p.medianMinor)),
          ],
        ),
        const SizedBox(height: 16),
        const SectionLabel('Last 6 months'),
        const SizedBox(height: 8),
        SizedBox(
          height: 96,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              for (final m in months)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        if (perMonth[m]! > 0)
                          Text(
                            formatMoney(perMonth[m]!).replaceAll('.00', ''),
                            style: OrvText.muted(l).copyWith(fontSize: 9.5),
                            maxLines: 1,
                            overflow: TextOverflow.clip,
                          ),
                        const SizedBox(height: 2),
                        TweenAnimationBuilder<double>(
                          tween: Tween(begin: 0, end: perMonth[m]! / top),
                          duration: OrvTokens.durationSlow,
                          curve: springSmooth,
                          builder: (_, v, _) => Container(
                            height: (56 * v).clamp(3, 56),
                            decoration: BoxDecoration(
                              color: m == months.last ? l.c.accentFill : l.accent.withValues(alpha: 0.35),
                              borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                            ),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          loc.formatMonthYear(DateTime.parse('$m-01')).substring(0, 3),
                          style: OrvText.muted(l).copyWith(fontSize: 10.5),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        const SectionLabel('Recent'),
        for (final t in p.txs.take(8))
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    '${loc.formatMediumDate(t.occurredAt)} · ${cats.where((c) => c.id == t.categoryId).firstOrNull?.name ?? 'Uncategorised'}',
                    style: OrvText.muted(l).copyWith(fontSize: 12.5),
                  ),
                ),
                Text(
                  formatMoney(t.amountMinor),
                  style: OrvText.body(l).copyWith(
                    fontWeight: FontWeight.w600,
                    color: t.amountMinor > p.medianMinor * 2.5 ? l.c.warning : null,
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ quick filing

/// Payments without a category, one tap each: the likely categories first (from your history, then the name).
/// Filing one files the other uncategorised ones from the same merchant too.
class QuickFileSheet extends ConsumerStatefulWidget {
  const QuickFileSheet({super.key});
  @override
  ConsumerState<QuickFileSheet> createState() => _QuickFileSheetState();
}

class _QuickFileSheetState extends ConsumerState<QuickFileSheet> {
  int _done = 0;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final txs =
        (ref.watch(transactionsProvider).value ?? const <TxItem>[])
            .where((t) => t.categoryId == null && !t.ignored)
            .toList()
          ..sort((a, b) => b.occurredAt.compareTo(a.occurredAt));
    final cats = (ref.watch(categoriesProvider).value ?? const <CategoryItem>[]).where((c) => !c.archived).toList();
    final profiles = ref.watch(merchantProfilesProvider);
    final used = <String, int>{};
    for (final t in ref.watch(transactionsProvider).value ?? const <TxItem>[]) {
      if (t.categoryId != null) used[t.categoryId!] = (used[t.categoryId!] ?? 0) + 1;
    }
    List<CategoryItem> likely(TxItem t) {
      final want = t.credit ? 'income' : 'expense';
      final pool = cats.where((c) => c.kind == want).toList();
      final out = <CategoryItem>[];
      void add(CategoryItem? c) {
        if (c != null && !out.contains(c)) out.add(c);
      }

      final p = profiles[merchantKey(t.merchant)];
      add(pool.where((c) => c.id == p?.categoryId).firstOrNull);
      final guess = cleanMerchant(t.rawMerchant.isNotEmpty ? t.rawMerchant : t.merchant).category;
      add(pool.where((c) => c.slug == guess).firstOrNull);
      for (final c in [...pool]..sort((a, b) => (used[b.id] ?? 0).compareTo(used[a.id] ?? 0))) {
        add(c);
      }
      return out.take(4).toList();
    }

    Future<void> file(TxItem t, String categoryId) async {
      unawaited(HapticFeedback.selectionClick());
      final same = txs.where(
        (x) => x.id == t.id || (t.merchant.isNotEmpty && merchantKey(x.merchant) == merchantKey(t.merchant)),
      );
      for (final x in same) {
        await ref.read(moneyActionsProvider).update(x.id, {'categoryId': categoryId, 'reviewed': true});
      }
      setState(() => _done += same.length);
    }

    return StickySheet(
      title: txs.isEmpty ? 'All filed' : 'File ${txs.length}',
      footer: Row(
        children: [
          Expanded(
            child: Text(
              _done == 0 ? 'Tap a category — the same merchant is filed along with it.' : 'Filed $_done so far.',
              style: OrvText.muted(l).copyWith(fontSize: 12),
            ),
          ),
          OrvButton(label: 'Done', variant: ButtonVariant.primary, onPressed: () => Navigator.of(context).pop()),
        ],
      ),
      children: [
        if (txs.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 24),
            child: Column(
              children: [
                Icon(LucideIcons.partyPopper, size: 28, color: l.accent),
                const SizedBox(height: 8),
                Text('Every payment has a category.', style: OrvText.body(l)),
              ],
            ),
          ),
        for (final t in txs.take(30))
          AnimatedSize(
            key: ValueKey(t.id),
            duration: OrvTokens.durationBase,
            child: Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Glass(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            t.merchant.isEmpty ? 'Payment' : t.merchant,
                            style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        Text(formatMoney(t.amountMinor), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700)),
                      ],
                    ),
                    Text(loc.formatMediumDate(t.occurredAt), style: OrvText.muted(l).copyWith(fontSize: 12)),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final c in likely(t))
                          ActionChip(
                            label: Text(c.name),
                            avatar: Container(
                              width: 9,
                              height: 9,
                              decoration: BoxDecoration(color: labelColour(l, c.colour), shape: BoxShape.circle),
                            ),
                            onPressed: () => file(t, c.id),
                            backgroundColor: Colors.transparent,
                            side: BorderSide(color: l.c.line),
                          ),
                        ActionChip(
                          label: const Text('Other…'),
                          onPressed: () async {
                            final v = await pickOne<String>(context, 'File as', [
                              for (final c in cats.where((c) => c.kind == (t.credit ? 'income' : 'expense')))
                                PickOption(c.id, c.name, colour: labelColour(l, c.colour)),
                            ]);
                            if (v != null) await file(t, v);
                          },
                          backgroundColor: Colors.transparent,
                          side: BorderSide(color: l.c.line),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ double charges

class DuplicatesSheet extends ConsumerWidget {
  const DuplicatesSheet({super.key, required this.ids});
  final List<String> ids;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final txs = (ref.watch(transactionsProvider).value ?? const <TxItem>[]).where((t) => ids.contains(t.id)).toList()
      ..sort((a, b) => a.occurredAt.compareTo(b.occurredAt));
    return StickySheet(
      title: 'Charged twice?',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(label: 'Keep both', onPressed: () => Navigator.of(context).pop()),
      ),
      children: [
        Text(
          txs.length < 2
              ? 'One of them is gone already.'
              : 'Same amount, same place, minutes apart. If your bank shows only one payment, delete the extra.',
          style: OrvText.muted(l),
        ),
        const SizedBox(height: 12),
        for (final t in txs)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Glass(
              padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${formatMoney(t.amountMinor)} · ${t.merchant}',
                          style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                        ),
                        Text(
                          '${loc.formatMediumDate(t.occurredAt)}, ${loc.formatTimeOfDay(TimeOfDay.fromDateTime(t.occurredAt))} · ${t.source == 'manual' ? 'typed' : t.source}',
                          style: OrvText.muted(l).copyWith(fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                  if (txs.length > 1)
                    TextButton.icon(
                      icon: Icon(LucideIcons.trash2, size: 15, color: l.c.danger),
                      label: Text('Delete', style: TextStyle(color: l.c.danger)),
                      onPressed: () async {
                        await ref.read(moneyActionsProvider).remove(t.id);
                        if (context.mounted) {
                          Toaster.of(context).show('Deleted the extra ${formatMoney(t.amountMinor)}');
                          Navigator.of(context).pop();
                        }
                      },
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
