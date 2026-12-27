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
import '../money/money.dart';
import '../money/search.dart';
import 'money_ui.dart';
import 'payment_sheet.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';

/// Activity (spec 0027 §E): every payment, searchable in plain words, by day; and the pieces other views share —
/// the payment row and its source marks.

/// The Activity chips: `all`, `out`, `in`, `check`, `mail`, or `acct:` and an account id.
typedef ActivityChip = String;

/// "HDFC Regalia ··5678" — the account's name with its last digits, once.
String accountLabel(AccountItem a) => a.last4 == null || a.name.contains(a.last4!) ? a.name : '${a.name} ··${a.last4}';

/// "HDFC ··5678" — short enough for a row's meta line.
String accountShort(AccountItem a) {
  if (a.last4 == null) return a.name;
  final who = a.institution ?? a.name.replaceAll(RegExp(r'\s*·+\s*\d+$'), '').split(' ').first;
  return '$who ··${a.last4}';
}

/// What a source is called on a mark.
String sourceName(String s) => switch (s) {
  'sms' => 'SMS',
  'notification' => 'app',
  'email' => 'mail',
  'statement' => 'statement',
  'recurring' => 'schedule',
  _ => 'by hand',
};

IconData _sourceIcon(String s) => switch (s) {
  'sms' => LucideIcons.messageSquareText,
  'notification' => LucideIcons.bellRing,
  'email' => LucideIcons.mail,
  'statement' => LucideIcons.fileSpreadsheet,
  'recurring' => LucideIcons.repeat,
  _ => LucideIcons.pencil,
};

/// "Seen in SMS and mail": the captured sources a payment was seen in, in order.
List<String> capturedSources(TxItem t) => [
  for (final s in t.seenIn)
    if (const {'sms', 'notification', 'email', 'statement'}.contains(s)) s,
];

String seenInWords(List<String> sources) {
  final names = [for (final s in sources) sourceName(s)];
  if (names.length <= 1) return names.join();
  return '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}';
}

/// Small marks for where a payment was seen (`SMS · Mail`, spec 0027 §B). Nothing for one typed by hand.
class SourceMarks extends StatelessWidget {
  const SourceMarks({super.key, required this.tx, this.labels = false});
  final TxItem tx;

