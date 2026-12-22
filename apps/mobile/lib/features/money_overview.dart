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
import '../money/hand.dart';
import '../money/money.dart';
import 'money_accounts.dart';
import 'money_activity.dart';
import 'money_brain.dart' show InsightCard, J, moneyInsightsProvider;
import 'money_filters.dart' show BudgetSheet;
import 'money_now.dart' show NowSheet, signedMoney;
import 'money_manage.dart' show showAddTransaction;
import 'money_plans.dart';
import 'money_ui.dart';
import 'payment_sheet.dart';
import 'sheets.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';

/// Overview (spec 0027 §E): the month in one card, what to check (a stack you swipe through), what is coming up,
/// insights, where it went, the last few payments and who owes whom.
class MoneyOverview extends ConsumerWidget {
  const MoneyOverview({
    super.key,
    required this.month,
    required this.onActivity,
    required this.onPlans,
    required this.onSearch,
  });
  final String month;

  /// open Activity with a chip ('check', 'all', …)
  final ValueChanged<String> onActivity;
  final VoidCallback onPlans;

  /// open Activity searching for these words
  final ValueChanged<String> onSearch;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(transactionsProvider);
    final txs = async.value ?? const <TxItem>[];
    final now = ref.watch(clockProvider)();
    if (async.isLoading && async.value == null) {
      return const GroupCard(children: [SkeletonRows(count: 3)]);
    }
    final fresh = [
      for (final t in txs)
        if (!t.reviewed) t,
    ];
    final isNow = month == monthKey(now);
    final recent = (isNow ? txs : txs.where((t) => monthKey(t.occurredAt) == month)).take(5).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _MonthCard(month: month),
        const _Gap(),
        const CaptureCard(compact: true),
        const WhichAccountCard(),
        const JoinAccountsCard(),
        if (fresh.isNotEmpty) ...[
          const _Gap(),
          GroupHeader(
            title: 'To check',
            count: fresh.length,
            tone: context.orv.accent,
            trailing: fresh.any((t) => !t.credit) ? _AllFine(fresh: fresh) : null,
          ),
          ReviewStack(fresh: fresh, onMore: () => onActivity('check')),
        ],
        if (isNow) _Upcoming(now: now),
        _Insights(month: month),
        _WhereItWent(month: month, onSearch: onSearch),
        const _Gap(),
        GroupHeader(
          title: isNow
              ? 'Recent'
              : 'Last in ${MaterialLocalizations.of(context).formatMonthYear(DateTime.parse('$month-01'))}',
          trailing: recent.isEmpty ? null : _Link(label: 'See all', onTap: () => onActivity('all')),
        ),
        if (recent.isEmpty)
          Glass(
            padding: const EdgeInsets.all(16),
            child: Text(
              'Nothing yet. Tap + to add one (“240 lunch at swiggy”), or let ORVYN read your bank and UPI messages.',
              style: OrvText.muted(context.orv),
            ),
          )
        else
          Glass(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            child: Column(
              children: [
                for (final (i, t) in recent.indexed) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, indent: 50, color: context.orv.c.line),
                  MoneyTxRow(tx: t, showDay: true),
                ],
              ],
            ),
          ),
        _PeopleRow(onTap: onPlans),
      ],
    );
  }
}

class _Gap extends StatelessWidget {
  const _Gap();
  @override
  Widget build(BuildContext context) => const SizedBox(height: 16);
}

