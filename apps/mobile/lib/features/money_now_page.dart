import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import 'sheets.dart' show showGlassSheet;
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/accounts.dart';
import '../money/hand.dart';
import '../money/money.dart';
import '../money/standing.dart';
import 'money_accounts.dart' show JoinSheet, waitingProvider, WaitingGroup;
import 'money_cards.dart' show cardsViewProvider, J;
import 'money_history_page.dart' show Fig, figsProvider;
import 'money_kit.dart';
import 'money_now.dart' show NowSheet;
import 'money_people.dart' show WithPeople;
import 'money_spending.dart' show CaptureCard;

/// Now (the Money redesign, "PNow"): In hand with its two bars, what needs me, where my money is, why In hand changed
/// this month, the stable debt kept on purpose and the card dues of the next 30 days.

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthsLong = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];
const _week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

String dayKey(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
String dayOfIso(String iso) => dayKey(DateTime.parse(iso).toLocal());
String shortDay(String day) {
  final d = DateTime.parse('${day}T12:00:00');
  return '${d.day} ${_months[d.month - 1]}';
}

String weekDay(String day) {
  final d = DateTime.parse('${day}T12:00:00');
  return '${_week[d.weekday - 1]} ${d.day} ${_months[d.month - 1]}';
}

String monthLong(int m) => _monthsLong[m - 1];
int _n(Object? v) => (v as num? ?? 0).toInt();

/// "Bank SMS, 2:14 pm", "You checked, 4 days ago": where a figure comes from and when.
String knownWords(Known? k, DateTime now) {
  if (k == null) return 'Not known yet';
  final src = switch (k.source) {
    'sms' => 'Bank SMS',
    'email' => 'Bank mail',
    'statement' => 'Statement',
    'sheet' => 'Your spreadsheet',
    'person' => 'You checked',
    _ => 'Seen',
  };
  final at = DateTime.parse(k.at).toLocal();
  final days = DateTime(now.year, now.month, now.day).difference(DateTime(at.year, at.month, at.day)).inDays;
  final h = at.hour % 12 == 0 ? 12 : at.hour % 12;
  final time = '$h:${at.minute.toString().padLeft(2, '0')} ${at.hour < 12 ? 'am' : 'pm'}';
  final when = days <= 0
      ? (k.source == 'person' ? 'today' : time)
      : days == 1
      ? 'yesterday'
      : '$days days ago';
  return '$src, $when';
}

class NowPage extends ConsumerWidget {
  const NowPage({super.key, required this.onView});
  final ValueChanged<String> onView;
  @override
  Widget build(BuildContext context, WidgetRef ref) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const _InHand(),
      // short (board PShort): how it happened since In hand crossed zero, and when it comes back
      const _HowItHappened(),
      const _BackTo(),
      // until SMS and mail are decided: let Money fill itself
      const CaptureCard(compact: true),
      const _NeedsYou(),
      _WhereMyMoneyIs(onAccounts: () => onView('accounts')),
      const WithPeople(),
      const _WhyItChanged(),
      const _Stable(),
      const _Dues(),
    ],
  );
}

// ------------------------------------------------------------------ In hand

/// The day In hand went below zero and stayed there, from the kept days; null when it was never above zero in them.
String? crossedZero(List<Fig> figs) {
  if (figs.isEmpty || figs.last.inHand >= 0) return null;
  for (var i = figs.length - 2; i >= 0; i--) {
    if (figs[i].inHand >= 0) return figs[i + 1].day;
  }
  return null;
}

/// Short: what took In hand below zero since that day (board PShort).
class _HowItHappened extends ConsumerWidget {
  const _HowItHappened();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final figs = ref.watch(figsProvider);
    final from = s.short ? crossedZero(figs) : null;
    if (from == null) return const SizedBox.shrink();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final cardIds = {
      for (final a in accounts)
        if (a.kind == 'card') a.id,
    };
    final paid = [
      for (final t in ref.watch(transactionsProvider).value ?? const <TxItem>[])
        if (isSpending(t, cardIds) && t.counted && !t.transfer && dayKey(t.occurredAt).compareTo(from) >= 0) t,
    ];
    final spent = paid.fold<int>(0, (a, t) => a + t.amountMinor);
    final since = figs.where((f) => f.day.compareTo(from) >= 0).toList();
    final cost = since.fold<int>(0, (a, f) => a + f.cost);
    final costDays = since.where((f) => f.cost > 0).length;
    final odd = since.where((f) => f.notExplained != 0).toList();
    final notExplained = odd.fold<int>(0, (a, f) => a + f.notExplained);
    final biggest = odd.isEmpty
        ? null
        : (odd.toList()..sort((a, b) => b.notExplained.abs().compareTo(a.notExplained.abs()))).first;
    final d = DateTime.parse('${from}T12:00:00');
    final rows = <({Widget tile, String title, String? sub, String value, Color? colour})>[
      if (spent > 0)
        (
          tile: const Tile(soft: 'neutral', icon: LucideIcons.utensils, size: 32),
          title: 'Spent',
          sub: '${paid.length} payment${paid.length == 1 ? '' : 's'}',
          value: '−${money(spent)}',
          colour: null,
        ),
      if (cost > 0)
        (
          tile: const Tile(soft: 'warning', icon: LucideIcons.coins, size: 32),
          title: 'Cost of cash',
          sub: costDays == 1 ? 'Once' : '$costDays times',
          value: '−${money(cost)}',
          colour: null,
        ),
      if (notExplained != 0)
        (
          tile: const Tile(soft: 'danger', icon: LucideIcons.circleQuestionMark, size: 32),
          title: 'Not explained',
          sub: biggest == null ? null : shortDay(biggest.day),
          value: signed(notExplained),
          colour: l.c.danger,
        ),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return Panel(
      title: 'How it happened',
      sub: 'Since ${d.day} ${monthLong(d.month)}',
      child: Column(
        children: [
          for (final (i, r) in rows.indexed)
            MRow(first: i == 0, tile: r.tile, title: r.title, sub: r.sub, value: r.value, valueColour: r.colour),
        ],
      ),
    );
  }
}

