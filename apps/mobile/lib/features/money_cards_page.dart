import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../core/api.dart' show ApiError;
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/days.dart' show isCostOfDebt;
import '../money/hand.dart';
import '../money/money.dart';
import '../money/standing.dart';
import 'money_card_share.dart' show CardDetailsSheet, itemOf, openShare, openSharedLinks;
import 'money_cards.dart' show cardsViewProvider, J;
import 'money_hand.dart' show AccountSheet;
import 'money_import.dart' show SubTop;
import 'money_kit.dart';
import 'payment_sheet.dart' show openPayment;
import 'sheets.dart' show showGlassSheet;

/// Cards (boards PCards, PCard, PCash, PSelect): what is owed on cards and the limit left; cards by the limit they
/// share, each with what is used and when it is due; cards I borrow. A card opens on its own page; cash from a card is
/// written down with its cost kept apart; cards are chosen to share.

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
String _dueWords(String day) {
  final d = DateTime.parse('${day}T12:00:00');
  return '${_week[d.weekday - 1]} ${d.day} ${_months[d.month - 1]}';
}

String _short(DateTime d) => '${d.day} ${_months[d.month - 1]}';
int _n(Object? v) => (v as num? ?? 0).toInt();

class _Group {
  _Group(
    this.key,
    this.name,
    this.institution,
    this.cards,
    this.limitMinor,
    this.usedMinor,
    this.freeMinor,
    this.pooled,
  );
  final String key;
  final String name;
  final String? institution;
  final List<(AccountItem, int?)> cards;
  final int? limitMinor;
  final int usedMinor;
  final int? freeMinor;
  final bool pooled;
}

/// My cards by the limit they share: a pool and its cards, or a card on its own limit (as the web).
({List<_Group> groups, List<AccountItem> borrowed}) _cardGroups(Standing s, List<AccountItem> accounts) {
  final cards = accounts.where((a) => a.kind == 'card' && !a.archived).toList();
  int? used(String id) => s.accounts.where((x) => x.id == id).firstOrNull?.nowMinor;
  final groups = <_Group>[];
  for (final p in s.pools) {
    final inPool = cards.where((a) => a.poolId == p.id && a.holder == null).toList();
    if (inPool.isEmpty) continue;
    groups.add(
      _Group(
        p.id,
        p.name,
        inPool.first.institution,
        [for (final a in inPool) (a, used(a.id))],
        p.limitMinor,
        p.usedMinor ?? inPool.fold(0, (t, c) => t + (used(c.id) ?? 0)),
        p.freeMinor,
        true,
      ),
    );
  }
  for (final a in cards.where((a) => a.poolId == null && a.holder == null)) {
    final st = s.accounts.where((x) => x.id == a.id).firstOrNull;
    groups.add(
      _Group(
        a.id,
        a.name,
        a.institution,
        [(a, used(a.id))],
        st?.limitMinor ?? a.creditLimitMinor,
        used(a.id) ?? 0,
        st?.freeMinor,
        false,
      ),
    );
  }
  return (groups: groups, borrowed: cards.where((a) => a.holder != null).toList());
}

/// The free limit of a card: its pool's, when it shares one.
int? _freeOf(Standing s, AccountItem a) => a.poolId != null
    ? s.pools.where((p) => p.id == a.poolId).firstOrNull?.freeMinor
    : s.accounts.where((x) => x.id == a.id).firstOrNull?.freeMinor;

/// A card's face colour: its bank's for the first card of a bank, darker for the next ones.
Color _face(AccountItem a, List<AccountItem> all) {
  final same = all
      .where((x) => x.kind == 'card' && !x.archived && x.holder == null && x.institution == a.institution)
      .toList();
  return faceColour(a.institution, same.indexWhere((x) => x.id == a.id).clamp(0, 9), borrowed: a.holder != null);
}

String _shortName(AccountItem a) {
  final inst = a.institution;
  if (inst == null) return a.name;
  final s = a.name.replaceFirst(RegExp('^${RegExp.escape(inst)}\\s+', caseSensitive: false), '');
  return s.isEmpty ? a.name : s;
}

