import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/theme.dart';
import '../money/money.dart';
import '../money/search.dart';
import 'money_activity.dart' show accountShort, activityRows, capturedSources, sourceName;
import 'money_cards.dart' show cardsViewProvider, J;
import 'money_filters.dart' show BudgetSheet;
import 'money_file_ask.dart' show FileAsk, unfiledPayments;
import 'money_kit.dart';
import 'money_ui.dart' show CategoryLook, pickMonth;
import 'payment_sheet.dart' show openPayment;
import 'sheets.dart' show showGlassSheet;
import 'today_kit.dart' show PickOption, pickOne;

/// Spending (board PSpending): what went out this month against the last, what came in and the cost of debt kept
/// apart; where it went, by category against its budget; and the payments, by day. Search from the header finds any
/// payment of any month.

const _monthsLong = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
String _monthName(String m) => _monthsLong[int.parse(m.substring(5, 7)) - 1];
String _prevMonth(String m) {
  final d = DateTime(int.parse(m.substring(0, 4)), int.parse(m.substring(5, 7)) - 1);
  return monthKey(d);
}

const _views = {'counted': 'Counted', 'moved': 'Doesn’t count', 'all': 'All'};

class SpendingPage extends ConsumerStatefulWidget {
  const SpendingPage({
    super.key,
    required this.month,
    required this.onMonth,
    required this.search,
    required this.searchFocus,
    this.searching = false,
    required this.onAdd,
  });
  final String month;
  final ValueChanged<String> onMonth;
  final TextEditingController search;
  final FocusNode searchFocus;

  /// search was asked for from the header: the field shows, focused
  final bool searching;

  /// the quick add: type it ("240 lunch at swiggy yesterday"), or the full form
  final VoidCallback onAdd;
  @override
  ConsumerState<SpendingPage> createState() => _SpendingPageState();
}

class _SpendingPageState extends ConsumerState<SpendingPage> {
  bool _toCheck = false;

  /// what is listed: only what counts, until asked otherwise (spec 0037 §5)
  String _view = 'counted';
  int _shown = 30;

  @override
  void initState() {
    super.initState();
    widget.search.addListener(_changed);
  }

  @override
  void dispose() {
    widget.search.removeListener(_changed);
    super.dispose();
  }

  void _changed() => setState(() => _shown = 30);

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final thisMonth = monthKey(now);
    final month = widget.month;
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final budgets = ref.watch(budgetsProvider).value ?? const <BudgetItem>[];
    final rules = ref.watch(spendRulesProvider);
    final cards = ref.watch(cardsViewProvider).value;
    final s = summarise(txs, month, refundCats: rules.refundCats, cardIds: rules.cardIds);
    // last month, to the same day when this is the month we're in: a fair comparison
    final prev = _prevMonth(month);
    final upTo = month == thisMonth ? now.day : 31;
    final before = summarise(
      [
        for (final t in txs)
          if (monthKey(t.occurredAt) != prev || t.occurredAt.day <= upTo) t,
      ],
      prev,
      refundCats: rules.refundCats,
      cardIds: rules.cardIds,
    ).spent;
    final change = before > 0 ? ((s.spent - before) * 100 / before).round() : null;
    final cost = [
      for (final c in (cards?['costs'] as List?) ?? const [])
        if ((c as J)['month'] == month) ((c['costMinor'] as num?) ?? 0).toInt(),
    ].fold(0, (a, b) => a + b);

    // budgets in force this month, by category; null is the whole month
    final live = <String?, BudgetItem>{};
    for (final b in [
      ...budgets.where((b) => !b.archived && b.from.compareTo(month) <= 0),
    ]..sort((a, b) => a.from.compareTo(b.from))) {
      live[b.categoryId] = b;
    }
    final top = s.byCategory.take(6).toList();
    final rest = s.byCategory.skip(6).fold(0, (a, c) => a + c.$2);
    final most = s.byCategory.isEmpty ? 1 : s.byCategory.first.$2;
    final overs = [
      for (final c in top)
        if (live[c.$1] case final b? when c.$2 > b.amountMinor)
          '${cats.where((x) => x.id == c.$1).firstOrNull?.name ?? 'No category'} ${rupees(c.$2 - b.amountMinor)} over',
    ];