class _Link extends StatelessWidget {
  const _Link({required this.label, required this.onTap, this.icon});
  final String label;
  final VoidCallback onTap;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: OrvTokens.sizeTouch),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[Icon(icon, size: 14, color: l.accent), const SizedBox(width: 4)],
              Text(
                label,
                style: OrvText.caption(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ the month

int _daysIn(String month) => DateUtils.getDaysInMonth(int.parse(month.substring(0, 4)), int.parse(month.substring(5)));

/// Spent in a month up to a day of it (for "vs last month by the same day").
int spentUpTo(List<TxItem> txs, String month, int day) => summarise([
  for (final t in txs)
    if (t.occurredAt.day <= day) t,
], month).spent;

class _MonthCard extends ConsumerWidget {
  const _MonthCard({required this.month});
  final String month;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final budgets = ref.watch(budgetsProvider).value ?? const <BudgetItem>[];
    final hand = ref.watch(standingProvider);
    final s = summarise(txs, month);
    final isNow = month == monthKey(now);
    final days = _daysIn(month);
    final day = isNow ? now.day : days;
    final prev = shiftMonth(month, -1);
    final prevName = loc.formatMonthYear(DateTime.parse('$prev-01')).split(' ').first.substring(0, 3);
    final lastSame = spentUpTo(txs, prev, day);
    final lastAll = summarise(txs, prev).spent;
    final budget = budgetProgress(budgets, txs, month).where((p) => p.budget.categoryId == null).firstOrNull;
    final budgetMinor = budget?.budget.amountMinor;
    // the server's pace knows what is still to come (repeating payments); offline, the same sum on the phone
    final pace = isNow ? (ref.watch(moneyInsightsProvider(month)).value?['pace'] as Map?) : null;
    final projected = (pace?['projectedMinor'] as num?)?.toInt() ?? (day == 0 ? 0 : s.spent * days ~/ day);
    final left = days - day + 1;
    final safe =
        (pace?['safePerDayMinor'] as num?)?.toInt() ??
        (budgetMinor == null ? null : ((budgetMinor - s.spent).clamp(0, budgetMinor) ~/ left ~/ 100) * 100);
    final scale = budgetMinor ?? (lastAll > 0 ? lastAll : null);
    final delta = lastSame > 0 ? ((s.spent - lastSame) * 100 / lastSame).round() : null;
    final tick = scale == null || !isNow ? null : day / days;
    final over = scale != null && tick != null && s.spent > scale * tick;

    Widget figure(String label, Widget value, {VoidCallback? onTap, Key? key}) => Expanded(
      child: GestureDetector(
        key: key,
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: OrvTokens.sizeTouch),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(label, style: OrvText.caption(l)),
              const SizedBox(height: 2),
              value,
            ],
          ),
        ),
      ),
    );

    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  isNow
                      ? 'SPENT THIS MONTH'
                      : 'SPENT IN ${loc.formatMonthYear(DateTime.parse('$month-01')).toUpperCase()}',
                  style: OrvText.label(l),
                ),
              ),
              if (delta != null)
                _Pill(
                  text: delta == 0 ? 'Same as $prevName' : '${delta < 0 ? '↓' : '↑'} ${delta.abs()} % vs $prevName',
                  tone: delta <= 0 ? l.c.success : l.c.warning,
                ),
            ],
          ),
          const SizedBox(height: 4),
          Semantics(
            label: 'Spent this month: ${formatMoney(s.spent)}',
            excludeSemantics: true,
            child: FittedBox(
              alignment: Alignment.centerLeft,
              fit: BoxFit.scaleDown,
              child: Text(formatMoney(s.spent), style: OrvText.display(l)),
            ),
          ),
          if (scale != null) ...[
            const SizedBox(height: 12),
            _PaceBar(share: s.spent / scale, tick: tick, over: over),
            const SizedBox(height: 6),
          ] else
            const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(
                  isNow
                      ? (safe != null
                            ? '${formatMoney(safe)} a day is safe · $left day${left == 1 ? '' : 's'} left'
                            : (s.spent > 0 ? 'On pace for ${formatMoney(projected)}' : 'Nothing spent yet'))
                      : (lastAll > 0 && month != prev ? '${formatMoney(lastAll)} the month before' : ''),
                  style: OrvText.small(l).copyWith(color: over && budgetMinor != null ? l.c.warning : l.c.text2),
                ),
              ),
              GestureDetector(
                key: const Key('pace-budget'),
                behavior: HitTestBehavior.opaque,
                onTap: () => showGlassSheet<void>(
                  context,
                  (_) => BudgetSheet(
                    cats: ref.read(categoriesProvider).value ?? const [],
                    budgets: budgets,
                    overall: true,
                  ),
                ),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: OrvTokens.sizeTouch),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(budgetMinor == null ? LucideIcons.target : LucideIcons.pencil, size: 13, color: l.accent),
                      const SizedBox(width: 4),
                      Text(
                        budgetMinor == null
                            ? (scale == null ? 'Set a budget' : 'of ${formatMoney(scale)} · budget')
                            : 'of ${formatMoney(budgetMinor)}',
                        style: OrvText.caption(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
          Divider(height: 12, color: l.c.line),
          Row(
            children: [
              figure(
                'Came in',
                Text(
                  '+${formatMoney(s.earned)}',
                  style: OrvText.heading(l).copyWith(color: s.earned > 0 ? l.c.success : l.c.text2),
                ),
                onTap: () => showAddTransaction(context, seed: const {'credit': true}),
              ),
              Container(width: 1, height: 32, color: l.c.line, margin: const EdgeInsets.symmetric(horizontal: 14)),
              figure(
                hand.short ? 'Short' : 'In hand',
                hand.anyKnown
                    ? Semantics(
                        label: '${hand.short ? 'Short' : 'In your hand'}: ${signedMoney(hand.inHandMinor)}',
                        excludeSemantics: true,
                        child: Text(
                          '${hand.inHandMinor < 0 ? '−' : ''}${formatMoney(hand.inHandMinor.abs())}',
                          style: OrvText.heading(l).copyWith(color: hand.inHandMinor < 0 ? l.c.danger : l.c.text),
                        ),
                      )
                    : Text(
                        'Set balances',
                        style: OrvText.callout(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                      ),
                key: hand.anyKnown ? null : const Key('hand-setup'),
                onTap: () => showGlassSheet<void>(context, (_) => const NowSheet()),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.text, required this.tone});
  final String text;
  final Color tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(color: l.tint(tone), borderRadius: BorderRadius.circular(OrvTokens.radiusFull)),
      child: Text(
        text,
        style: OrvText.caption(l).copyWith(color: tone, fontWeight: FontWeight.w600),
      ),
    );
  }
}

/// Spent of the budget (or of last month), with a tick where today's pace would be.
class _PaceBar extends StatelessWidget {
  const _PaceBar({required this.share, required this.tick, required this.over});
  final double share;
  final double? tick;
  final bool over;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return LayoutBuilder(
      builder: (context, box) {
        final w = box.maxWidth;
        return SizedBox(
          height: 14,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned.fill(
                top: 3,
                bottom: 3,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: l.c.track,
                    borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                  ),
                ),
              ),
              Positioned(
                left: 0,
                top: 3,
                bottom: 3,
                width: (share.clamp(0, 1) * w).toDouble(),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: share > 1 ? l.c.danger : (over ? l.c.warning : l.accent),
                    borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                  ),
                ),
              ),
              if (tick != null)
                Positioned(
                  left: (tick! * w - 1).clamp(0, w - 2).toDouble(),
                  top: 0,
                  bottom: 0,
                  width: 2,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: l.c.text,
                      borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

// ------------------------------------------------------------------ to check

class _AllFine extends ConsumerWidget {
  const _AllFine({required this.fresh});
  final List<TxItem> fresh;
  @override
  Widget build(BuildContext context, WidgetRef ref) => _Link(
    label: 'All fine',
    icon: LucideIcons.checkCheck,
    onTap: () async {
      // spending is filed as its first suggestion; money in still waits for its own answer
      final cats = ref.read(categoriesProvider).value ?? const <CategoryItem>[];
      final all = ref.read(transactionsProvider).value ?? const <TxItem>[];
      final profiles = ref.read(merchantProfilesProvider);
      final toaster = Toaster.of(context);
      var n = 0;
      for (final t in fresh.where((t) => !t.credit)) {
        final first = suggestCategories(t, cats, profiles, all, n: 1).firstOrNull;
        await ref.read(moneyActionsProvider).update(t.id, {
          'reviewed': true,
          if (t.categoryId == null && first != null) 'categoryId': first.id,
        });
        n++;
      }
      toaster.show('$n filed', tone: ToastTone.success);
    },
  );
}

/// The payments to check as a stack of cards (spec 0027 §E): the top one full, the edges of the next two behind it.
/// One tap files it and the next slides up; swipe right for the first suggestion, left for not mine.
class ReviewStack extends ConsumerStatefulWidget {
  const ReviewStack({super.key, required this.fresh, required this.onMore});
  final List<TxItem> fresh;
  final VoidCallback onMore;
  @override
  ConsumerState<ReviewStack> createState() => _ReviewStackState();
}

class _ReviewStackState extends ConsumerState<ReviewStack> {
  /// answered here, hidden until the store says so
  final _gone = <String>{};
  double _dx = 0;
  bool _dragging = false;

  void _done(TxItem t) => setState(() {
    _gone.add(t.id);
    _dx = 0;
  });

  Future<void> _file(TxItem t, CategoryItem c) async {
    unawaited(HapticFeedback.lightImpact());
    _done(t);
    await ref.read(moneyActionsProvider).update(t.id, {
      'categoryId': c.id,
      'reviewed': true,
      if (t.credit) 'counted': true,
    });
  }

  Future<void> _set(TxItem t, Map<String, dynamic> fields, String said) async {
    unawaited(HapticFeedback.lightImpact());
    final toaster = Toaster.of(context);
    _done(t);
    await ref.read(moneyActionsProvider).update(t.id, {...fields, 'reviewed': true});
    toaster.show(said, body: t.label.isEmpty ? null : t.label);
  }

  Future<void> _notMine(TxItem t) async {
    _done(t);
    await removeAsNotMine(context, ref, t);
  }

  Future<void> _split(TxItem t) async {
    final ways = await pickOne<int>(context, 'Split ${formatMoney(t.amountMinor)} how many ways?', [
      for (final n in [2, 3, 4, 5, 6])
        PickOption(n, '$n ways', sub: 'Your share ${formatMoney((t.amountMinor / n).round())}'),
    ]);
    if (ways == null) return;
    final share = (t.amountMinor / ways).round();
    await ref.read(moneyActionsProvider).update(t.id, {
      'amountMinor': share,
      'note': ['Split $ways ways of ${formatMoney(t.amountMinor)}', if (t.note.isNotEmpty) t.note].join(' · '),
    });
    if (mounted) Toaster.of(context).show('Your share is ${formatMoney(share)}', body: 'Now, what was it?');
  }

  Future<void> _repaid(TxItem t, List<IouItem> owed) async {
    final d = owed.length == 1
        ? owed.single
        : await pickOne<IouItem>(context, 'Who paid you back?', [
            for (final d in owed) PickOption(d, d.person, sub: '${formatMoney(d.leftMinor)} left'),
          ]);
    if (d == null) return;
    final now = ref.read(clockProvider)();
    final paid = (d.paidMinor + t.amountMinor).clamp(0, d.amountMinor);
    await ref.read(moneyActionsProvider).saveIou(d.id, {
      'paidMinor': paid,
      if (paid >= d.amountMinor) 'settledAt': now.toUtc().toIso8601String(),
    });
    await _set(t, {'iouId': d.id, 'counted': false}, 'Paid back by ${d.person}');
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final list = [
      for (final t in widget.fresh)
        if (!_gone.contains(t.id)) t,
    ];
    if (list.isEmpty) return const SizedBox.shrink();
    final top = list.first;
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final all = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final sugg = suggestCategories(top, cats, ref.watch(merchantProfilesProvider), all);
    final owed = (ref.watch(iousProvider).value ?? const <IouItem>[]).where((d) => d.open && d.owedToMe).toList()
      ..sort((a, b) => (a.leftMinor - top.amountMinor).abs().compareTo((b.leftMinor - top.amountMinor).abs()));
    final behind = (list.length - 1).clamp(0, 2);
    final reduce = context.reduceMotion;

    // what a swipe does, and what the card says while it is pulled
    Future<void> right() async {
      if (top.credit) {
        await _set(top, {
          'counted': true,
          if (sugg.isNotEmpty && top.categoryId == null) 'categoryId': sugg.first.id,
        }, 'Counted as income');
      } else if (sugg.isNotEmpty) {
        await _file(top, sugg.first);
      }
    }

    Future<void> left() => top.credit ? _set(top, {'counted': false}, 'Not counted') : _notMine(top);
    final hint = _dx > 0
        ? (top.credit ? 'Counts as income' : (sugg.isEmpty ? '' : sugg.first.name))
        : (top.credit ? 'Don’t count' : 'Not mine');
    final hintTone = _dx > 0 ? l.c.success : l.c.danger;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.only(bottom: behind * 6.0),
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              for (var i = behind; i >= 1; i--)
                Positioned(
                  left: 10.0 * i,
                  right: 10.0 * i,
                  top: 12,
                  bottom: -6.0 * i,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: l.dark ? l.c.surface : l.c.raised,
                      borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
                      border: Border.all(color: l.c.line),
                    ),
                  ),
                ),
              AnimatedSwitcher(
                duration: reduce ? Duration.zero : OrvTokens.durationSlow,
                switchInCurve: springSmooth,
                transitionBuilder: (c, a) => FadeTransition(
                  opacity: a,
                  child: SlideTransition(
                    position: Tween(begin: const Offset(0, 0.08), end: Offset.zero).animate(a),
                    child: c,
                  ),
                ),
                layoutBuilder: (current, previous) => Stack(children: [?current]),
                child: GestureDetector(
                  key: ValueKey(top.id),
                  onHorizontalDragStart: (_) => setState(() => _dragging = true),
                  onHorizontalDragUpdate: (d) => setState(() => _dx += d.delta.dx),
                  onHorizontalDragEnd: (d) {
                    final w = context.size?.width ?? 360;
                    final go = _dx.abs() > w * 0.33 || d.primaryVelocity!.abs() > 900;
                    final toRight = (_dx == 0 ? d.primaryVelocity! : _dx) > 0;
                    setState(() {
                      _dragging = false;
                      if (!go || (toRight && !top.credit && sugg.isEmpty)) _dx = 0;
                    });
                    if (go && !(toRight && !top.credit && sugg.isEmpty)) unawaited(toRight ? right() : left());
                  },
                  child: AnimatedContainer(
                    duration: _dragging || reduce ? Duration.zero : OrvTokens.durationBase,
                    curve: springSmooth,
                    transform: Matrix4.translationValues(_dx, 0, 0)..rotateZ(_dx / 3000),
                    transformAlignment: Alignment.bottomCenter,
                    child: Stack(
                      children: [
                        _ReviewCard(
                          tx: top,
                          suggestions: sugg,
                          owed: owed,
                          onFile: (c) => _file(top, c),
                          onOther: () async {
                            await pickCategoryFor(context, ref, top);
                          },
                          onNotMine: () => _notMine(top),
                          onTransfer: () => _set(top, {'transfer': true, 'counted': false}, 'Marked as your transfer'),
                          onSplit: () => _split(top),
                          onIncome: () => _set(top, {
                            'counted': true,
                            if (sugg.isNotEmpty && top.categoryId == null) 'categoryId': sugg.first.id,
                          }, 'Counted as income'),
                          onRepaid: owed.isEmpty ? null : () => _repaid(top, owed),
                          onDontCount: () => _set(top, {'counted': false}, 'Not counted'),
                        ),
                        if (_dx.abs() > 8 && hint.isNotEmpty)
                          Positioned.fill(
                            child: IgnorePointer(
                              child: Opacity(
                                opacity: (_dx.abs() / 140).clamp(0, 1).toDouble(),
                                child: Container(
                                  alignment: _dx > 0 ? Alignment.centerLeft : Alignment.centerRight,
                                  padding: const EdgeInsets.symmetric(horizontal: 22),
                                  decoration: BoxDecoration(
                                    color: (l.dark ? l.c.raised : l.c.surface).withValues(alpha: 0.92),
                                    borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
                                    border: Border.all(color: hintTone, width: 1.5),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(_dx > 0 ? LucideIcons.check : LucideIcons.x, size: 20, color: hintTone),
                                      const SizedBox(width: 8),
                                      Text(hint, style: OrvText.heading(l).copyWith(color: hintTone)),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        if (list.length > 1)
          Align(
            alignment: Alignment.center,
            child: _Link(label: '${list.length - 1} more to check', onTap: widget.onMore),
          ),
      ],
    );
  }
}

class _ReviewCard extends ConsumerWidget {
  const _ReviewCard({
    required this.tx,
    required this.suggestions,
    required this.owed,
    required this.onFile,
    required this.onOther,
    required this.onNotMine,
    required this.onTransfer,
    required this.onSplit,
    required this.onIncome,
    required this.onRepaid,
    required this.onDontCount,
  });
  final TxItem tx;
  final List<CategoryItem> suggestions;
  final List<IouItem> owed;
  final ValueChanged<CategoryItem> onFile;
  final VoidCallback onOther;
  final VoidCallback onNotMine;
  final VoidCallback onTransfer;
  final VoidCallback onSplit;
  final VoidCallback onIncome;
  final VoidCallback? onRepaid;
  final VoidCallback onDontCount;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final acct = accounts.where((a) => a.id == tx.accountId).firstOrNull;
    final cat = cats.where((c) => c.id == tx.categoryId).firstOrNull;
    final name = tx.merchant.isNotEmpty ? tx.merchant : (tx.title.isNotEmpty ? tx.title : 'Unknown payee');
    final raw = tx.rawMerchant.isNotEmpty && tx.rawMerchant.toLowerCase() != name.toLowerCase() ? tx.rawMerchant : null;
    final now = ref.watch(clockProvider)();
    final when = DateUtils.isSameDay(tx.occurredAt, now)
        ? shortClock(context, tx.occurredAt)
        : '${loc.formatShortMonthDay(tx.occurredAt)}, ${shortClock(context, tx.occurredAt)}';

    Widget quiet(String label, IconData icon, VoidCallback onTap) => Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: OrvTokens.sizeTouch),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 14, color: l.c.text2),
              const SizedBox(width: 5),
              Text(label, style: OrvText.small(l).copyWith(fontWeight: FontWeight.w500)),
            ],
          ),
        ),
      ),
    );

    return Glass(
      level: GlassLevel.float,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              IconTile(
                icon: tx.credit ? LucideIcons.arrowDownLeft : (cat?.iconData ?? LucideIcons.store),
                colour: tx.credit ? l.c.success : labelColour(l, cat?.colour),
                size: OrvTokens.sizeMd,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: OrvText.heading(l)),
                    if (raw != null)
                      Text(
                        raw,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.caption(l).copyWith(color: l.c.text3, fontWeight: FontWeight.w400),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                '${tx.credit ? '+' : ''}${formatMoney(tx.amountMinor, currency: tx.currency)}',
                style: OrvText.title2(l).copyWith(color: tx.credit ? l.c.success : l.c.text),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Flexible(
                child: Text(
                  [if (acct != null) accountLabel(acct), when].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                ),
              ),
              if (capturedSources(tx).isNotEmpty) ...[const SizedBox(width: 10), SourceMarks(tx: tx, labels: true)],
            ],
          ),
          const SizedBox(height: 12),
          if (!tx.credit)
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final (i, c) in suggestions.indexed)
                  FactPill(
                    icon: c.iconData,
                    label: c.name,
                    tone: i == 0 ? l.accent : l.c.text2,
                    semanticLabel: 'File as ${c.name}',
                    onTap: () => onFile(c),
                  ),
                FactPill(
                  icon: LucideIcons.ellipsis,
                  label: 'Other',
                  set: false,
                  semanticLabel: 'Another category',
                  onTap: onOther,
                ),
              ],
            )
          else
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                FactPill(icon: LucideIcons.check, label: 'Counts as income', tone: l.c.success, onTap: onIncome),
                if (onRepaid != null)
                  FactPill(
                    icon: LucideIcons.handCoins,
                    label: owed.length == 1 ? 'Repaid by ${owed.single.person}' : 'Repaid by…',
                    tone: l.accent,
                    onTap: onRepaid!,
                  ),
                FactPill(icon: LucideIcons.x, label: 'Don’t count', set: false, onTap: onDontCount),
              ],
            ),
          const SizedBox(height: 4),
          if (!tx.credit)
            Row(
              children: [
                quiet('Not mine', LucideIcons.userX, onNotMine),
                const SizedBox(width: 18),
                quiet('My transfer', LucideIcons.arrowLeftRight, onTransfer),
                const SizedBox(width: 18),
                quiet('Split', LucideIcons.split, onSplit),
                const Spacer(),
                OrvIconButton(
                  icon: LucideIcons.pencil,
                  label: 'Open payment',
                  bare: true,
                  size: OrvTokens.sizeTouch,
                  onTap: () => openPayment(context, tx: tx),
                ),
              ],
            )
          else
            Align(
              alignment: Alignment.centerRight,
              child: OrvIconButton(
                icon: LucideIcons.pencil,
                label: 'Open payment',
                bare: true,
                size: OrvTokens.sizeTouch,
                onTap: () => openPayment(context, tx: tx),
              ),
            ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ upcoming

class _Upcoming extends ConsumerWidget {
  const _Upcoming({required this.now});
  final DateTime now;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final month = monthKey(now);
    final bills = ref.watch(billsProvider).value ?? const <BillItem>[];
    final recurring = ref.watch(recurringProvider).value ?? const <RecurringItem>[];
    final server = [
      for (final x in (ref.watch(moneyInsightsProvider(month)).value?['upcoming'] as List?) ?? const [])
        J.from(x as Map),
    ];
    String ymd(DateTime d) =>
        '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    final today = ymd(now);
    final end = ymd(now.add(const Duration(days: 14)));
    // the server's list (bills, repeating, subscriptions), with this phone's bills as they are now
    final items = <J>[
      for (final u in server)
        if (u['kind'] != 'bill' || bills.any((b) => b.id == u['id'] && b.due)) u,
      for (final b in bills)
        if (b.due && b.dueDate.compareTo(end) <= 0 && !server.any((u) => u['id'] == b.id))
          {
            'date': b.dueDate,
            'title': b.title,
            'amountMinor': b.amountMinor,
            'kind': 'bill',
            'id': b.id,
            'overdue': b.dueDate.compareTo(today) < 0,
          },
    ]..sort((a, b) => (a['date'] as String).compareTo(b['date'] as String));
    if (items.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          GroupHeader(title: 'Upcoming · 14 days', icon: LucideIcons.calendarClock),
          SizedBox(
            height: 92,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              clipBehavior: Clip.none,
              itemCount: items.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, i) {
                final u = items[i];
                final overdue = u['overdue'] == true;
                final d = DateTime.parse(u['date'] as String);
                final dayLabel = overdue
                    ? 'Overdue'
                    : (u['date'] == today
                          ? 'Today'
                          : '${const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d.weekday - 1]} ${loc.formatShortMonthDay(d)}');
                final kind = u['kind'] as String;
                return Semantics(
                  container: true,
                  button: true,
                  label: '${u['title']}, ${formatMoney((u['amountMinor'] as num).toInt())}, $dayLabel',
                  excludeSemantics: true,
                  child: GestureDetector(
                    onTap: () {
                      HapticFeedback.selectionClick();
                      if (kind == 'bill') {
                        final b = bills.where((b) => b.id == u['id']).firstOrNull;
                        if (b != null) unawaited(openBill(context, bill: b));
                      } else if (kind == 'repeating') {
                        final r = recurring.where((r) => r.id == u['id']).firstOrNull;
                        if (r != null) unawaited(showAddTransaction(context, recurring: r));
                      }
                    },
                    child: Glass(
                      radius: OrvTokens.radiusMd,
                      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                      child: SizedBox(
                        width: 128,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Row(
                              children: [
                                Icon(
                                  switch (kind) {
                                    'bill' => LucideIcons.receipt,
                                    'repeating' => LucideIcons.repeat,
                                    _ => LucideIcons.refreshCw,
                                  },
                                  size: 12,
                                  color: overdue ? l.c.warning : l.c.text3,
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  dayLabel,
                                  style: OrvText.caption(l).copyWith(
                                    color: overdue ? l.c.warning : l.c.text2,
                                    fontWeight: overdue ? FontWeight.w600 : FontWeight.w500,
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              u['title'] as String,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, height: 1.25),
                            ),
                            Text(
                              formatMoney((u['amountMinor'] as num).toInt()),
                              style: OrvText.small(l).copyWith(color: l.c.text),
                            ),
                          ],
                        ),
                      ),
                    ),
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

// ------------------------------------------------------------------ insights

class _Insights extends ConsumerWidget {
  const _Insights({required this.month});
  final String month;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(moneyInsightsProvider(month)).value;
    // insights are extra: offline or an older server, the screen works without them
    final cards = [
      for (final c in (data?['cards'] as List?) ?? const [])
        if (!const {'pace', 'safe'}.contains((c as Map)['kind'])) J.from(c),
    ];
    if (cards.isEmpty) return const SizedBox.shrink();
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          GroupHeader(title: 'Worth a look', icon: LucideIcons.sparkles, count: cards.length),
          SizedBox(
            height: 104,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              clipBehavior: Clip.none,
              itemCount: cards.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, i) => SizedBox(
                width: 236,
                child: InsightCard(
                  card: cards[i],
                  onOpenTx: (id) {
                    final t = txs.where((t) => t.id == id).firstOrNull;
                    if (t != null) unawaited(openPayment(context, tx: t));
                  },
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ where it went

class _WhereItWent extends ConsumerStatefulWidget {
  const _WhereItWent({required this.month, required this.onSearch});
  final String month;
  final ValueChanged<String> onSearch;
  @override
  ConsumerState<_WhereItWent> createState() => _WhereItWentState();
}

class _WhereItWentState extends ConsumerState<_WhereItWent> {
  bool _all = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final budgets = ref.watch(budgetsProvider).value ?? const <BudgetItem>[];
    final s = summarise(txs, widget.month);
    if (s.spent <= 0) return const SizedBox.shrink();
    final progress = {
      for (final p in budgetProgress(budgets, txs, widget.month))
        if (p.budget.categoryId != null) p.budget.categoryId: p,
    };
    CategoryItem? cat(String? id) => cats.where((c) => c.id == id).firstOrNull;
    final top = s.byCategory.take(5).toList();
    final rest = s.byCategory.skip(5).fold(0, (a, e) => a + e.$2);
    final shown = _all ? s.byCategory : top;
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          GroupHeader(
            title: 'Where it went',
            icon: LucideIcons.chartPie,
            trailing: s.byCategory.length > 5
                ? _Link(label: _all ? 'Top five' : 'All categories', onTap: () => setState(() => _all = !_all))
                : null,
          ),
          Glass(
            padding: const EdgeInsets.fromLTRB(14, 14, 10, 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.only(right: 4),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                    child: SizedBox(
                      height: 10,
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final (i, (id, minor)) in top.indexed) ...[
                            if (i > 0) SizedBox(width: 2, child: ColoredBox(color: l.c.surface)),
                            Expanded(
                              flex: (minor * 1000 ~/ s.spent).clamp(1, 1000),
                              child: ColoredBox(color: labelColour(l, cat(id)?.colour)),
                            ),
                          ],
                          if (rest > 0) ...[
                            SizedBox(width: 2, child: ColoredBox(color: l.c.surface)),
                            Expanded(
                              flex: (rest * 1000 ~/ s.spent).clamp(1, 1000),
                              child: ColoredBox(color: l.c.track),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                for (final (id, minor) in shown)
                  InkWell(
                    borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
                    onTap: cat(id) == null ? null : () => widget.onSearch(cat(id)!.name),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                      child: Row(
                        children: [
                          IconTile(
                            icon: cat(id)?.iconData ?? LucideIcons.circleDashed,
                            colour: labelColour(l, cat(id)?.colour),
                            size: OrvTokens.sizeSm,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              cat(id)?.name ?? 'No category',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w500),
                            ),
                          ),
                          Text('${(minor * 100 / s.spent).round()} %', style: OrvText.caption(l)),
                          const SizedBox(width: 10),
                          Text(formatMoney(minor), style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 22,
                            child: progress[id] == null
                                ? null
                                : BudgetRing(used: progress[id]!.used, budget: progress[id]!.budget.amountMinor),
                          ),
                        ],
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

// ------------------------------------------------------------------ people

class _PeopleRow extends ConsumerWidget {
  const _PeopleRow({required this.onTap});
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final people = peopleBalances(ref.watch(iousProvider).value ?? const <IouItem>[]);
    if (people.isEmpty) return const SizedBox.shrink();
    final words = [
      for (final p in people.take(2))
        p.netMinor > 0
            ? '${p.person} owes you ${formatMoney(p.netMinor)}'
            : 'you owe ${p.person} ${formatMoney(-p.netMinor)}',
    ];
    final more = people.length - 2;
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Semantics(
        container: true,
        button: true,
        label: 'People: ${words.join(', ')}',
        excludeSemantics: true,
        child: GestureDetector(
          onTap: onTap,
          child: Glass(
            padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
            child: Row(
              children: [
                IconTile(icon: LucideIcons.handCoins, size: OrvTokens.sizeSm),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    '${words.join(' · ')}${more > 0 ? ' · +$more' : ''}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.callout(l),
                  ),
                ),
                Icon(LucideIcons.chevronRight, size: 16, color: l.c.text3),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