class CardsPage extends ConsumerWidget {
  const CardsPage({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final s = ref.watch(standingProvider);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final view = ref.watch(cardsViewProvider).value;
    final dues = [for (final d in ((view?['dues'] as J?)?['dues'] as List?) ?? const []) d as J];
    final (:groups, :borrowed) = _cardGroups(s, accounts);
    final limitLeft = groups.fold(0, (t, g) => t + ((g.freeMinor ?? 0) > 0 ? g.freeMinor! : 0));
    String? dueOf(List<String> ids) {
      final list = dues.where((d) => ids.contains(d['id']) && _n(d['leftMinor']) > 0).toList()
        ..sort((a, b) => '${a['dueOn']}'.compareTo('${b['dueOn']}'));
      return list.firstOrNull?['dueOn'] as String?;
    }

    final soon = DateTime.now().add(const Duration(days: 6));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Panel(
          label: 'Owed on cards ${money(s.onCardsMinor)}, limit left ${money(limitLeft)}',
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Figure(label: 'Owed on cards', value: money(s.onCardsMinor), size: 30),
                  ),
                  Expanded(
                    child: Figure(label: 'Limit left', value: money(limitLeft), size: 30),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              Row(
                children: [
                  Expanded(
                    child: MButton(
                      'Cash from card',
                      tone: 'primary',
                      icon: LucideIcons.banknote,
                      height: 48,
                      onTap: groups.isEmpty ? null : () => openCash(context),
                    ),
                  ),
                  const SizedBox(width: 10),
                  _Square(
                    icon: LucideIcons.plus,
                    label: 'Add a card',
                    onTap: () => showGlassSheet<void>(context, (_) => const AccountSheet()),
                  ),
                  const SizedBox(width: 10),
                  _Square(icon: LucideIcons.share2, label: 'Share card details', onTap: () => openSelect(context)),
                ],
              ),
            ],
          ),
        ),
        for (final g in groups)
          if (g.pooled)
            Panel(
              title: g.name,
              sub: '${g.cards.length} cards share this limit',
              aside: switch (dueOf([for (final c in g.cards) c.$1.id])) {
                final d? => MPill(
                  'Due ${_dueWords(d)}',
                  tone: DateTime.parse('${d}T12:00:00').isBefore(soon) ? 'warning' : 'neutral',
                ),
                _ => null,
              },
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 6),
                  LayoutBuilder(
                    builder: (context, box) {
                      final w = (box.maxWidth - 14) / 2;
                      return Wrap(
                        spacing: 14,
                        runSpacing: 14,
                        children: [
                          for (final (i, (a, used)) in g.cards.indexed)
                            SizedBox(
                              width: w,
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  _Card(account: a, all: accounts, width: w, name: _shortName(a)),
                                  const SizedBox(height: 10),
                                  KeyDot(
                                    colour: i == 0 ? ink.cards : ink.cards.withValues(alpha: 0.6),
                                    label: g.cards.any((c) => (c.$2 ?? 0) > 0) ? money(used ?? 0) : 'Not split yet',
                                  ),
                                ],
                              ),
                            ),
                        ],
                      );
                    },
                  ),
                  if (g.limitMinor != null && g.limitMinor! > 0) ...[
                    const SizedBox(height: 16),
                    Track(
                      height: 12,
                      parts: [
                        for (final (i, (_, used)) in g.cards.indexed)
                          if ((used ?? 0) > 0)
                            ((used ?? 0) / g.limitMinor!, i == 0 ? ink.cards : ink.cards.withValues(alpha: 0.6)),
                        // the bank's figure for the whole limit, not yet placed on a card
                        if (g.usedMinor - g.cards.fold(0, (t, c) => t + (c.$2 ?? 0)) > 0)
                          (
                            (g.usedMinor - g.cards.fold(0, (t, c) => t + (c.$2 ?? 0))) / g.limitMinor!,
                            ink.cards.withValues(alpha: 0.35),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: Text.rich(
                            TextSpan(
                              children: [
                                TextSpan(
                                  text: money(g.usedMinor),
                                  style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                                ),
                                TextSpan(text: ' of ${money(g.limitMinor!)}'),
                              ],
                            ),
                            style: OrvText.small(l).copyWith(fontSize: 14.5),
                          ),
                        ),
                        if (g.freeMinor != null)
                          Text.rich(
                            TextSpan(
                              children: [
                                TextSpan(
                                  text: money(g.freeMinor!),
                                  style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                                ),
                                const TextSpan(text: ' free'),
                              ],
                            ),
                            style: OrvText.small(l).copyWith(fontSize: 14.5),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            )
          else
            () {
              final (a, used) = g.cards.first;
              final due = dueOf([a.id]);
              return Panel(
                label: a.name,
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Row(
                  children: [
                    _Card(account: a, all: accounts, width: 124, plain: true),
                    const SizedBox(width: 18),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            accountLabel(a),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                          ),
                          Text(
                            due != null ? 'Due ${_dueWords(due)}' : 'Nothing due',
                            style: OrvText.small(l).copyWith(fontSize: 14.5),
                          ),
                          const SizedBox(height: 10),
                          if (g.limitMinor != null && g.limitMinor! > 0)
                            Track(height: 10, parts: [((used ?? 0) / g.limitMinor!, ink.cards)]),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              Expanded(
                                child: Text.rich(
                                  TextSpan(
                                    children: [
                                      TextSpan(
                                        text: money(used ?? 0),
                                        style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                                      ),
                                      const TextSpan(text: ' used'),
                                    ],
                                  ),
                                  style: OrvText.small(l).copyWith(fontSize: 14.5),
                                ),
                              ),
                              if (g.freeMinor != null)
                                Text('${money(g.freeMinor!)} free', style: OrvText.small(l).copyWith(fontSize: 14.5)),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              );
            }(),
        if (borrowed.isNotEmpty)
          Panel(
            title: 'Cards I borrow',
            child: Column(
              children: [
                for (final (i, a) in borrowed.indexed)
                  MRow(
                    first: i == 0,
                    tile: Tile(colour: _face(a, accounts), letter: initialOf(a.name, a.institution), size: 32),
                    title: a.name,
                    sub: 'Only what I used',
                    value: money(s.accounts.where((x) => x.id == a.id).firstOrNull?.nowMinor ?? 0),
                    onTap: () => openCard(context, a.id),
                  ),
              ],
            ),
          ),
        if (groups.isEmpty && borrowed.isEmpty)
          Panel(
            child: Text(
              'Add a card and ORVYN keeps what’s used on it, its limit and its pay-by day. Cards of one bank can share a '
              'limit.',
              style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
            ),
          ),
      ],
    );
  }
}