    void budget({String? categoryId, bool overall = false}) => showGlassSheet<void>(
      context,
      (_) => BudgetSheet(cats: cats, budgets: budgets, categoryId: categoryId, overall: overall),
    );

    // payments: the month, or what the search asks for ("swiggy", ">500", "food dec", "from mail")
    final q = widget.search.text.trim().toLowerCase();
    final query = parseMoneyQuery(widget.search.text, MoneyQueryContext.of(now, cats, accounts));
    final found = activityRows(txs: txs, query: query, chip: _toCheck ? 'check' : _view, month: month);
    final list = found.list;
    var out = 0, inn = 0;
    for (final t in list) {
      if (t.ignored && t.refundOf == null) continue;
      t.credit ? inn += t.amountMinor : out += t.amountMinor;
    }
    final toCheck = txs.where((t) => monthKey(t.occurredAt) == month && !t.reviewed).length;
    final unfiled = unfiledPayments(txs).length;
    final shown = list.take(_shown).toList();
    final today = DateTime(now.year, now.month, now.day);
    String dayTitle(DateTime d) {
      final x = DateTime(d.year, d.month, d.day);
      final n = today.difference(x).inDays;
      if (n == 0) return 'Today';
      if (n == 1) return 'Yesterday';
      if (n < 7) return _week[x.weekday - 1];
      return '${x.day} ${_months[x.month - 1]}${x.year != now.year ? ' ${x.year}' : ''}';
    }

