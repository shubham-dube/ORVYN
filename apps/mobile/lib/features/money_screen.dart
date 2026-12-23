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
import 'money_card_share.dart' show openAsk;
import 'money_manage.dart';
import 'money_cards_page.dart';
import 'money_history_page.dart';
import 'money_import.dart';
import 'money_kit.dart';
import 'money_check_page.dart' show openCheckBalances;
import 'money_now_page.dart';
import 'money_accounts_page.dart';
import 'money_spending_page.dart';
import 'money_spending.dart';
import 'money_ui.dart';
import 'sheets.dart';

/// The views of Money, remembered under [moneyViewKey] (spec 0034 §3): five pills that scroll sideways on a narrow phone.
const moneyViewKey = 'orvyn.money.view';
const moneyViews = ['now', 'spending', 'accounts', 'cards', 'history'];

/// What an older app saved: Overview is Now, Activity is Spending, Plans is Accounts.
const _oldViews = {'overview': 'now', 'activity': 'spending', 'plans': 'accounts'};
String readMoneyView(String? v) => moneyViews.contains(v) ? v! : (_oldViews[v] ?? 'now');

/// Money (spec 0003, 0027, 0034): a sticky header with the month, search and add; Now · Spending · Accounts.
class MoneyScreen extends ConsumerStatefulWidget {
  const MoneyScreen({super.key, this.ask});

  /// a card link's ask to review, from its push
  final String? ask;
  @override
  ConsumerState<MoneyScreen> createState() => _MoneyScreenState();
}

class _MoneyScreenState extends ConsumerState<MoneyScreen> {
  late String _month = monthKey(ref.read(clockProvider)());
  String _view = 'now';
  bool _viewTouched = false;
  ActivityChip _chip = 'all';
  bool _searching = false;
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
      if (mounted) unawaited(openAsk(context, ask));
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
    _searching = focus;
    if (search != null) _search.text = search;
    _setView('spending');
    if (focus) WidgetsBinding.instance.addPostFrameCallback((_) => _searchFocus.requestFocus());
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.paddingOf(context).bottom;
    return OrvModule(
      module: 'money',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          return Column(
            children: [
              _Header(
                view: _view,
                scrolled: _scrolled,
                onView: _setView,
                onCheck: () => openCheckBalances(context),
                onImport: () => openImport(context),
                onSearch: () => _activity(chip: _chip, focus: true),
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
                      padding: EdgeInsets.fromLTRB(14, 4, 14, bottom + 120),
                      children: [
                        switch (_view) {
                          'spending' => SpendingPage(
                            month: _month,
                            onMonth: (m) => setState(() => _month = m),
                            search: _search,
                            searchFocus: _searchFocus,
                            searching: _searching,
                            onAdd: () => showGlassSheet<void>(
                              context,
                              (ctx) => AddPaymentSheet(onDone: () => Navigator.of(ctx).pop()),
                            ),
                          ),
                          'accounts' => const AccountsPage(),
                          'cards' => const CardsPage(),
                          'history' => const HistoryPage(),
                          _ => NowPage(onView: _setView),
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

/// The sticky header (board PNow): Money, then Check balances, Import and Search; the five views as pills under it.
class _Header extends StatelessWidget {
  const _Header({
    required this.view,
    required this.scrolled,
    required this.onView,
    required this.onCheck,
    required this.onImport,
    required this.onSearch,
  });
  final String view;
  final bool scrolled;
  final ValueChanged<String> onView;
  final VoidCallback onCheck;
  final VoidCallback onImport;
  final VoidCallback onSearch;

  static const _names = {
    'now': 'Now',
    'spending': 'Spending',
    'accounts': 'Accounts',
    'cards': 'Cards',
    'history': 'History',
  };

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final top = MediaQuery.paddingOf(context).top;
    Widget icon(IconData i, String label, VoidCallback onTap, {Key? key}) => Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Press(
        key: key,
        onTap: onTap,
        child: SizedBox(width: 44, height: 44, child: Icon(i, size: 24, color: l.c.text)),
      ),
    );
    return AnimatedContainer(
      duration: OrvTokens.durationBase,
      padding: EdgeInsets.fromLTRB(0, (top + 8).clamp(44, 120).toDouble(), 0, 10),
      decoration: BoxDecoration(
        color: l.c.bg,
        border: Border(bottom: BorderSide(color: scrolled ? l.c.line : l.c.bg)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 10, 0),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      'Money',
                      style: OrvText.display(l)
                          .copyWith(fontSize: 30, fontWeight: FontWeight.w700, letterSpacing: -0.8),
                    ),
                  ),
                ),
                icon(LucideIcons.listChecks, 'Check balances', onCheck),
                icon(LucideIcons.fileDown, 'Import a statement', onImport),
                icon(LucideIcons.search, 'Search payments', onSearch, key: const Key('money-open-search')),
              ],
            ),
          ),
          const SizedBox(height: 12),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Row(
              children: [
                for (final v in moneyViews)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Semantics(
                      button: true,
                      selected: v == view,
                      label: _names[v],
                      excludeSemantics: true,
                      child: Press(
                        onTap: () => onView(v),
                        child: AnimatedContainer(
                          duration: OrvTokens.durationFast,
                          height: 44,
                          padding: const EdgeInsets.symmetric(horizontal: 18),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: v == view ? l.c.inverse : l.c.sunken,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Text(
                            _names[v]!,
                            style: OrvText.body(l).copyWith(
                              fontSize: 15.5,
                              fontWeight: FontWeight.w600,
                              color: v == view ? l.c.onInverse : l.c.text2,
                            ),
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

/// Add: type it ("240 lunch at swiggy yesterday"), or the full form.
class AddPaymentSheet extends StatelessWidget {
  const AddPaymentSheet({super.key, required this.onDone});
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
          OrvButton(
            label: 'Money in',
            icon: LucideIcons.arrowDownLeft,
            variant: ButtonVariant.secondary,
            expand: true,
            onPressed: () {
              onDone();
              unawaited(showAddTransaction(context, seed: const {'credit': true}));
            },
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
