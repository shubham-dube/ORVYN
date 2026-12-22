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
import '../money/spend_date.dart';
import 'money_activity.dart';
import 'money_card_share.dart' show AskReviewSheet;
import 'money_manage.dart';
import 'money_overview.dart';
import 'money_plans.dart';
import 'money_ui.dart';
import 'sheets.dart';

/// The views of Money, remembered under [moneyViewKey] (spec 0027 §E).
const moneyViewKey = 'orvyn.money.view';
const moneyViews = ['overview', 'activity', 'plans'];
String readMoneyView(String? v) => moneyViews.contains(v) ? v! : 'overview';

/// Money (spec 0003, v2 in 0027): a sticky header with the month, search and add; Overview · Activity · Plans.
class MoneyScreen extends ConsumerStatefulWidget {
  const MoneyScreen({super.key, this.ask});

  /// a card link's ask to review, from its push
  final String? ask;
  @override
  ConsumerState<MoneyScreen> createState() => _MoneyScreenState();
}

class _MoneyScreenState extends ConsumerState<MoneyScreen> {
  late String _month = monthKey(ref.read(clockProvider)());
  String _view = 'overview';
  bool _viewTouched = false;
  ActivityChip _chip = 'all';
  bool _scrolled = false;
  final _search = TextEditingController();
  final _searchFocus = FocusNode();
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    unawaited(ref.read(moneyActionsProvider).ensureSetup());
    _review(widget.ask);
    ref.read(storeProvider).read(moneyViewKey).then((v) {
      if (mounted && v != null && !_viewTouched) setState(() => _view = readMoneyView(v));
    });
  }

  @override
  void didUpdateWidget(MoneyScreen old) {
    super.didUpdateWidget(old);
    if (widget.ask != old.ask) _review(widget.ask);
  }

  void _review(String? ask) {
    if (ask == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(showGlassSheet<void>(context, (_) => AskReviewSheet(askId: ask)));
    });
  }

  @override
  void dispose() {
    _search.dispose();
    _searchFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _setView(String v) {
    _viewTouched = true;
    if (_scroll.hasClients) _scroll.jumpTo(0);
    setState(() => _view = v);
    ref.read(storeProvider).write(moneyViewKey, v);
  }

  void _activity({ActivityChip chip = 'all', String? search, bool focus = false}) {
    _chip = chip;
    if (search != null) _search.text = search;
    _setView('activity');
    if (focus) WidgetsBinding.instance.addPostFrameCallback((_) => _searchFocus.requestFocus());
  }

  @override
  Widget build(BuildContext context) {
    final now = ref.watch(clockProvider)();
    final thisMonth = monthKey(now);
    final bottom = MediaQuery.paddingOf(context).bottom;
    return OrvModule(
      module: 'money',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          return Column(
            children: [
              _Header(
                month: _month,
                thisMonth: thisMonth,
                view: _view,
                scrolled: _scrolled,
                onMonth: (m) => setState(() => _month = m),
                onView: _setView,
                onSearch: () => _activity(chip: _chip, focus: true),
                onAdd: () => showGlassSheet<void>(context, (ctx) => _AddSheet(onDone: () => Navigator.of(ctx).pop())),
              ),
              Expanded(
                child: NotificationListener<ScrollNotification>(
                  onNotification: (n) {
                    final s = n.metrics.pixels > 4;
                    if (n.depth == 0 && s != _scrolled) setState(() => _scrolled = s);
                    return false;
                  },
                  child: RefreshIndicator(
                    color: l.c.accentFill,
                    onRefresh: () async {
                      ref.invalidate(moneySettingsProvider);
                      await ref.read(syncProvider).sync().catchError((Object _) {});
                    },
                    child: ListView(
                      controller: _scroll,
                      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                      padding: EdgeInsets.fromLTRB(16, 4, 16, bottom + 120),
                      children: [
                        switch (_view) {
                          'activity' => MoneyActivity(
                            month: _month,
                            search: _search,
                            searchFocus: _searchFocus,
                            chip: _chip,
                            onChip: (c) => setState(() => _chip = c),
                          ),
                          'plans' => MoneyPlans(month: _month),
                          _ => MoneyOverview(
                            month: _month,
                            onActivity: (c) => _activity(chip: c, search: ''),
                            onPlans: () => _setView('plans'),
                            onSearch: (q) => _activity(search: q),
                          ),
                        },
                      ],
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

/// The sticky header: the month (tap for any month), the title, search and add; the views under it.
class _Header extends StatelessWidget {
  const _Header({
    required this.month,
    required this.thisMonth,
    required this.view,
    required this.scrolled,
    required this.onMonth,
    required this.onView,
    required this.onSearch,
    required this.onAdd,
  });
  final String month;
  final String thisMonth;
  final String view;
  final bool scrolled;
  final ValueChanged<String> onMonth;
  final ValueChanged<String> onView;
  final VoidCallback onSearch;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final top = MediaQuery.paddingOf(context).top;
    final atNow = month == thisMonth;
    return AnimatedContainer(
      duration: OrvTokens.durationBase,
      padding: EdgeInsets.fromLTRB(16, (top + 12).clamp(52, 120).toDouble(), 16, 10),
      decoration: BoxDecoration(
        color: l.c.bg,
        border: Border(bottom: BorderSide(color: scrolled ? l.c.line : l.c.bg)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      container: true,
                      button: true,
                      label: 'Month: ${loc.formatMonthYear(DateTime.parse('$month-01'))}. Pick a month',
                      excludeSemantics: true,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () async {
                          unawaited(HapticFeedback.selectionClick());
                          final m = await pickMonth(context, month: month, thisMonth: thisMonth);
                          if (m != null) onMonth(m);
                        },
                        onHorizontalDragEnd: (d) {
                          final v = d.primaryVelocity ?? 0;
                          if (v > 300) onMonth(shiftMonth(month, -1));
                          if (v < -300 && !atNow) onMonth(shiftMonth(month, 1));
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                loc.formatMonthYear(DateTime.parse('$month-01')),
                                style: OrvText.small(l)
                                    .copyWith(fontWeight: FontWeight.w500, color: atNow ? l.c.text2 : l.accent),
                              ),
                              const SizedBox(width: 2),
                              Icon(LucideIcons.chevronDown, size: 14, color: atNow ? l.c.text2 : l.accent),
                              if (!atNow) ...[
                                const SizedBox(width: 8),
                                GestureDetector(
                                  onTap: () => onMonth(thisMonth),
                                  child: Text(
                                    'Back to now',
                                    style: OrvText.caption(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    ),
                    Semantics(header: true, child: Text('Money', style: OrvText.title(l))),
                  ],
                ),
              ),
              OrvIconButton(icon: LucideIcons.search, label: 'Search payments', onTap: onSearch),
              const SizedBox(width: 8),
              OrvIconButton(
                key: const Key('money-open-quick'),
                icon: LucideIcons.plus,
                label: 'Add a payment',
                onTap: onAdd,
              ),
            ],
          ),
          const SizedBox(height: 12),
          Segmented<String>(
            value: view,
            expand: true,
            options: const [('overview', 'Overview', null), ('activity', 'Activity', null), ('plans', 'Plans', null)],
            onChanged: onView,
          ),
        ],
      ),
    );
  }
}

/// Add: type it ("240 lunch at swiggy yesterday"), or the full form; or a bill.
class _AddSheet extends StatelessWidget {
  const _AddSheet({required this.onDone});
  final VoidCallback onDone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SheetHead(title: 'Add'),
          _QuickEntry(onAdded: onDone),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OrvButton(
                  label: 'Money in',
                  icon: LucideIcons.arrowDownLeft,
                  variant: ButtonVariant.secondary,
                  expand: true,
                  onPressed: () {
                    onDone();
                    unawaited(showAddTransaction(context, seed: const {'credit': true}));
                  },
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OrvButton(
                  label: 'A bill',
                  icon: LucideIcons.receipt,
                  variant: ButtonVariant.secondary,
                  expand: true,
                  onPressed: () {
                    onDone();
                    unawaited(openBill(context));
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            'Typed entries are understood as you go: the amount, who, the category and the day.',
            textAlign: TextAlign.center,
            style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
          ),
        ],
      ),
    );
  }
}

String? _dayLabel(String? date, DateTime now) {
  if (date == null) return null;
  final today = ymdString(todayOn(now));
  if (date == today) return null;
  if (date == ymdString(addDays(todayOn(now), -1))) return 'yesterday';
  final d = DateTime.parse(date);
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${d.day} ${m[d.month - 1]}';
}

/// Your own history first (how you filed this merchant before), then what the words say ("lunch" → food).
CategoryItem? _categoryFor(
  ({String merchant, String? category}) p,
  List<CategoryItem> cats,
  Map<String, MerchantProfile> profiles,
) {
  final known = profiles[merchantKey(p.merchant)]?.categoryId;
  return cats.where((c) => c.id == known).firstOrNull ??
      cats.where((c) => c.slug != null && c.slug == p.category).firstOrNull;
}

class _QuickEntry extends ConsumerStatefulWidget {
  const _QuickEntry({this.onAdded});

  /// after a typed entry is saved (the add sheet closes)
  final VoidCallback? onAdded;
  @override
  ConsumerState<_QuickEntry> createState() => _QuickEntryState();
}

class _QuickEntryState extends ConsumerState<_QuickEntry> {
  final _c = TextEditingController();
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _c.dispose();
    _focus.dispose();
    super.dispose();
  }

  Future<void> _add() async {
    final now = ref.read(clockProvider)();
    final p = parseSpend(_c.text, now: now);
    if (p == null) return;
    final cats = ref.read(categoriesProvider).value ?? const <CategoryItem>[];
    final category = _categoryFor(
      (merchant: p.merchant, category: p.category),
      cats,
      ref.read(merchantProfilesProvider),
    );
    final toaster = Toaster.of(context);
    unawaited(HapticFeedback.lightImpact());
    await ref.read(moneyActionsProvider).add({
      'amountMinor': p.amountMinor,
      'direction': p.direction,
      'merchant': p.merchant,
      'title': quickTitle(p.note, p.merchant),
      'categoryId': category?.id,
      'occurredAt': occurredAtFor(date: p.date, time: p.time, now: now).toUtc().toIso8601String(),
    });
    _c.clear();
    setState(() {});
    widget.onAdded?.call();
    final day = _dayLabel(p.date, now);
    toaster.show(
      '${p.direction == 'credit' ? 'Received' : 'Spent'} ${formatMoney(p.amountMinor)}${day == null ? '' : ' · $day'}',
      tone: ToastTone.success,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final empty = _c.text.trim().isEmpty;
    final p = empty ? null : parseSpend(_c.text, now: now);
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final category = p == null
        ? null
        : _categoryFor((merchant: p.merchant, category: p.category), cats, ref.watch(merchantProfilesProvider));
    final day = p == null ? null : _dayLabel(p.date, now);
    Widget chip(IconData i, String text, {Color? tone}) => Container(
      height: 28,
      padding: const EdgeInsets.symmetric(horizontal: 9),
      decoration: BoxDecoration(
        color: (tone ?? l.accent).withValues(alpha: l.dark ? 0.18 : 0.10),
        borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
        border: Border.all(color: (tone ?? l.accent).withValues(alpha: 0.35)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(i, size: 13, color: tone ?? l.accent),
          const SizedBox(width: 5),
          Text(
            text,
            style: OrvText.muted(l)
                .copyWith(fontSize: 12.5, fontWeight: FontWeight.w600, color: l.dark ? l.c.text : (tone ?? l.accent)),
          ),
        ],
      ),
    );
    return AnimatedContainer(
      duration: OrvTokens.durationBase,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
        boxShadow: _focus.hasFocus ? [BoxShadow(color: l.c.ring, spreadRadius: 3.5)] : const [],
      ),
      child: Stack(
        children: [
          Glass(
            level: GlassLevel.float,
            padding: EdgeInsets.fromLTRB(14, 2, 6, p == null ? 2 : 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    AnimatedSwitcher(
                      duration: OrvTokens.durationFast,
                      child: Icon(
                        empty ? LucideIcons.plus : LucideIcons.sparkles,
                        key: ValueKey(empty),
                        color: l.accent,
                        size: 20,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        key: const Key('money-add'),
                        controller: _c,
                        focusNode: _focus,
                        autofocus: true,
                        onChanged: (_) => setState(() {}),
                        onSubmitted: (_) => _add(),
                        textInputAction: TextInputAction.done,
                        style: OrvText.body(l).copyWith(fontSize: 16),
                        decoration: bareInput(
                          l,
                          hint: 'Add… “240 lunch at swiggy yesterday”',
                          padding: const EdgeInsets.symmetric(vertical: 14),
                        ),
                      ),
                    ),
                    IconButton(
                      key: const Key('money-open-add'),
                      tooltip: 'Add with details',
                      visualDensity: VisualDensity.compact,
                      icon: Icon(LucideIcons.maximize2, size: 18, color: empty ? l.c.text3 : l.c.text2),
                      onPressed: () {
                        widget.onAdded?.call();
                        unawaited(showAddTransaction(context));
                      },
                    ),
                    AnimatedSwitcher(
                      duration: OrvTokens.durationFast,
                      transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
                      child: empty
                          ? const SizedBox(width: 4, key: ValueKey('none'))
                          : Semantics(
                              key: const ValueKey('add'),
                              container: true,
                              button: true,
                              label: 'Add',
                              child: GestureDetector(
                                onTap: p == null ? null : _add,
                                child: AnimatedOpacity(
                                  duration: OrvTokens.durationFast,
                                  opacity: p == null ? 0.4 : 1,
                                  child: Container(
                                    width: 36,
                                    height: 36,
                                    margin: const EdgeInsets.only(left: 2, right: 4),
                                    decoration: BoxDecoration(color: l.c.accentFill, shape: BoxShape.circle),
                                    child: Icon(LucideIcons.arrowUp, size: 18, color: l.c.onAccent),
                                  ),
                                ),
                              ),
                            ),
                    ),
                  ],
                ),
                if (p != null)
                  Padding(
                    padding: const EdgeInsets.only(left: 28),
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        chip(
                          p.direction == 'credit' ? LucideIcons.arrowDownLeft : LucideIcons.arrowUpRight,
                          '${p.direction == 'credit' ? '+' : ''}${formatMoney(p.amountMinor)}',
                          tone: p.direction == 'credit' ? l.c.success : null,
                        ),
                        if (p.merchant.isNotEmpty) chip(LucideIcons.store, p.merchant),
                        if (category != null) chip(category.iconData, category.name),
                        if (day != null) chip(LucideIcons.calendar, day),
                        if (p.time != null) chip(LucideIcons.clock, p.time!),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          Positioned.fill(
            child: IgnorePointer(
              child: AnimatedContainer(
                duration: OrvTokens.durationBase,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
                  border: Border.all(color: _focus.hasFocus ? l.accent : Colors.transparent, width: 1.2),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The title a typed entry gets: what it was for ("Lunch"), not a repeat of the merchant ("uber").
String quickTitle(String note, String merchant) {
  final n = note.trim();
  if (n.isEmpty || n.toLowerCase() == merchant.trim().toLowerCase()) return '';
  return n[0].toUpperCase() + n.substring(1);
}