class _Square extends StatelessWidget {
  const _Square({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Press(
        onTap: onTap,
        child: Container(
          width: 56,
          height: 48,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: l.c.surface,
            borderRadius: BorderRadius.circular(17),
            border: Border.all(color: l.c.lineStrong),
          ),
          child: Icon(icon, size: 22, color: l.c.text),
        ),
      ),
    );
  }
}

/// A card face that opens the card; held, it starts choosing cards to share.
class _Card extends StatelessWidget {
  const _Card({required this.account, required this.all, required this.width, this.name, this.plain = false});
  final AccountItem account;
  final List<AccountItem> all;
  final double width;
  final String? name;
  final bool plain;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: '${account.name}${account.last4 != null ? ' ending ${account.last4}' : ''}. Hold to choose cards to share',
    excludeSemantics: true,
    child: GestureDetector(
      onLongPress: () {
        unawaited(HapticFeedback.mediumImpact());
        openSelect(context, first: account.id);
      },
      child: Press(
        onTap: () => openCard(context, account.id),
        child: CardFace(
          bank: plain ? null : account.institution,
          colour: _face(account, all),
          name: plain ? null : name,
          last4: plain ? null : account.last4,
          network: account.data['network'] as String?,
          width: width,
          chip: !plain,
        ),
      ),
    ),
  );
}

// ------------------------------------------------------------------ choose cards to share

Future<void> openSelect(BuildContext context, {String? first}) => Navigator.of(
  context,
  rootNavigator: true,
).push(MaterialPageRoute<void>(builder: (_) => SelectCardsScreen(first: first)));

class SelectCardsScreen extends ConsumerStatefulWidget {
  const SelectCardsScreen({super.key, this.first});
  final String? first;
  @override
  ConsumerState<SelectCardsScreen> createState() => _SelectCardsScreenState();
}

class _SelectCardsScreenState extends ConsumerState<SelectCardsScreen> {
  late final _chosen = <String>{?widget.first};