    final days = <String, List<TxItem>>{};
    for (final t in shown) {
      (days[dayTitle(t.occurredAt)] ??= []).add(t);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Panel(
          label: 'Spent in ${_monthName(month)}',
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Semantics(
                        button: true,
                        label: 'Spent in ${_monthName(month)}. Pick a month',
                        excludeSemantics: true,
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () async {
                            unawaited(HapticFeedback.selectionClick());
                            final m = await pickMonth(context, month: month, thisMonth: thisMonth);
                            if (m != null) widget.onMonth(m);
                          },
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Flexible(
                                child: Text(
                                  'Spent in ${_monthName(month)}${month.substring(0, 4) != thisMonth.substring(0, 4) ? ' ${month.substring(0, 4)}' : ''}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: OrvText.small(l).copyWith(fontSize: 12.5),
                                ),
                              ),
                              const SizedBox(width: 3),
                              Icon(LucideIcons.chevronDown, size: 13, color: l.c.text2),
                            ],
                          ),
                        ),
                      ),
                      Semantics(
                        label:
                            '${month == thisMonth ? 'Spent this month' : 'Spent in ${_monthName(month)}'}: ${money(s.spent)}',
                        excludeSemantics: true,
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            money(s.spent),
                            style: OrvText.display(l)
                                .copyWith(fontSize: 32, fontWeight: FontWeight.w600, letterSpacing: -0.9),
                          ),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          if (change != null)
                            MPill(
                              '${change.abs()}% against ${_monthName(prev).substring(0, 3)}',
                              tone: change <= 0 ? 'success' : 'warning',
                              icon: change <= 0 ? LucideIcons.arrowDown : LucideIcons.arrowUp,
                            ),
                          if (unfiled == 0 && month == thisMonth) const MPill('All filed', icon: LucideIcons.check),
                          if (month != thisMonth)
                            GestureDetector(
                              onTap: () => widget.onMonth(thisMonth),
                              child: const MPill('Back to now', tone: 'accent'),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                Container(
                  margin: const EdgeInsets.only(left: 12),
                  padding: const EdgeInsets.only(left: 12),
                  decoration: BoxDecoration(
                    border: Border(left: BorderSide(color: l.c.line)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Figure(label: 'Came in', value: money(s.earned), size: 15),
                      const SizedBox(height: 8),
                      Figure(label: 'Cost of debt', value: money(cost), size: 15),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        if (month == thisMonth) const FileAsk(),
        Panel(
          title: 'Where it went',
          aside: MButton('Budgets', height: 40, onTap: () => budget(overall: !live.containsKey(null))),
          child: Column(
            children: [
              if (top.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text('Nothing spent this month yet.', style: OrvText.small(l)),
                ),
              for (final (i, c) in top.indexed)
                () {
                  final cat = cats.where((x) => x.id == c.$1).firstOrNull;
                  final b = live[c.$1];
                  final over = b != null && c.$2 > b.amountMinor;
                  final note = b == null
                      ? 'no budget'
                      : c.$2 == b.amountMinor
                      ? 'at budget'
                      : over
                      ? '${rupees(c.$2 - b.amountMinor)} over budget'
                      : '${rupees(b.amountMinor - c.$2)} left';
                  final share = b != null ? (c.$2 / b.amountMinor) : (c.$2 / most);
                  return _CatRow(
                    first: i == 0,
                    icon: cat?.iconData ?? LucideIcons.circleDot,
                    name: cat?.name ?? 'No category',
                    note: note,
                    noteColour: over ? l.c.warning : null,
                    share: share.clamp(0, 1).toDouble(),
                    value: money(c.$2),
                    onTap: () => budget(categoryId: c.$1),
                  );
                }(),
              if (rest > 0)
                _CatRow(
                  icon: LucideIcons.ellipsis,
                  name: 'Everything else',
                  share: (rest / most).clamp(0, 1).toDouble(),
                  value: money(rest),
                ),
              // the bars only turn amber; the words say by how much (board PSpending)
              if (overs.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(LucideIcons.triangleAlert, size: 15, color: l.c.warning),
                      const SizedBox(width: 6),
                      Expanded(child: Text(overs.join(' · '), style: OrvText.small(l).copyWith(fontSize: 12.5))),
                    ],
                  ),
                ),
            ],
          ),
        ),
        Panel(
          title: q.isNotEmpty ? 'Found' : 'Payments',
          aside: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (!_toCheck && q.isEmpty) ...[
                Semantics(
                  button: true,
                  label: 'Show payments: ${_views[_view]}',
                  excludeSemantics: true,
                  child: Press(
                    key: const Key('money-view'),
                    onTap: () async {
                      final v = await pickOne<String>(context, 'Show payments', [
                        for (final e in _views.entries) PickOption(e.key, e.value, selected: e.key == _view),
                      ]);
                      if (v != null && mounted) setState(() => _view = v);
                    },
                    child: Container(
                      height: 32,
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: l.c.lineStrong),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            _views[_view]!,
                            style: OrvText.body(l).copyWith(fontSize: 13, fontWeight: FontWeight.w500),
                          ),
                          const SizedBox(width: 4),
                          Icon(LucideIcons.chevronDown, size: 14, color: l.c.text2),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
              ],
              if (toCheck > 0 || _toCheck) ...[
                Semantics(
                  button: true,
                  selected: _toCheck,
                  label: _toCheck ? 'Show every payment' : '$toCheck to check',
                  excludeSemantics: true,
                  child: Press(
                    onTap: () => setState(() => _toCheck = !_toCheck),
                    child: Container(
                      height: 32,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: _toCheck ? l.c.accentFill : l.c.accentSoft,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        _toCheck ? 'All payments' : '$toCheck to check',
                        style: OrvText.body(l).copyWith(
                          fontSize: 13,
                          fontWeight: FontWeight.w500,
                          color: _toCheck ? l.c.onAccent : l.c.accentInk,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
              ],
              Semantics(
                button: true,
                label: 'Add a payment',
                excludeSemantics: true,
                child: Press(
                  key: const Key('money-open-quick'),
                  onTap: widget.onAdd,
                  child: Container(
                    width: 32,
                    height: 32,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: l.c.lineStrong),
                    ),
                    child: Icon(LucideIcons.plus, size: 17, color: l.c.text),
                  ),
                ),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (q.isNotEmpty || widget.searching || widget.searchFocus.hasFocus)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: TextField(
                    key: const Key('money-search'),
                    controller: widget.search,
                    focusNode: widget.searchFocus,
                    textInputAction: TextInputAction.search,
                    decoration: mField(l, hint: 'Swiggy, >500, food dec, from mail…').copyWith(
                      prefixIcon: const Icon(LucideIcons.search, size: 18),
                      suffixIcon: q.isEmpty
                          ? null
                          : IconButton(
                              tooltip: 'Clear the search',
                              icon: const Icon(LucideIcons.x, size: 18),
                              onPressed: widget.search.clear,
                            ),
                    ),
                  ),
                ),
              if (q.isNotEmpty || _toCheck)
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        [
                          '${list.length} found',
                          '${money(out)} spent',
                          if (inn > 0) '${money(inn)} came in',
                          if (found.allTime && query.month == null && query.from == null) 'all time',
                        ].join(' · '),
                        style: OrvText.small(l).copyWith(fontSize: 14),
                      ),
                    ),
                    TextButton(
                      onPressed: () => setState(() {
                        widget.search.clear();
                        _toCheck = false;
                      }),
                      child: const Text('Clear'),
                    ),
                  ],
                ),
              if (list.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Text(
                    q.isNotEmpty || _toCheck
                        ? 'Nothing matches. Clear a filter to see more.'
                        : (_view == 'counted' ? 'Nothing counted this month.' : 'No payments this month.'),
                    style: OrvText.small(l),
                  ),
                ),
              for (final e in days.entries) ...[
                Padding(
                  padding: const EdgeInsets.only(top: 8, bottom: 0),
                  child: Text(e.key, style: OrvText.small(l).copyWith(fontSize: 12.5, fontWeight: FontWeight.w500)),
                ),
                for (final (i, t) in e.value.indexed)
                  () {
                    final cat = cats.where((c) => c.id == t.categoryId).firstOrNull;
                    final acct = accounts.where((a) => a.id == t.accountId).firstOrNull;
                    final sources = capturedSources(t);
                    final what = t.transfer
                        ? 'Between my accounts'
                        : !t.counted && t.reviewed && t.refundOf == null
                        ? 'Doesn’t count'
                        : t.refundOf != null
                        ? 'Refund'
                        : (cat?.name ?? (t.credit ? 'Came in' : 'No category'));
                    final quiet = t.transfer || (!t.counted && t.refundOf == null && t.reviewed);
                    return MRow(
                      first: i == 0,
                      tile: Tile(
                        soft: t.reviewed ? 'neutral' : 'accent',
                        icon: t.transfer
                            ? LucideIcons.arrowLeftRight
                            : t.refundOf != null
                            ? LucideIcons.undo2
                            : (cat?.iconData ?? LucideIcons.circleDot),
                        size: 32,
                      ),
                      title: t.label.isNotEmpty ? t.label : what,
                      sub: [what, if (acct != null) accountShort(acct)].join(', '),
                      value: '${t.credit ? '+' : '−'}${money(t.amountMinor)}',
                      valueColour: quiet ? l.c.text3 : (t.credit ? l.c.success : null),
                      valueSub: !t.reviewed
                          ? 'to check'
                          : (sources.isEmpty ? null : sources.map(sourceName).join(', ').replaceFirst('sms', 'SMS')),
                      valueSubColour: !t.reviewed ? l.c.accentInk : null,
                      onTap: () => openPayment(context, tx: t),
                    );
                  }(),
              ],
              if (list.length > _shown) ...[
                const SizedBox(height: 10),
                MButton('Show more', onTap: () => setState(() => _shown += 40)),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _CatRow extends StatelessWidget {
  const _CatRow({
    required this.icon,
    required this.name,
    required this.share,
    required this.value,
    this.note,
    this.noteColour,
    this.first = false,
    this.onTap,
  });
  final IconData icon;
  final String name;
  final String? note;
  final Color? noteColour;
  final double share;
  final String value;
  final bool first;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    // one line a category, as Today's rows: icon, name, its bar, the amount (board PSpending)
    final row = Container(
      height: 36,
      decoration: BoxDecoration(
        border: first ? null : Border(top: BorderSide(color: l.c.line)),
      ),
      child: Row(
        children: [
          Icon(icon, size: 17, color: l.c.text2),
          const SizedBox(width: 10),
          SizedBox(
            width: 112,
            child: Text(
              name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: OrvText.body(l).copyWith(fontSize: 14, fontWeight: FontWeight.w500),
            ),
          ),
          Expanded(child: Track(height: 6, parts: [(share, noteColour != null ? l.c.warning : ink.mine)])),
          const SizedBox(width: 10),
          SizedBox(
            width: 70,
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: OrvText.body(
                l,
              ).copyWith(fontSize: 14, fontWeight: FontWeight.w600, fontFeatures: const [FontFeature.tabularFigures()]),
            ),
          ),
        ],
      ),
    );
    return Semantics(
      button: onTap != null,
      label: '$name, $value${note != null ? ', $note' : ''}',
      excludeSemantics: true,
      child: onTap == null ? row : GestureDetector(behavior: HitTestBehavior.opaque, onTap: onTap, child: row),
    );
  }
}