  /// the names next to the marks (on the review card); rows show the marks only
  final bool labels;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final sources = capturedSources(tx);
    if (sources.isEmpty) return const SizedBox.shrink();
    return Semantics(
      label: 'Seen in ${seenInWords(sources)}',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (i, s) in sources.indexed) ...[
            if (i > 0) SizedBox(width: labels ? 8 : 4),
            Icon(_sourceIcon(s), size: 12, color: l.c.text3),
            if (labels) ...[
              const SizedBox(width: 3),
              Text(
                s == 'sms' ? 'SMS' : '${sourceName(s)[0].toUpperCase()}${sourceName(s).substring(1)}',
                style: OrvText.caption(l).copyWith(color: l.c.text3),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

/// One payment as a row: category tile, who (one line), what · account · time, source marks, the amount (money in
/// `+₹` in success; not counted struck and quiet). Tap opens the payment.
class MoneyTxRow extends ConsumerWidget {
  const MoneyTxRow({super.key, required this.tx, this.showDay = false});
  final TxItem tx;

  /// the day in the meta (Recent on Overview); Activity's day headers say it already
  final bool showDay;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final category = cats.where((c) => c.id == tx.categoryId).firstOrNull;
    final acct = accounts.where((a) => a.id == tx.accountId).firstOrNull;
    final colour = tx.transfer || tx.iouId != null ? l.accent : labelColour(l, category?.colour);
    final name = tx.label.isNotEmpty ? tx.label : (category?.name ?? (tx.credit ? 'Money in' : 'Payment'));
    final meta = [
      if (tx.title.isNotEmpty && tx.merchant.isNotEmpty) tx.merchant,
      if (tx.transfer)
        'moved'
      else if (tx.refundOf != null)
        'refund'
      else
        category?.name ?? (tx.iouId != null ? (tx.credit ? 'paid back' : 'lent') : 'No category'),
      if (acct != null) accountShort(acct),
      _when(context, tx.occurredAt, showDay, ref.watch(clockProvider)()),
    ].join(' · ');
    // money in waiting for an answer isn't struck yet: it just isn't counted until you say so
    final quiet = tx.transfer || (!tx.counted && tx.refundOf == null && tx.reviewed);
    final amount = '${tx.credit ? '+' : ''}${formatMoney(tx.amountMinor, currency: tx.currency)}';
    return Semantics(
      container: true,
      button: true,
      label: '$name, $amount${quiet ? ', not counted' : ''}${tx.reviewed ? '' : ', to check'}',
      child: InkWell(
        borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
        onTap: () => openPayment(context, tx: tx),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: OrvTokens.sizeRowTwoLine),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
            child: Row(
              children: [
                IconTile(
                  icon: tx.transfer
                      ? LucideIcons.arrowLeftRight
                      : (tx.iouId != null
                            ? LucideIcons.handCoins
                            : (tx.refundOf != null
                                  ? LucideIcons.undo2
                                  : (category?.iconData ?? LucideIcons.circleDot))),
                  colour: colour,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600, height: 1.3),
                      ),
                      const SizedBox(height: 1),
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              meta,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                            ),
                          ),
                          if (capturedSources(tx).isNotEmpty) ...[const SizedBox(width: 6), SourceMarks(tx: tx)],
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      amount,
                      style: OrvText.callout(l).copyWith(
                        fontWeight: FontWeight.w600,
                        height: 1.3,
                        color: quiet ? l.c.text3 : (tx.credit ? l.c.success : l.c.text),
                        decoration: quiet && !tx.transfer ? TextDecoration.lineThrough : null,
                        decorationColor: l.c.text3,
                      ),
                    ),
                    if (!tx.reviewed)
                      Text(
                        'to check',
                        style: OrvText.caption(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                      )
                    else if (quiet && !tx.transfer)
                      Text('not counted', style: OrvText.caption(l).copyWith(color: l.c.text3)),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A row's time: the clock on Activity (the day header says the day); on Overview the clock today, else the day.
String _when(BuildContext context, DateTime t, bool showDay, DateTime now) {
  if (!showDay || DateUtils.isSameDay(t, now)) return shortClock(context, t);
  if (DateUtils.isSameDay(t, now.subtract(const Duration(days: 1)))) return 'yesterday';
  return MaterialLocalizations.of(context).formatShortMonthDay(t);
}

/// "₹1,240 out" for a day with spending; "+₹500 in" for a day where money only came in
String _dayTotal(List<TxItem> day) {
  final out = day.where((t) => !t.credit && !t.ignored).fold(0, (a, t) => a + t.amountMinor);
  if (out > 0) return '${formatMoney(out)} out';
  final came = day.where((t) => t.credit && !t.ignored).fold(0, (a, t) => a + t.amountMinor);
  return came > 0 ? '+${formatMoney(came)} in' : '';
}

/// "Today · 18 Dec", "Yesterday · 17 Dec", "Mon · 15 Dec".
String dayHeading(DateTime t, DateTime now, MaterialLocalizations loc) {
  final d = DateTime(t.year, t.month, t.day);
  final diff = DateTime(now.year, now.month, now.day).difference(d).inDays;
  final md = loc.formatShortMonthDay(t);
  if (diff == 0) return 'Today · $md';
  if (diff == 1) return 'Yesterday · $md';
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return '${wd[t.weekday - 1]} · $md${t.year == now.year ? '' : ' ${t.year}'}';
}

/// What Activity shows for a search and a chip: the matching payments, and whether that's the month or all time.
({List<TxItem> list, bool allTime}) activityRows({
  required List<TxItem> txs,
  required MoneyQuery query,
  required ActivityChip chip,
  required String month,
}) {
  // a search, or "to check", looks across everything unless it names its own time
  final datedQuery = query.month != null || query.from != null || query.to != null;
  final allTime =
      !datedQuery && (query.text.isNotEmpty || query.exact != null || chip == 'check' || query.toCheck == true);
  final list = txs.where((t) {
    if (!allTime && !datedQuery && monthKey(t.occurredAt) != month) return false;
    if (!matchesQuery(t, query)) return false;
    return switch (chip) {
      'out' => !t.credit,
      'in' => t.credit,
      'check' => !t.reviewed,
      'mail' => t.seenIn.contains('email'),
      // what counts or still waits for an answer, unless a search looks across everything (spec 0037 §5)
      'counted' => allTime || datedQuery || (t.counted && !t.transfer) || !t.reviewed,
      'moved' => allTime || datedQuery || (t.reviewed && (!t.counted || t.transfer)),
      _ when chip.startsWith('acct:') => t.accountId == chip.substring(5),
      _ => true,
    };
  }).toList();
  return (list: list, allTime: allTime || datedQuery);
}

class MoneyActivity extends ConsumerStatefulWidget {
  const MoneyActivity({
    super.key,
    required this.month,
    required this.search,
    required this.searchFocus,
    required this.chip,
    required this.onChip,
  });
  final String month;
  final TextEditingController search;
  final FocusNode searchFocus;
  final ActivityChip chip;
  final ValueChanged<ActivityChip> onChip;

  @override
  ConsumerState<MoneyActivity> createState() => _MoneyActivityState();
}

class _MoneyActivityState extends ConsumerState<MoneyActivity> {
  /// rows swiped away as "not mine", hidden until the delete comes back from the store
  final _gone = <String>{};

  static const _cap = 300;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final accounts = (ref.watch(accountsProvider).value ?? const <AccountItem>[]).where((a) => !a.archived).toList();
    final query = parseMoneyQuery(widget.search.text, MoneyQueryContext.of(now, cats, accounts));
    final rows = activityRows(
      txs: [
        for (final t in txs)
          if (!_gone.contains(t.id)) t,
      ],
      query: query,
      chip: widget.chip,
      month: widget.month,
    );
    final filtering = widget.search.text.trim().isNotEmpty || widget.chip != 'all';
    var out = 0, inn = 0;
    for (final t in rows.list) {
      if (t.ignored && t.refundOf == null) continue;
      if (t.credit) {
        inn += t.amountMinor;
      } else {
        out += t.amountMinor;
      }
    }
    final byDay = <String, List<TxItem>>{};
    for (final t in rows.list.take(_cap)) {
      byDay.putIfAbsent('${t.occurredAt.year}-${t.occurredAt.month}-${t.occurredAt.day}', () => []).add(t);
    }
    final toCheck = txs.where((t) => !t.reviewed).length;
    final fromMail = txs.any((t) => t.seenIn.contains('email'));
    Widget chip(ActivityChip id, String label, {int? count}) => Padding(
      padding: const EdgeInsets.only(right: 6),
      child: OrvChip(
        label: label,
        count: count,
        selected: widget.chip == id,
        onTap: () => widget.onChip(widget.chip == id ? 'all' : id),
      ),
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FocusRing(
          radius: OrvTokens.radiusMd,
          padding: const EdgeInsets.only(left: 12, right: 4),
          child: Row(
            children: [
              Icon(LucideIcons.search, size: 17, color: l.c.text3),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  key: const Key('money-search'),
                  controller: widget.search,
                  focusNode: widget.searchFocus,
                  onChanged: (_) => setState(() {}),
                  textInputAction: TextInputAction.search,
                  style: OrvText.body(l),
                  decoration: bareInput(
                    l,
                    hint: 'Swiggy, >500, food dec, from mail…',
                    fontSize: 15,
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
              if (widget.search.text.isNotEmpty)
                OrvIconButton(
                  icon: LucideIcons.x,
                  label: 'Clear search',
                  bare: true,
                  size: OrvTokens.sizeTouch,
                  onTap: () => setState(widget.search.clear),
                ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: OrvTokens.sizeTouch,
          child: ListView(
            scrollDirection: Axis.horizontal,
            children: [
              chip('all', 'All'),
              chip('out', 'Out'),
              chip('in', 'In'),
              chip('check', 'To check', count: toCheck),
              if (fromMail || widget.chip == 'mail') chip('mail', 'From mail'),
              for (final a in accounts.take(6)) chip('acct:${a.id}', accountLabel(a)),
            ],
          ),
        ),
        if (filtering)
          Padding(
            padding: const EdgeInsets.only(left: 4, top: 2),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    [
                      '${rows.list.length} found',
                      '${formatMoney(out)} spent',
                      if (inn > 0) '${formatMoney(inn)} came in',
                      if (rows.allTime && query.month == null && query.from == null) 'all time',
                    ].join(' · '),
                    style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                  ),
                ),
                TextButton(
                  onPressed: () {
                    setState(widget.search.clear);
                    widget.onChip('all');
                  },
                  child: const Text('Clear'),
                ),
              ],
            ),
          ),
        if (rows.list.isEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(6, 24, 6, 12),
            child: Column(
              children: [
                Icon(filtering ? LucideIcons.searchX : LucideIcons.receipt, size: 28, color: l.c.text3),
                const SizedBox(height: 10),
                Text(
                  filtering
                      ? 'Nothing matches. Clear a filter to see more.'
                      : 'Nothing this month yet. Tap + to add one (“240 lunch at swiggy”), or let ORVYN read your '
                            'bank and UPI messages.',
                  textAlign: TextAlign.center,
                  style: OrvText.muted(l),
                ),
              ],
            ),
          ),
        for (final list in byDay.values) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(6, 16, 6, 6),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      dayHeading(list.first.occurredAt, now, loc),
                      style: OrvText.caption(l).copyWith(color: l.c.text, fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
                Text(_dayTotal(list), style: OrvText.caption(l)),
              ],
            ),
          ),
          Glass(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
            child: Column(
              children: [
                for (final (i, t) in list.indexed) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, indent: 50, color: l.c.line),
                  _Swipe(
                    tx: t,
                    onGone: () => setState(() => _gone.add(t.id)),
                    child: MoneyTxRow(tx: t),
                  ),
                ],
              ],
            ),
          ),
        ],
        if (rows.list.length > _cap)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(
              'The latest $_cap shown. Search for more.',
              textAlign: TextAlign.center,
              style: OrvText.caption(l),
            ),
          ),
      ],
    );
  }
}