  void _toggle(String id) {
    unawaited(HapticFeedback.selectionClick());
    setState(() => _chosen.contains(id) ? _chosen.remove(id) : _chosen.add(id));
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final cards = accounts.where((a) => a.kind == 'card' && !a.archived).toList()
      ..sort((a, b) => (a.holder == null ? 0 : 1).compareTo(b.holder == null ? 0 : 1));
    final bottom = MediaQuery.paddingOf(context).bottom;
    final n = _chosen.length;
    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(
            n == 0 ? 'Choose cards' : '$n card${n == 1 ? '' : 's'} chosen',
            aside: TextButton(
              onPressed: () => setState(
                () => _chosen.length == cards.length ? _chosen.clear() : _chosen.addAll([for (final c in cards) c.id]),
              ),
              child: Text(
                _chosen.length == cards.length ? 'None' : 'All',
                style: OrvText.body(l).copyWith(color: l.c.text2),
              ),
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 20),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 0, 4, 14),
                  child: Text(
                    'Hold any card on the Cards tab to start choosing. Only cards with details in your Vault can be shared.',
                    style: OrvText.small(l).copyWith(fontSize: 15, height: 1.5),
                  ),
                ),
                for (final a in cards)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Semantics(
                      checked: _chosen.contains(a.id),
                      label: a.name,
                      excludeSemantics: true,
                      child: Press(
                        radius: 22,
                        onTap: () => _toggle(a.id),
                        child: AnimatedContainer(
                          duration: OrvTokens.durationFast,
                          padding: const EdgeInsets.fromLTRB(16, 14, 18, 14),
                          decoration: BoxDecoration(
                            color: l.c.surface,
                            borderRadius: BorderRadius.circular(22),
                            border: Border.all(
                              color: _chosen.contains(a.id) ? l.c.accentFill : l.c.line,
                              width: _chosen.contains(a.id) ? 1.6 : 1,
                            ),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 86,
                                height: 48,
                                decoration: BoxDecoration(
                                  color: _face(a, accounts),
                                  borderRadius: BorderRadius.circular(9),
                                  boxShadow: const [
                                    BoxShadow(color: Color(0x22000000), blurRadius: 8, offset: Offset(0, 3)),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 16),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      a.name,
                                      style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                                    ),
                                    Text(
                                      [
                                        if (a.last4 != null) '··${a.last4}',
                                        if (a.holder != null) 'borrowed',
                                      ].join(', '),
                                      style: OrvText.small(l).copyWith(fontSize: 14.5),
                                    ),
                                  ],
                                ),
                              ),
                              AnimatedContainer(
                                duration: OrvTokens.durationFast,
                                width: 32,
                                height: 32,
                                decoration: BoxDecoration(
                                  color: _chosen.contains(a.id) ? l.c.accentFill : l.c.surface,
                                  borderRadius: BorderRadius.circular(9),
                                  border: Border.all(color: _chosen.contains(a.id) ? l.c.accentFill : l.c.lineStrong),
                                ),
                                child: _chosen.contains(a.id)
                                    ? Icon(LucideIcons.check, size: 20, color: l.c.onAccent)
                                    : null,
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
          Container(
            padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 14),
            decoration: BoxDecoration(
              color: l.c.surface,
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: MButton(
              n == 0 ? 'Choose a card' : 'Share $n card${n == 1 ? '' : 's'}',
              tone: 'primary',
              icon: LucideIcons.share2,
              height: 48,
              onTap: n == 0
                  ? null
                  : () => openShare(context, [
                      for (final c in cards)
                        if (_chosen.contains(c.id)) c.id,
                    ]),
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ one card

Future<void> openCard(BuildContext context, String id) {
  unawaited(HapticFeedback.selectionClick());
  return Navigator.of(context, rootNavigator: true).push(MaterialPageRoute<void>(builder: (_) => CardScreen(id: id)));
}

class CardScreen extends ConsumerWidget {
  const CardScreen({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final a = accounts.where((x) => x.id == id).firstOrNull;
    if (a == null) {
      return Scaffold(
        backgroundColor: l.c.bg,
        body: const Column(children: [SubTop('Card')]),
      );
    }
    final s = ref.watch(standingProvider);
    final used = s.accounts.where((x) => x.id == id).firstOrNull?.nowMinor;
    final view = ref.watch(cardsViewProvider).value;
    final due = [
      for (final d in ((view?['dues'] as J?)?['dues'] as List?) ?? const [])
        if ((d as J)['id'] == id) d,
    ].firstOrNull;
    final item = itemOf(ref, a);
    final f = item?.fields ?? const <String, String>{};
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final groups = ref.watch(groupsProvider).value ?? const <MoneyRow>[];
    final on = txs.where((t) => t.accountId == id || t.toAccountId == id).take(30).toList();
    final w = MediaQuery.sizeOf(context).width - 28;

    String what(TxItem t) {
      final when = _short(t.occurredAt);
      if (t.groupId != null) {
        final g = groups.where((x) => x.id == t.groupId).firstOrNull;
        final to = accounts.where((x) => x.id == g?.data['toAccountId']).firstOrNull;
        final state = g?.data['state'] == 'arrived' ? 'arrived' : 'on the way';
        return '$when, ${money(_n(g?.data['expectedMinor']))}${to != null ? ' to ${to.name}' : ''}, $state';
      }
      if (t.toAccountId == id) return '$when, bill paid';
      final c = cats.where((x) => x.id == t.categoryId).firstOrNull;
      if (isCostOfDebt(t.merchant)) return '$when, Cost of debt';
      return '$when, ${c?.name ?? 'Not filed'}';
    }

    Widget detail(String label, String value) => Container(
      padding: const EdgeInsets.symmetric(vertical: 14),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: l.c.line)),
      ),
      child: Row(
        children: [
          SizedBox(width: 110, child: Text(label, style: OrvText.small(l).copyWith(fontSize: 14.5))),
          Expanded(
            child: Text(
              value,
              style: OrvText.body(l).copyWith(fontSize: 15, fontFeatures: const [FontFeature.tabularFigures()]),
            ),
          ),
        ],
      ),
    );

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(
            a.name,
            aside: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  tooltip: 'Share details',
                  icon: Icon(LucideIcons.share2, color: l.c.text2),
                  onPressed: () => openShare(context, [a.id]),
                ),
                IconButton(
                  tooltip: 'Edit card',
                  icon: Icon(LucideIcons.pencil, color: l.c.text2),
                  onPressed: () => showGlassSheet<void>(context, (_) => AccountSheet(account: a, nowMinor: used)),
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(context).bottom + 40),
              children: [
                CardFace(
                  bank: a.institution,
                  colour: _face(a, accounts),
                  name: a.name,
                  sub: (f['holder'] ?? a.holder)?.toUpperCase(),
                  last4: a.last4,
                  network: a.data['network'] as String?,
                  width: w,
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: MButton(
                        'Share details',
                        icon: LucideIcons.share2,
                        height: 48,
                        onTap: () => openShare(context, [a.id]),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: MButton(
                        'Shared links',
                        icon: LucideIcons.link,
                        height: 48,
                        onTap: () => openSharedLinks(context),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Panel(
                  title: 'Card details',
                  aside: MButton(
                    item == null ? 'Add' : 'Open',
                    icon: item == null ? LucideIcons.plus : LucideIcons.lockOpen,
                    height: 42,
                    onTap: () => showGlassSheet<void>(context, (_) => CardDetailsSheet(account: a)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (item == null)
                        Text(
                          'Number, expiry, CVV and photos, kept in your Vault. Only your devices can read them.',
                          style: OrvText.small(l).copyWith(fontSize: 15, height: 1.5),
                        )
                      else ...[
                        detail('Number', '•••• •••• •••• ${a.last4 ?? '••••'}'),
                        detail('Valid till', '••/••'),
                        detail('CVV', '•••'),
                        if ((f['pin'] ?? '').isNotEmpty) detail('PIN', '••••'),
                        const SizedBox(height: 8),
                        Text(
                          'Kept in your Vault. They open with your fingerprint or Vault password, and close again after '
                          '30 seconds.',
                          style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.5),
                        ),
                      ],
                    ],
                  ),
                ),
                Panel(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Figure(label: 'Used on this card', value: money(used ?? 0), size: 28),
                          ),
                          if (due != null)
                            Expanded(
                              child: Figure(
                                label: 'Bill, due ${_dueWords(due['dueOn'] as String)}',
                                value: money(_n(due['leftMinor'])),
                                size: 28,
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Row(
                        children: [
                          if (a.holder == null) ...[
                            Expanded(
                              child: MButton(
                                'Cash from it',
                                icon: LucideIcons.banknote,
                                height: 48,
                                onTap: () => openCash(context, card: a.id),
                              ),
                            ),
                            const SizedBox(width: 12),
                          ],
                          Expanded(
                            child: MButton(
                              'Bill paid',
                              icon: LucideIcons.check,
                              height: 48,
                              onTap: () => showGlassSheet<void>(
                                context,
                                (_) => _PaidSheet(card: a, suggested: due != null ? _n(due['leftMinor']) : (used ?? 0)),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                Panel(
                  title: 'On this card',
                  child: Column(
                    children: [
                      if (on.isEmpty) Text('Nothing yet.', style: OrvText.small(l)),
                      for (final (i, t) in on.indexed)
                        MRow(
                          first: i == 0,
                          title: t.groupId != null ? 'Cash from card' : (t.label.isNotEmpty ? t.label : 'Payment'),
                          sub: what(t),
                          value: '${t.toAccountId == id || t.credit ? '+' : '−'}${money(t.amountMinor)}',
                          valueColour: t.toAccountId == id || t.credit ? l.c.success : null,
                          onTap: () => openPayment(context, tx: t),
                        ),
                    ],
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

/// "I paid the bill": a move from my bank to the card. Never spending; Undo takes it back.
class _PaidSheet extends ConsumerStatefulWidget {
  const _PaidSheet({required this.card, required this.suggested});
  final AccountItem card;
  final int suggested;
  @override
  ConsumerState<_PaidSheet> createState() => _PaidSheetState();
}

class _PaidSheetState extends ConsumerState<_PaidSheet> {
  late final _v = TextEditingController(text: widget.suggested > 0 ? '${widget.suggested ~/ 100}' : '');
  String? _from;
  @override
  void dispose() {
    _v.dispose();
    super.dispose();
  }

  int? get _m {
    final d = double.tryParse(_v.text.replaceAll(RegExp(r'[₹,\s]'), ''));
    return d == null || d <= 0 ? null : (d * 100).round();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final banks = (ref.watch(accountsProvider).value ?? const <AccountItem>[])
        .where((a) => !a.archived && (a.kind == 'bank' || a.kind == 'upi' || a.kind == 'wallet'))
        .toList();
    final from = _from ?? banks.firstOrNull?.id;
    Future<void> save() async {
      final m = _m;
      if (m == null || from == null) return;
      final toaster = Toaster.of(context);
      Navigator.of(context).pop();
      unawaited(HapticFeedback.lightImpact());
      final actions = ref.read(moneyActionsProvider);
      final id = await actions.add({
        'amountMinor': m,
        'direction': 'debit',
        'accountId': from,
        'toAccountId': widget.card.id,
        'transfer': true,
        'merchant': '${widget.card.name} bill',
        'occurredAt': DateTime.now().toUtc().toIso8601String(),
        'reviewed': true,
      });
      toaster.show(
        '${money(m)} paid to ${widget.card.name}',
        body: 'A move between your own accounts, never spending',
        tone: ToastTone.success,
        action: 'Undo',
        onAction: () => actions.remove(id),
      );
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('I paid the bill', style: OrvText.title2(l)),
          Text('From which account?', style: OrvText.small(l)),
          const SizedBox(height: 8),
          for (final (i, b) in banks.indexed)
            MRow(
              first: i == 0,
              tile: Tile(
                bank: b.institution,
                colour: bankColour(b.institution, kind: b.kind),
                letter: initialOf(b.name, b.institution),
              ),
              title: accountLabel(b),
              trailing: Icon(
                b.id == from ? LucideIcons.circleCheck : LucideIcons.circle,
                color: b.id == from ? l.c.accentFill : l.c.text3,
              ),
              onTap: () => setState(() => _from = b.id),
            ),
          const SizedBox(height: 10),
          TextField(
            controller: _v,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            decoration: mField(l, prefix: '₹ ', hint: 'Amount'),
          ),
          const SizedBox(height: 16),
          MButton('Bill paid', tone: 'primary', onTap: _m == null || from == null ? null : save),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ cash from a card

/// [amountMinor] and [forIpos] come from the IPO month plan: the amount filled in, and marked for IPOs.
Future<void> openCash(BuildContext context, {String? card, int? amountMinor, bool forIpos = false}) =>
    Navigator.of(context, rootNavigator: true).push(
      MaterialPageRoute<void>(
        builder: (_) => CashScreen(card: card, amountMinor: amountMinor, forIpos: forIpos),
      ),
    );

class CashScreen extends ConsumerStatefulWidget {
  const CashScreen({super.key, this.card, this.amountMinor, this.forIpos = false});
  final String? card;
  final int? amountMinor;
  final bool forIpos;
  @override
  ConsumerState<CashScreen> createState() => _CashScreenState();
}

class _CashScreenState extends ConsumerState<CashScreen> {
  String? _card;
  String? _to;
  late final _amount = TextEditingController(
    text: widget.amountMinor == null ? '' : '${(widget.amountMinor! / 100).round()}',
  );
  final _charge = TextEditingController();
  bool _busy = false;

  /// spec 0035 §7: taken for IPOs, its cost is a cost of that month's IPOs (the cash stays card debt)
  late bool _forIpos = widget.forIpos;
  final _purpose = <String, bool>{};

  @override
  void dispose() {
    _amount.dispose();
    _charge.dispose();
    super.dispose();
  }

  void _pick(AccountItem a) {
    unawaited(HapticFeedback.selectionClick());
    setState(() {
      _card = a.id;
      final bp = (a.data['cashChargeBp'] as num?)?.toInt() ?? 200;
      _charge.text = (bp / 100).toStringAsFixed(bp % 100 == 0 ? 0 : 2);
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final cards = accounts.where((a) => a.kind == 'card' && !a.archived && a.holder == null).toList()
      ..sort((a, b) => (_freeOf(s, b) ?? 0).compareTo(_freeOf(s, a) ?? 0));
    final banks = accounts
        .where((a) => !a.archived && (a.kind == 'bank' || a.kind == 'wallet' || a.kind == 'upi'))
        .toList();
    if (_card == null && cards.isNotEmpty) {
      final first = cards.where((c) => c.id == widget.card).firstOrNull ?? cards.first;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _card == null) _pick(first);
      });
    }
    final acc = cards.where((c) => c.id == _card).firstOrNull;
    final to = banks.where((b) => b.id == (_to ?? banks.firstOrNull?.id)).firstOrNull;
    final taken = ((double.tryParse(_amount.text.replaceAll(RegExp(r'[₹,\s]'), '')) ?? 0) * 100).round();
    final bp = ((double.tryParse(_charge.text.replaceAll(',', '.')) ?? -1) * 100).round();
    final okBp = bp >= 0 && bp <= 2000;
    final cost = okBp ? (taken * bp / 10000).round() : 0;
    final arrives = (taken - cost).clamp(0, 1 << 50);
    final free = acc == null ? null : _freeOf(s, acc);
    final bottom = MediaQuery.paddingOf(context).bottom;

    Future<void> record() async {
      if (acc == null || taken <= 0 || !okBp) return;
      setState(() => _busy = true);
      final toaster = Toaster.of(context);
      final nav = Navigator.of(context);
      final actions = ref.read(moneyActionsProvider);
      final sync = ref.read(syncProvider);
      final api = ref.read(apiProvider);
      String? chargeId;
      try {
        chargeId = await actions.add({
          'amountMinor': taken,
          'direction': 'debit',
          'accountId': acc.id,
          'merchant': 'Cash from card',
          'occurredAt': DateTime.now().toUtc().toIso8601String(),
          'reviewed': true,
        });
        await sync.sync().catchError((Object _) {});
        final r = await api.post<Map<String, dynamic>>('/money/cash', {
          'chargeIds': [chargeId],
          'expectedMinor': arrives,
          'toAccountId': ?to?.id,
          if (_forIpos) 'purpose': 'ipo',
        });
        unawaited(sync.sync().catchError((Object _) {}));
        ref.invalidate(cardsViewProvider);
        unawaited(HapticFeedback.mediumImpact());
        final id = chargeId;
        toaster.show(
          '${money(arrives)} on the way',
          body: 'Cost ${money(_n(r['costMinor'] ?? cost))}, kept apart from spending',
          tone: ToastTone.success,
          action: 'Undo',
          onAction: () async {
            await api.post<Map<String, dynamic>>('/money/cash/${r['id']}/undo', const {});
            await actions.remove(id);
            unawaited(sync.sync().catchError((Object _) {}));
          },
        );
        nav.pop();
      } on Exception catch (e) {
        if (chargeId != null) await actions.remove(chargeId).catchError((Object _) {});
        if (mounted) setState(() => _busy = false);
        toaster.show('Not written down', body: e is ApiError ? e.message : null, tone: ToastTone.danger);
      }
    }

    Widget field(TextEditingController c, String label, {bool big = false}) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: OrvText.small(l).copyWith(fontSize: 14.5)),
        const SizedBox(height: 8),
        TextField(
          controller: c,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          onChanged: (_) => setState(() {}),
          decoration: mField(l),
          style: OrvText.title(l).copyWith(fontSize: big ? 28 : 26, fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ],
    );

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          const SubTop('Cash from card'),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 20),
              children: [
                Panel(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('From', style: OrvText.small(l).copyWith(fontSize: 14.5)),
                      const SizedBox(height: 10),
                      for (final c in cards)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Semantics(
                            selected: c.id == _card,
                            button: true,
                            label: c.name,
                            excludeSemantics: true,
                            child: Press(
                              radius: 18,
                              onTap: () => _pick(c),
                              child: AnimatedContainer(
                                duration: OrvTokens.durationFast,
                                padding: const EdgeInsets.all(14),
                                decoration: BoxDecoration(
                                  color: c.id == _card ? l.c.accentSoft : l.c.surface,
                                  borderRadius: BorderRadius.circular(18),
                                  border: Border.all(
                                    color: c.id == _card ? l.c.accentFill : l.c.line,
                                    width: c.id == _card ? 1.5 : 1,
                                  ),
                                ),
                                child: Row(
                                  children: [
                                    Tile(
                                      colour: _face(c, accounts),
                                      letter: initialOf(c.name, c.institution),
                                      size: 32,
                                    ),
                                    const SizedBox(width: 14),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            c.name,
                                            style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                                          ),
                                          Text(
                                            _freeOf(s, c) == null ? 'Limit not known' : '${money(_freeOf(s, c)!)} free',
                                            style: OrvText.small(l).copyWith(fontSize: 15),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      const SizedBox(height: 8),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(flex: 5, child: field(_amount, 'Taken on the card, ₹', big: true)),
                          const SizedBox(width: 14),
                          Expanded(flex: 3, child: field(_charge, 'Charge, %')),
                        ],
                      ),
                      if (free != null && taken > 0) ...[
                        const SizedBox(height: 10),
                        Text(
                          free - taken >= 0
                              ? '${money(free - taken)} of the limit left after this'
                              : '${money(taken - free)} more than the limit left',
                          style: OrvText.small(l).copyWith(fontSize: 15, color: free - taken >= 0 ? null : l.c.danger),
                        ),
                      ],
                      const SizedBox(height: 18),
                      Container(
                        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                        decoration: BoxDecoration(
                          color: l.c.sunken.withValues(alpha: 0.6),
                          borderRadius: BorderRadius.circular(18),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Semantics(
                                button: banks.length > 1,
                                label: 'Arrives ${money(arrives)} in ${to == null ? 'a bank' : accountLabel(to)}',
                                excludeSemantics: true,
                                child: GestureDetector(
                                  onTap: banks.length < 2
                                      ? null
                                      : () async {
                                          final picked = await showGlassSheet<String>(
                                            context,
                                            (ctx) => Padding(
                                              padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                                              child: Column(
                                                mainAxisSize: MainAxisSize.min,
                                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                                children: [
                                                  Text('It arrives in', style: OrvText.title2(ctx.orv)),
                                                  for (final (i, b) in banks.indexed)
                                                    MRow(
                                                      first: i == 0,
                                                      tile: Tile(
                                                        bank: b.institution,
                                                        colour: bankColour(b.institution, kind: b.kind),
                                                        letter: initialOf(b.name, b.institution),
                                                      ),
                                                      title: accountLabel(b),
                                                      onTap: () => Navigator.of(ctx).pop(b.id),
                                                    ),
                                                ],
                                              ),
                                            ),
                                          );
                                          if (picked != null) setState(() => _to = picked);
                                        },
                                  child: Figure(
                                    label: 'Arrives',
                                    value: money(arrives),
                                    sub: to == null ? null : 'in ${accountLabel(to)}',
                                    size: 28,
                                  ),
                                ),
                              ),
                            ),
                            Expanded(
                              child: Figure(
                                label: 'Costs',
                                value: money(cost),
                                sub: _forIpos ? 'a cost of this month’s IPOs' : 'cost of debt',
                                colour: l.c.warning,
                                size: 28,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'For IPOs',
                                  style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                                ),
                                Text(
                                  'Its cost is split over this month’s IPO rounds. The cash is still card debt.',
                                  style: OrvText.small(l).copyWith(fontSize: 14),
                                ),
                              ],
                            ),
                          ),
                          Switch(
                            key: const Key('cash-for-ipos'),
                            value: _forIpos,
                            onChanged: (v) => setState(() => _forIpos = v),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                _LastTimes(purpose: _purpose, onChanged: () => setState(() {})),
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        const TextSpan(text: 'In hand after this: '),
                        TextSpan(
                          text: money(s.inHandMinor - cost),
                          style: TextStyle(fontWeight: FontWeight.w600, color: l.c.text),
                        ),
                        const TextSpan(text: '. It waits under On the way until your bank says it arrived.'),
                      ],
                    ),
                    style: OrvText.small(l).copyWith(fontSize: 15, height: 1.5),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: EdgeInsets.fromLTRB(14, 10, 14, bottom + 14),
            child: MButton(
              'Record it',
              tone: 'primary',
              height: 48,
              busy: _busy,
              onTap: acc == null || taken <= 0 || !okBp ? null : record,
            ),
          ),
        ],
      ),
    );
  }
}

/// The last cash taken from cards, each with "For IPOs" (spec 0035 §7): said here, its cost moves to the IPO rounds.
class _LastTimes extends ConsumerWidget {
  const _LastTimes({required this.purpose, required this.onChanged});
  final Map<String, bool> purpose;
  final VoidCallback onChanged;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final groups =
        (ref.watch(groupsProvider).value ?? const <MoneyRow>[]).where((g) => g.data['state'] != 'cancelled').toList()
          ..sort((a, b) => '${b.data['chargedAt']}'.compareTo('${a.data['chargedAt']}'));
    if (groups.isEmpty) return const SizedBox.shrink();
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    return Panel(
      title: 'Last times',
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
      child: Column(
        children: [
          for (final g in groups.take(6))
            Builder(
              builder: (context) {
                final ids = [for (final x in (g.data['chargeIds'] as List? ?? const [])) '$x'];
                final charges = txs.where((t) => ids.contains(t.id)).toList();
                final charged = charges.fold<int>(0, (s, t) => s + t.amountMinor);
                final card = accounts.where((a) => a.id == charges.firstOrNull?.accountId).firstOrNull;
                final on = purpose[g.id] ?? g.data['purpose'] == 'ipo';
                final label = '${money(charged)} from ${card?.name ?? 'a card'}';
                Future<void> set(bool v) async {
                  purpose[g.id] = v;
                  onChanged();
                  final toaster = Toaster.of(context);
                  try {
                    await ref.read(apiProvider).post<dynamic>('/money/cash/${g.id}/purpose', {
                      'purpose': v ? 'ipo' : null,
                    });
                    unawaited(ref.read(syncProvider).sync().catchError((Object _) {}));
                  } on Exception catch (e) {
                    purpose[g.id] = !v;
                    onChanged();
                    toaster.show('Not changed', body: e is ApiError ? e.message : null, tone: ToastTone.danger);
                  }
                }

                return Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(label, style: OrvText.body(l).copyWith(fontSize: 15)),
                          Text(
                            '${_short(DateTime.parse('${g.data['chargedAt']}').toLocal())}'
                            '${on ? ' · for IPOs' : ''}',
                            style: OrvText.small(l).copyWith(fontSize: 14),
                          ),
                        ],
                      ),
                    ),
                    Semantics(
                      label: 'For IPOs: $label',
                      child: Switch(key: Key('cash-ipo-${g.id}'), value: on, onChanged: (v) => unawaited(set(v))),
                    ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}