/// Short: the first day money that is expected brings In hand back above zero.
class _BackTo extends ConsumerWidget {
  const _BackTo();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    if (!s.short) return const SizedBox.shrink();
    final coming = [
      for (final e in ref.watch(expectedProvider).value ?? const <MoneyRow>[])
        if (e.data['doneAt'] == null && e.data['by'] is String && _n(e.data['amountMinor']) > 0) e,
    ]..sort((a, b) => (a.data['by'] as String).compareTo(b.data['by'] as String));
    var hand = s.inHandMinor;
    final used = <MoneyRow>[];
    for (final e in coming) {
      hand += _n(e.data['amountMinor']);
      used.add(e);
      if (hand >= 0) break;
    }
    if (used.isEmpty || hand < 0) return const SizedBox.shrink();
    final last = used.last;
    final day = shortDay((last.data['by'] as String).substring(0, 10));
    final ifWhat = used.length == 1
        ? 'If the ${money(_n(last.data['amountMinor']))} ${last.data['name'] ?? 'expected'} arrives'
        : 'If ${used.length} expected amounts arrive, ${money(used.fold<int>(0, (a, e) => a + _n(e.data['amountMinor'])))} in all';
    return Panel(
      label: 'Back above zero',
      child: Row(
        children: [
          const Tile(soft: 'success', icon: LucideIcons.calendarCheck, size: 32),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Back to ${money(hand)} on $day',
                  style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                ),
                Text(ifWhat, style: OrvText.small(l).copyWith(fontSize: 15)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Before any balance is known: one plain question and one way in, never a made-up ₹0.
class _FirstHand extends ConsumerWidget {
  const _FirstHand();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final none = (ref.watch(accountsProvider).value ?? const <AccountItem>[]).isEmpty;
    return Panel(
      label: 'In hand',
      padding: const EdgeInsets.fromLTRB(22, 22, 22, 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'What’s really in your hand?',
            style: OrvText.title(l).copyWith(fontSize: 22, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Text(
            'Tell ORVYN what’s in your accounts and on your cards once. Bank messages keep it right after that.',
            style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
          ),
          const SizedBox(height: 16),
          MButton(
            none ? 'Add my accounts' : 'Check balances',
            key: const Key('hand-setup'),
            tone: 'primary',
            icon: none ? LucideIcons.plus : LucideIcons.scale,
            onTap: () => showGlassSheet<void>(context, (_) => const NowSheet()),
          ),
        ],
      ),
    );
  }
}

class _InHand extends ConsumerWidget {
  const _InHand();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final s = ref.watch(standingProvider);
    if (!s.anyKnown) return const _FirstHand();
    final now = ref.read(clockProvider)();
    final y = DateTime(now.year, now.month, now.day).subtract(const Duration(seconds: 1));
    final before = s.anyKnown ? ref.watch(standingDataProvider).at(y).inHandMinor : null;
    final short = s.short;
    final cover = s.stableDebtMinor + s.myMoneyMinor + s.withPeopleMinor;
    final scale = [cover, s.onCardsMinor + s.holdForOthersMinor, 1].reduce((a, b) => a > b ? a : b).toDouble();
    final words = short
        ? 'You owe ${money(s.onCardsMinor)} on cards. Your money ${money(s.myMoneyMinor)} plus stable debt '
              '${money(s.stableDebtMinor)} leaves you ${money(-s.inHandMinor)} short.'
        : 'You owe ${money(s.onCardsMinor)} on cards. Your money ${money(s.myMoneyMinor)} plus stable debt '
              '${money(s.stableDebtMinor)} covers it with ${money(s.inHandMinor)} left over.';
    return Panel(
      label: 'In hand',
      padding: const EdgeInsets.fromLTRB(22, 22, 22, 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            short ? 'Short, stable debt left alone' : 'In hand, stable debt left alone',
            style: OrvText.small(l).copyWith(fontSize: 14.5, fontWeight: FontWeight.w500),
          ),
          Semantics(
            label: '${short ? 'Short' : 'In hand'}: ${money(s.inHandMinor)}',
            excludeSemantics: true,
            child: Text(
              money(s.inHandMinor),
              style: OrvText.display(l).copyWith(
                fontSize: 32,
                fontWeight: FontWeight.w600,
                letterSpacing: -0.9,
                height: 1.15,
                color: short ? l.c.danger : l.c.text,
              ),
            ),
          ),
          if (crossedZero(ref.watch(figsProvider)) case final day? when short) ...[
            const SizedBox(height: 8),
            MPill('Crossed zero on ${weekDay(day)}', tone: 'danger'),
          ] else if (before != null) ...[
            const SizedBox(height: 8),
            MPill(s.inHandMinor == before ? 'Same as yesterday' : '${signed(s.inHandMinor - before)} since yesterday'),
          ],
          const SizedBox(height: 18),
          Semantics(
            label: words,
            excludeSemantics: true,
            child: LayoutBuilder(
              builder: (context, box) {
                final w = box.maxWidth;
                double part(int m) => (m / scale * w).clamp(0, w).toDouble();
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    KeyDot(colour: ink.cards, label: 'On cards', value: money(s.onCardsMinor)),
                    const SizedBox(height: 8),
                    Container(
                      height: 22,
                      width: part(s.onCardsMinor + s.holdForOthersMinor),
                      decoration: BoxDecoration(color: ink.cards, borderRadius: BorderRadius.circular(7)),
                    ),
                    const SizedBox(height: 6),
                    SizedBox(
                      height: 22,
                      child: () {
                        // stable debt and the part of my money that covers the cards, then what is left: In hand;
                        // or, short, the gap to the cards' line drawn as an outline
                        final hand = s.inHandMinor > 0 ? s.inHandMinor : 0;
                        final mineShown = (s.myMoneyMinor + s.withPeopleMinor - hand).clamp(0, 1 << 50);
                        final gap = short ? -s.inHandMinor : 0;
                        final rest = (scale - s.stableDebtMinor - mineShown - hand - gap).clamp(0, 1 << 50).toInt();
                        int f(int m) => (m / scale * 1000).round();
                        final parts = <(int, Widget)>[
                          if (s.stableDebtMinor > 0)
                            (
                              f(s.stableDebtMinor),
                              LayoutBuilder(builder: (_, c) => Hatch(width: c.maxWidth, height: 22)),
                            ),
                          if (mineShown > 0)
                            (
                              f(mineShown),
                              DecoratedBox(
                                decoration: BoxDecoration(color: ink.mine, borderRadius: BorderRadius.circular(7)),
                              ),
                            ),
                          if (hand > 0)
                            (
                              math.max(f(hand), 12),
                              DecoratedBox(
                                decoration: BoxDecoration(color: ink.hand, borderRadius: BorderRadius.circular(7)),
                              ),
                            ),
                          if (gap > 0)
                            (
                              math.max(f(gap), 12),
                              DecoratedBox(
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(7),
                                  border: Border.all(color: ink.bad, width: 1.5),
                                ),
                              ),
                            ),
                        ];
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            for (final (i, (flex, w)) in parts.indexed) ...[
                              if (i > 0) const SizedBox(width: 3),
                              Expanded(flex: math.max(flex, 1), child: w),
                            ],
                            if (f(rest) > 0) Spacer(flex: f(rest)),
                          ],
                        );
                      }(),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 18,
                      runSpacing: 6,
                      children: [
                        KeyDot(colour: ink.hatchB, label: 'Stable debt', value: money(s.stableDebtMinor)),
                        KeyDot(colour: ink.mine, label: 'My money', value: money(s.myMoneyMinor)),
                        if (s.withPeopleMinor != 0)
                          KeyDot(colour: ink.mine, label: 'With people', value: money(s.withPeopleMinor)),
                        if (s.holdForOthersMinor != 0)
                          KeyDot(
                            colour: ink.cards,
                            hatched: true,
                            label: 'I hold for others',
                            value: money(s.holdForOthersMinor),
                          ),
                        KeyDot(
                          colour: short ? ink.bad : ink.hand,
                          label: short ? 'Short' : 'In hand',
                          value: money(s.inHandMinor.abs()),
                        ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
          const SizedBox(height: 16),
          Divider(height: 1, color: l.c.line),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Press(
                  onTap: () => showGlassSheet<void>(context, (_) => const _Coming()),
                  child: Figure(label: 'After what’s coming', value: money(s.afterExpectedMinor)),
                ),
              ),
              Expanded(
                child: Figure(label: 'All debt cleared', value: money(s.allClearedMinor)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Money that will come: never in In hand, only in After what's coming. Added, marked as come, removed.
class _Coming extends ConsumerStatefulWidget {
  const _Coming();
  @override
  ConsumerState<_Coming> createState() => _ComingState();
}

class _ComingState extends ConsumerState<_Coming> {
  final _what = TextEditingController();
  final _amount = TextEditingController();
  @override
  void dispose() {
    _what.dispose();
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final rows = (ref.watch(expectedProvider).value ?? const <MoneyRow>[])
        .where((e) => e.data['doneAt'] == null)
        .toList();
    final sync = ref.read(moneyActionsProvider);
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Money that will come', style: OrvText.title2(l)),
          Text('It never counts in In hand.', style: OrvText.small(l)),
          const SizedBox(height: 8),
          for (final (i, e) in rows.indexed)
            MRow(
              first: i == 0,
              title: '${e.data['name'] ?? ''}',
              sub: e.data['by'] is String ? 'by ${shortDay(e.data['by'] as String)}' : null,
              value: money(_n(e.data['amountMinor'])),
              trailing: Padding(
                padding: const EdgeInsets.only(left: 8),
                child: MButton(
                  'It came',
                  height: 34,
                  onTap: () => sync.put(moneyExpected, e.id, {'doneAt': DateTime.now().toUtc().toIso8601String()}),
                ),
              ),
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _what,
                  decoration: mField(l, hint: 'What (Bonus)'),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                width: 110,
                child: TextField(
                  controller: _amount,
                  keyboardType: TextInputType.number,
                  decoration: mField(l, hint: '₹'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          MButton(
            'Add money that will come',
            tone: 'primary',
            onTap: () {
              final m = ((double.tryParse(_amount.text.replaceAll(',', '')) ?? 0) * 100).round();
              if (_what.text.trim().isEmpty || m <= 0) return;
              sync.put(moneyExpected, null, {'name': _what.text.trim(), 'amountMinor': m, 'by': null});
              _what.clear();
              _amount.clear();
              Toaster.of(context).show('Added. It shows in After what’s coming.', tone: ToastTone.success);
            },
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ Needs you

class _NeedsYou extends ConsumerStatefulWidget {
  const _NeedsYou();
  @override
  ConsumerState<_NeedsYou> createState() => _NeedsYouState();
}

class _NeedsYouState extends ConsumerState<_NeedsYou> {
  // answered here: gone at once, before the server says so
  final _done = <String>{};

  Future<void> _claim(WaitingGroup g, String? accountId, String name) async {
    setState(() => _done.add(g.key));
    final toaster = Toaster.of(context);
    try {
      final n = hintOf(g.hint);
      final r = await ref
          .read(apiProvider)
          .post<Map<String, dynamic>>(
            '/money/accounts/claim',
            accountId != null
                ? {'hint': g.hint.toJson(), 'accountId': accountId}
                : {
                    'hint': g.hint.toJson(),
                    'create': {'name': name, 'kind': n.kind == 'card' ? 'card' : 'bank'},
                  },
          );
      await ref.read(syncProvider).sync().catchError((Object _) {});
      final moved = _n(r['moved']);
      toaster.show(
        '${moved == 1 ? '1 payment' : '$moved payments'} moved to $name',
        body: 'ORVYN won’t ask about these digits again.',
        tone: ToastTone.success,
      );
    } on Exception catch (_) {
      if (mounted) setState(() => _done.remove(g.key));
      toaster.show('Couldn’t save that. Try again in a moment.', tone: ToastTone.danger);
    }
  }

  Future<void> _cash(J s, bool yes) async {
    final key = 'cash:${s['chargeId']}';
    setState(() => _done.add(key));
    final toaster = Toaster.of(context);
    final api = ref.read(apiProvider);
    try {
      if (yes) {
        final r = await api.post<Map<String, dynamic>>('/money/cash', {
          'chargeIds': [s['chargeId']],
          'arrivalIds': [if (s['arrivalId'] != null) s['arrivalId']],
          'expectedMinor': s['expectedMinor'],
        });
        toaster.show(
          'Cash from the card: only the ${money(_n(s['costMinor']))} counts',
          tone: ToastTone.success,
          action: 'Undo',
          onAction: () async {
            await api.post<Map<String, dynamic>>('/money/cash/${r['id']}/undo', const {});
            ref.invalidate(cardsViewProvider);
            if (mounted) setState(() => _done.remove(key));
          },
        );
      } else {
        await api.post<Map<String, dynamic>>('/money/cash/not/${s['chargeId']}', const {});
        toaster.show('Kept as a payment', tone: ToastTone.success);
      }
      await ref.read(syncProvider).sync().catchError((Object _) {});
      ref.invalidate(cardsViewProvider);
    } on Exception catch (_) {
      if (mounted) setState(() => _done.remove(key));
      toaster.show('Couldn’t save that. Try again in a moment.', tone: ToastTone.danger);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final waiting = ref.watch(waitingProvider).where((g) => !_done.contains(g.key)).toList();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cards = ref.watch(cardsViewProvider).value;
    final suggestions = [
      for (final s in (cards?['suggestions'] as List?) ?? const [])
        if (!_done.contains('cash:${(s as J)['chargeId']}')) s,
    ];
    final count = <String, int>{};
    for (final t in txs) {
      if (t.accountId != null) count[t.accountId!] = (count[t.accountId!] ?? 0) + 1;
    }
    final joins = suggestJoins([for (final a in accounts) a.ref], (id) => count[id] ?? 0);
    String nameOf(Object? id) => accounts.where((a) => a.id == id).firstOrNull?.name ?? 'a card';
    final items = <Widget>[];
    for (final g in waiting) {
      final n = hintOf(g.hint);
      final ask = n.app != null
          ? 'Which account do you use ${n.app} with?'
          : 'Which account is ${[n.bank, if (n.kind == 'card') 'card', if (n.last4 != null) '··${n.last4}'].whereType<String>().join(' ')}?';
      final picks = [
        for (final id in choicesFor(g.hint, [for (final a in accounts) a.ref]))
          ?accounts.where((a) => a.id == id).firstOrNull,
      ];
      items.add(
        _Need(
          icon: LucideIcons.circleQuestionMark,
          title: ask,
          sub: g.ids.length == 1 ? '${g.payee}.' : '${g.ids.length} payments, ${money(g.minor)}. Latest ${g.payee}.',
          actions: [
            if (picks.isNotEmpty)
              Expanded(
                flex: 3,
                child: MButton(
                  picks.first.name,
                  tone: 'primary',
                  onTap: () => _claim(g, picks.first.id, picks.first.name),
                ),
              ),
            Expanded(flex: 2, child: MButton('Another', onTap: () => _another(context, g, accounts))),
          ],
        ),
      );
    }
    for (final s in suggestions.cast<J>()) {
      items.add(
        _Need(
          icon: LucideIcons.arrowRightLeft,
          title: '${money(_n(s['chargeMinor']))} on ${nameOf(s['cardId'])}: cash?',
          sub: '${money(_n(s['expectedMinor']))} should reach a bank, cost ${money(_n(s['costMinor']))}',
          actions: [
            Expanded(
              child: MButton('Yes, cash', tone: 'soft', onTap: () => _cash(s, true)),
            ),
            Expanded(child: MButton('No, I bought it', onTap: () => _cash(s, false))),
          ],
        ),
      );
    }
    for (final j in joins) {
      final made = j.others.length + j.maybe.length;
      items.add(
        _Need(
          icon: LucideIcons.combine,
          title: '${j.bank} is here ${1 + made} times',
          sub:
              'You added one, messages made ${made == 1
                  ? 'one'
                  : made == 2
                  ? 'two'
                  : made == 3
                  ? 'three'
                  : '$made'}',
          actions: [
            Expanded(
              child: MButton(
                'Join them',
                onTap: () => showGlassSheet<void>(context, (_) => JoinSheet(suggestion: j, counts: count)),
              ),
            ),
          ],
        ),
      );
    }
    if (items.isEmpty) return const SizedBox.shrink();
    return Panel(
      title: 'Needs you',
      aside: Container(
        width: 26,
        height: 26,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: l.c.sunken, shape: BoxShape.circle),
        child: Text('${items.length}', style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, w) in items.indexed) ...[if (i > 0) Divider(height: 28, color: l.c.line), w],
        ],
      ),
    );
  }

  Future<void> _another(BuildContext context, WaitingGroup g, List<AccountItem> accounts) async {
    final likely = choicesFor(g.hint, [for (final a in accounts) a.ref]);
    final picked = await showGlassSheet<String>(
      context,
      (_) => _WhichSheet(group: g, accounts: accounts, likely: likely),
    );
    if (picked == null) return;
    final a = accounts.where((x) => x.id == picked).firstOrNull;
    await _claim(g, a?.id, a?.name ?? nameFromHint(g.hint));
  }
}

/// Which account is ··7734 (board PWhich): the likely ones first, every other account, or one not added yet. Answered
/// once for all the payments waiting on these digits.
class _WhichSheet extends StatefulWidget {
  const _WhichSheet({required this.group, required this.accounts, required this.likely});
  final WaitingGroup group;
  final List<AccountItem> accounts;
  final List<String> likely;
  @override
  State<_WhichSheet> createState() => _WhichSheetState();
}

class _WhichSheetState extends State<_WhichSheet> {
  late String? _pick = widget.likely.firstOrNull;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final g = widget.group;
    final n = hintOf(g.hint);
    final digits = n.last4 != null ? '··${n.last4}' : (n.app ?? n.bank ?? 'this');
    final list = [
      for (final id in widget.likely) ?widget.accounts.where((a) => a.id == id).firstOrNull,
      for (final a in widget.accounts)
        if (!a.archived && !widget.likely.contains(a.id) && a.kind != 'cash') a,
    ];
    final made = nameFromHint(g.hint);
    final chosen = widget.accounts.where((a) => a.id == _pick).firstOrNull;
    Widget option({required Widget tile, required String title, required String sub, required String id, Widget? end}) {
      final on = _pick == id;
      return Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Semantics(
          selected: on,
          button: true,
          label: title,
          excludeSemantics: true,
          child: Press(
            radius: 20,
            onTap: () => setState(() => _pick = id),
            child: AnimatedContainer(
              duration: OrvTokens.durationFast,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: on ? l.c.accentSoft : l.c.surface,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: on ? l.c.accentFill : l.c.line, width: on ? 1.5 : 1),
              ),
              child: Row(
                children: [
                  tile,
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(title, style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500)),
                        Text(sub, style: OrvText.small(l).copyWith(fontSize: 15)),
                      ],
                    ),
                  ),
                  ?end,
                ],
              ),
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 16 + MediaQuery.paddingOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Which account is $digits?',
            style: OrvText.title(l).copyWith(fontSize: 22, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Text(
            g.ids.length == 1
                ? '${money(g.minor)} at ${g.payee}.'
                : '${g.ids.length} payments, ${money(g.minor)}. Latest ${g.payee}.',
            style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
          ),
          const SizedBox(height: 16),
          Flexible(
            child: SingleChildScrollView(
              child: Column(
                children: [
                  for (final a in list)
                    option(
                      tile: Tile(
                        bank: a.institution,
                        colour: bankColour(a.institution, kind: a.kind),
                        letter: initialOf(a.name, a.institution),
                        size: 32,
                      ),
                      title: accountLabel(a),
                      sub: widget.likely.contains(a.id) ? 'Same bank' : (a.kind == 'card' ? 'Card' : 'Account'),
                      id: a.id,
                      end: widget.likely.contains(a.id)
                          ? Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                              decoration: BoxDecoration(color: l.c.surface, borderRadius: BorderRadius.circular(20)),
                              child: Text(
                                'Likely',
                                style: OrvText.small(l).copyWith(color: l.c.accentInk, fontWeight: FontWeight.w500),
                              ),
                            )
                          : null,
                    ),
                  option(
                    tile: Tile(soft: 'neutral', icon: LucideIcons.plus, size: 32),
                    title: '$made, not added yet',
                    sub: 'Adds it with these digits filled in',
                    id: '',
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 6),
          MButton(
            _pick == null ? 'Pick one' : (chosen != null ? 'It’s my ${chosen.name}' : 'Add $made'),
            tone: 'primary',
            height: 48,
            onTap: _pick == null ? null : () => Navigator.of(context).pop(_pick),
          ),
          const SizedBox(height: 10),
          Text(
            'You won’t be asked about $digits again.',
            textAlign: TextAlign.center,
            style: OrvText.small(l).copyWith(fontSize: 14.5),
          ),
        ],
      ),
    );
  }
}

class _Need extends StatelessWidget {
  const _Need({required this.icon, required this.title, required this.sub, required this.actions});
  final IconData icon;
  final String title;
  final String sub;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      label: title,
      explicitChildNodes: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Tile(soft: 'accent', icon: icon),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: OrvText.body(l).copyWith(fontSize: 14.5, fontWeight: FontWeight.w500)),
                    const SizedBox(height: 2),
                    Text(sub, style: OrvText.small(l).copyWith(fontSize: 14, height: 1.45)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              for (final (i, a) in actions.indexed) ...[if (i > 0) const SizedBox(width: 8), a],
            ],
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ Where my money is

class _WhereMyMoneyIs extends ConsumerWidget {
  const _WhereMyMoneyIs({required this.onAccounts});
  final VoidCallback onAccounts;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final now = ref.read(clockProvider)();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    // spec 0035 §6: still my money, but not free until the IPO is decided
    final blocked = ref.watch(blockedByAccountProvider);
    final mine = s.accounts.where((a) => a.side == 'mine' && a.borrowed == null).toList()
      ..sort((a, b) => (b.nowMinor ?? -1).compareTo(a.nowMinor ?? -1));
    final rows = <Widget>[];
    void add(Widget w) => rows.add(w);
    final onWay = s.onTheWayMinor;
    final items = <(int, Widget Function(bool))>[];
    for (final a in mine) {
      final acc = accounts.where((x) => x.id == a.id).firstOrNull;
      items.add((
        a.nowMinor ?? -1,
        (first) => MRow(
          first: first,
          tile: Tile(
            bank: acc?.institution,
            colour: bankColour(acc?.institution, kind: a.kind),
            letter: initialOf(a.name, acc?.institution),
          ),
          title: acc != null ? accountLabel(acc) : a.name,
          sub: knownWords(a.known, now) + (blocked[a.id] != null ? ' · ${money(blocked[a.id]!)} blocked for IPO' : ''),
          value: a.nowMinor == null ? '—' : money(a.nowMinor!),
          valueSub: a.stale || a.nowMinor == null ? 'check it' : null,
          valueSubColour: l.c.warning,
          onTap: onAccounts,
        ),
      ));
    }
    if (onWay > 0) {
      items.add((
        onWay,
        (first) => MRow(
          first: first,
          tile: Tile(colour: l.c.accentFill, icon: LucideIcons.arrowRight),
          title: 'On the way',
          sub: 'Cash from a card, not in a bank yet',
          value: money(onWay),
        ),
      ));
    }
    items.sort((a, b) => b.$1.compareTo(a.$1));
    for (final (i, it) in items.indexed) {
      add(it.$2(i == 0));
    }
    if (rows.isEmpty) {
      add(Text('No accounts yet. Add one on Accounts.', style: OrvText.small(l)));
    }
    return Panel(
      title: 'Where my money is',
      total: money(s.myMoneyMinor),
      child: Column(children: rows),
    );
  }
}

// ------------------------------------------------------------------ Why it changed

class _WhyItChanged extends ConsumerWidget {
  const _WhyItChanged();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final now = ref.read(clockProvider)();
    final data = ref.watch(standingDataProvider);
    final s = ref.watch(standingProvider);
    if (!s.anyKnown) return const SizedBox.shrink();
    final start = DateTime(now.year, now.month, 1);
    final lastOfBefore = start.subtract(const Duration(days: 1));
    final from = data.at(start.subtract(const Duration(seconds: 1)));
    // no balance known when the month began: nothing honest to start from
    if (!from.accounts.any((a) => a.nowMinor != null)) return const SizedBox.shrink();
    final m = data.movesBetween(dayKey(start), dayKey(now), dayOfIso);
    final stableChange = s.stableDebtMinor - from.stableDebtMinor;
    final change = s.inHandMinor - from.inHandMinor;
    final notExplained = change - (m.cameIn - m.spent - m.lent - m.cost + stableChange);
    // a waterfall: each step floats from where the last one ended (board PNow)
    final steps = <(String, int, Color)>[
      ('Came in', m.cameIn, ink.mine),
      ('Spent', -(m.spent + m.lent), ink.cards),
      ('Cost of cash', -m.cost, ink.cards),
      if (stableChange != 0) ('Stable debt', stableChange, ink.past),
      ('Not explained', notExplained, ink.bad),
    ];
    var run = from.inHandMinor;
    final lines = <(String, int, Color, bool, int, int)>[
      (
        'On ${lastOfBefore.day} ${_months[lastOfBefore.month - 1]}',
        from.inHandMinor,
        ink.past,
        false,
        0,
        from.inHandMinor,
      ),
      for (final st in steps) (st.$1, st.$2, st.$3, false, run, run += st.$2),
      ('Now', s.inHandMinor, ink.hand, true, 0, s.inHandMinor),
    ];
    final lo = [
      0,
      for (final x in lines) ...[x.$5, x.$6],
    ].reduce((a, b) => a < b ? a : b);
    final hi = [
      1,
      for (final x in lines) ...[x.$5, x.$6],
    ].reduce((a, b) => a > b ? a : b);
    double at(int v) => (v - lo) / (hi - lo);
    return Panel(
      title: 'Why it changed',
      aside: Text(monthLong(now.month), style: OrvText.small(l).copyWith(fontSize: 14)),
      label: 'Why In hand changed in ${monthLong(now.month)}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (label, v, c, strong, a, b) in lines)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Semantics(
                label: '$label ${label == 'Now' || label.startsWith('On ') ? money(v) : signed(v)}',
                excludeSemantics: true,
                child: Row(
                  children: [
                    SizedBox(
                      width: 112,
                      child: Text(
                        label,
                        style: strong
                            ? OrvText.body(l).copyWith(fontSize: 14, fontWeight: FontWeight.w600)
                            : OrvText.small(l).copyWith(fontSize: 14),
                      ),
                    ),
                    Expanded(
                      child: label == 'Not explained'
                          ? _Tick(at: at(b), colour: c)
                          : Track(
                              height: 16,
                              from: at(a < b ? a : b),
                              parts: [((at(a > b ? a : b) - at(a < b ? a : b)).clamp(0.03, 1).toDouble(), c)],
                            ),
                    ),
                    SizedBox(
                      width: 92,
                      child: Text(
                        label == 'Now' || label.startsWith('On ') ? money(v) : signed(v),
                        textAlign: TextAlign.right,
                        style: OrvText.body(l).copyWith(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w600,
                          color: label == 'Not explained' && v != 0 ? l.c.danger : null,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          if (notExplained != 0) ...[
            const SizedBox(height: 12),
            MButton(
              'Find the ${money(notExplained.abs())}',
              onTap: () => Toaster.of(context).show(
                '${money(notExplained.abs())} isn’t explained by any payment',
                body: 'Check balances, or bring in a statement: the missing payment shows up there.',
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Not explained: a thin red mark on the track, where In hand ended up without a reason.
class _Tick extends StatelessWidget {
  const _Tick({required this.at, required this.colour});
  final double at;
  final Color colour;
  @override
  Widget build(BuildContext context) => Container(
    height: 16,
    decoration: BoxDecoration(color: context.orv.c.sunken, borderRadius: BorderRadius.circular(8)),
    child: LayoutBuilder(
      builder: (context, box) => Stack(
        children: [
          Positioned(
            left: (at.clamp(0, 1) * box.maxWidth - 1.5).clamp(0, box.maxWidth - 3).toDouble(),
            top: 0,
            bottom: 0,
            child: Container(width: 3, color: colour),
          ),
        ],
      ),
    ),
  );
}

// ------------------------------------------------------------------ Stable debt

class _Stable extends ConsumerWidget {
  const _Stable();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final s = ref.watch(standingProvider);
    if (s.stableDebtMinor <= 0) return const SizedBox.shrink();
    final cards = ref.watch(cardsViewProvider).value;
    final now = ref.read(clockProvider)();
    final month = dayKey(now).substring(0, 7);
    final cost = [
      for (final c in (cards?['costs'] as List?) ?? const [])
        if ((c as J)['month'] == month) _n(c['costMinor']),
    ].fold(0, (a, b) => a + b);
    final colours = [ink.part1, ink.part2, ink.part3];
    return Panel(
      title: 'Stable debt',
      total: money(s.stableDebtMinor),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 4),
          Track(
            height: 12,
            parts: [for (final (i, p) in s.stable.indexed) (p.amountMinor / s.stableDebtMinor, colours[i.clamp(0, 2)])],
          ),
          const SizedBox(height: 14),
          Text.rich(
            TextSpan(
              children: [
                const TextSpan(text: 'Keeping it cost '),
                TextSpan(
                  text: money(cost),
                  style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                ),
                TextSpan(
                  text:
                      ' this month, ${(cost * 100 / s.stableDebtMinor).toStringAsFixed(1)}% of it. '
                      'About ${rupees(cost * 12)} a year at this pace.',
                ),
              ],
            ),
            style: OrvText.small(l).copyWith(fontSize: 14, height: 1.5),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ Card dues

class _Dues extends ConsumerWidget {
  const _Dues();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final v = ref.watch(cardsViewProvider).value;
    final dues = v?['dues'] as J?;
    final rows = [for (final d in (dues?['dues'] as List?) ?? const []) d as J];
    if (rows.isEmpty) return const SizedBox.shrink();
    final now = ref.read(clockProvider)();
    final today = DateTime(now.year, now.month, now.day);
    final short = _n(dues!['shortMinor']);
    final plan = [for (final p in (dues['plan'] as List?) ?? const []) p as J];
    return Panel(
      title: 'Card dues, next 30 days',
      total: money(_n(dues['totalMinor'])),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, d) in rows.indexed)
            () {
              final on = DateTime.parse('${d['dueOn']}T12:00:00');
              final days = DateTime(on.year, on.month, on.day).difference(today).inDays;
              return MRow(
                first: i == 0,
                tile: Tile(soft: days <= 5 ? 'warning' : 'neutral', icon: LucideIcons.clock3),
                title: '${d['name']}',
                sub: weekDay(dayKey(on)),
                value: money(_n(d['leftMinor'])),
                valueSub: days <= 0
                    ? 'today'
                    : days == 1
                    ? 'tomorrow'
                    : '$days days',
                valueSubColour: days <= 5 ? l.c.warning : null,
              );
            }(),
          if (short > 0) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(14)),
              child: Text(
                'You’re ${money(short)} short of ${rows.length == 1
                    ? 'it'
                    : rows.length == 2
                    ? 'both'
                    : 'all ${rows.length}'}.'
                '${plan.isNotEmpty ? ' Cheapest way: take ${rupees(_n(plan.first['amountMinor']))} from ${plan.first['name']}.' : ''}',
                style: OrvText.small(l).copyWith(fontSize: 14, height: 1.45, color: l.c.text),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