/// A row you can swipe: right files it under a category, left says it's not yours (removed, with undo).
class _Swipe extends ConsumerWidget {
  const _Swipe({required this.tx, required this.onGone, required this.child});
  final TxItem tx;
  final VoidCallback onGone;
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    Widget bg(IconData i, String label, Color c, Alignment a) => Container(
      alignment: a,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      color: l.tint(c),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(i, size: 17, color: c),
          const SizedBox(width: 6),
          Text(
            label,
            style: OrvText.caption(l).copyWith(color: c, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
    return Dismissible(
      key: ValueKey('swipe-${tx.id}'),
      background: bg(LucideIcons.tags, 'Category', l.accent, Alignment.centerLeft),
      secondaryBackground: bg(LucideIcons.x, 'Not mine', l.c.danger, Alignment.centerRight),
      confirmDismiss: (d) async {
        unawaited(HapticFeedback.selectionClick());
        if (d == DismissDirection.startToEnd) {
          await pickCategoryFor(context, ref, tx);
          return false;
        }
        return true;
      },
      onDismissed: (_) {
        onGone();
        unawaited(removeAsNotMine(context, ref, tx));
      },
      child: child,
    );
  }
}

/// "Other": any category of the right kind for this payment; filed and looked at.
Future<void> pickCategoryFor(BuildContext context, WidgetRef ref, TxItem tx) async {
  final l = context.orv;
  final cats = (ref.read(categoriesProvider).value ?? const <CategoryItem>[])
      .where((c) => !c.archived && c.kind == (tx.credit ? 'income' : 'expense'))
      .toList();
  final id = await pickOne<String>(context, 'What was it?', [
    for (final c in cats)
      PickOption(c.id, c.name, icon: c.iconData, colour: labelColour(l, c.colour), selected: c.id == tx.categoryId),
  ]);
  if (id == null) return;
  await ref.read(moneyActionsProvider).update(tx.id, {
    'categoryId': id,
    'reviewed': true,
    if (tx.credit) 'counted': true,
  });
}

/// Not mine: the payment goes (the bank's message was about someone else's money, or a test). Undo puts it back.
Future<void> removeAsNotMine(BuildContext context, WidgetRef ref, TxItem tx) async {
  final toaster = Toaster.of(context);
  final actions = ref.read(moneyActionsProvider);
  final data = Map<String, dynamic>.from(tx.data)..remove('id');
  await actions.remove(tx.id);
  toaster.show(
    'Removed · ${tx.label.isEmpty ? formatMoney(tx.amountMinor) : tx.label}',
    action: 'Undo',
    onAction: () => actions.add({...data, 'reviewed': true}),
  );
}
