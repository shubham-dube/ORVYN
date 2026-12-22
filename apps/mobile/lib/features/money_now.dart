import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';

import '../app/state.dart' show clockProvider;
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/hand.dart';
import '../money/money.dart';
import '../money/standing.dart';
import 'money_cards.dart';
import 'money_hand.dart' show AccountSheet;
import 'money_history.dart';
import 'money_manage.dart' show toMinor;
import 'money_ui.dart';
import 'payment_sheet.dart' show accountIcon;
import 'sheets.dart';

/// Now (spec 0034 §1, §3, §6): what's in hand, where it is, and Check balances — the same rules and words as the web.
/// In hand = My money + Stable debt − On cards; each figure says how it is known; after 3 days, "check it".

String signedMoney(int m) => '${m < 0 ? '−' : ''}${formatMoney(m.abs())}';
String _rupees(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2);
String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
int? _minor(String s) {
  final t = s.replaceAll(RegExp(r'[,₹\s]'), '').replaceAll('−', '-');
  if (t.isEmpty || t == '-') return null;
  final n = double.tryParse(t);
  return n == null ? null : (n * 100).round();
}

const _sources = {'statement': 'Statement', 'person': 'You checked', 'sms': 'Bank SMS', 'mail': 'Bank mail'};

/// "Bank SMS, 2:14 pm" or "You checked, 4 days ago".
String howKnown(BuildContext context, Known? k, DateTime now) {
  if (k == null) return 'Not known yet';
  final at = DateTime.parse(k.at).toLocal();
  final what = _sources[k.source] ?? 'Known';
  if (at.millisecondsSinceEpoch < 86400000) return what;
  final days = now.difference(at).inDays;
  final sameDay = at.year == now.year && at.month == now.month && at.day == now.day;
  final when = sameDay
      ? MaterialLocalizations.of(context).formatTimeOfDay(TimeOfDay.fromDateTime(at))
      : (days <= 1 ? 'yesterday' : '$days days ago');
  return '$what, $when';
}

/// The number, the two bars and its three parts.
class NowSummary extends ConsumerWidget {
  const NowSummary({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final top = [s.onCardsMinor, s.myMoneyMinor + s.stableDebtMinor, 1].reduce((a, b) => a > b ? a : b);
    double w(int m) => (m / top).clamp(0, 1).toDouble();
    Widget part(String label, int minor, Color dot) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
              ),
              const SizedBox(width: 5),
              Flexible(
                child: Text(label, style: OrvText.caption(l), overflow: TextOverflow.ellipsis),
              ),
            ],
          ),
          Text(
            signedMoney(minor),
            style: OrvText.body(
              l,
            ).copyWith(fontWeight: FontWeight.w700, fontSize: 14, fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ],
      ),
    );
    Widget bar(List<(double, Color)> parts) => ClipRRect(
      borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
      child: Container(
        height: 10,
        color: l.c.track,
        child: LayoutBuilder(
          builder: (context, box) => Row(
            children: [
              for (final (i, (share, color)) in parts.indexed) ...[
                if (i > 0) const SizedBox(width: 2),
                Container(width: share * (box.maxWidth - 2.0 * (parts.length - 1)), color: color),
              ],
            ],
          ),
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(s.short ? 'SHORT' : 'IN HAND', style: OrvText.label(l).copyWith(color: s.short ? l.c.danger : null)),
        Semantics(
          label: '${s.short ? 'Short' : 'In your hand'}: ${signedMoney(s.inHandMinor)}',
          excludeSemantics: true,
          child: Text(
            signedMoney(s.inHandMinor),
            style: OrvText.display(l).copyWith(color: s.short ? l.c.danger : l.c.text),
          ),
        ),
        const SizedBox(height: 10),
        Semantics(
          label:
              'My money ${signedMoney(s.myMoneyMinor)} and stable debt ${signedMoney(s.stableDebtMinor)} '
              'against ${signedMoney(s.onCardsMinor)} on cards',
          excludeSemantics: true,
          child: Column(
            children: [
              bar([(w(s.myMoneyMinor), l.c.success), (w(s.stableDebtMinor), l.accent)]),
              const SizedBox(height: 5),
              bar([(w(s.onCardsMinor), l.c.danger)]),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            part('My money', s.myMoneyMinor, l.c.success),
            part('Stable debt', s.stableDebtMinor, l.accent),
            part('On cards', -s.onCardsMinor, l.c.danger),
          ],
        ),
        const SizedBox(height: 8),
        Text.rich(
          TextSpan(
            children: [
              if (s.expectedMinor > 0) ...[
                const TextSpan(text: 'After what’s coming '),
                TextSpan(
                  text: signedMoney(s.afterExpectedMinor),
                  style: TextStyle(fontWeight: FontWeight.w700, color: l.c.text),
                ),
                const TextSpan(text: '   ·   '),
              ],
              const TextSpan(text: 'All debt cleared '),
              TextSpan(
                text: signedMoney(s.allClearedMinor),
                style: TextStyle(fontWeight: FontWeight.w700, color: l.c.text),
              ),
            ],
          ),
          style: OrvText.muted(l).copyWith(fontSize: 12.5),
        ),
      ],
    );
  }
}

/// Where every rupee is (spec 0034 §12): accounts, cards by their shared limit, loans; stable debt and what's coming.
class NowSheet extends ConsumerWidget {
  const NowSheet({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final now = ref.read(clockProvider)();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    AccountItem? item(String id) => accounts.where((a) => a.id == id).firstOrNull;
    Widget row(AccountStanding a, {bool inset = false}) => InkWell(
      onTap: () => showGlassSheet<void>(context, (_) => AccountSheet(account: item(a.id), nowMinor: a.nowMinor)),
      child: Padding(
        padding: EdgeInsets.fromLTRB(inset ? 22 : 0, 9, 0, 9),
        child: Row(
          children: [
            Icon(accountIcon(a.kind), size: 18, color: l.c.text2),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    a.borrowed == null ? a.name : '${a.name} · ${a.borrowed}’s, my part',
                    style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14.5),
                  ),
                  Text(
                    a.poolId != null && a.known == null
                        ? 'Counted in the shared limit'
                        : [
                            howKnown(context, a.known, now),
                            if (a.stale && a.known != null) 'check it',
                            if (a.freeMinor != null && a.poolId == null) '${formatMoney(a.freeMinor!)} free',
                          ].join(' · '),
                    style: OrvText.muted(l)
                        .copyWith(fontSize: 12, color: a.stale && a.poolId == null ? l.c.warning : null),
                  ),
                ],
              ),
            ),
            Text(
              a.nowMinor == null ? '—' : signedMoney(a.side == 'mine' ? a.nowMinor! : -a.nowMinor!),
              style: OrvText.body(l).copyWith(
                fontWeight: FontWeight.w700,
                color: a.nowMinor == null ? l.c.text3 : null,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
      ),
    );
    Widget group(String title, int total, List<Widget> rows) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 14, 2, 6),
          child: Row(
            children: [
              Expanded(child: Text(title.toUpperCase(), style: OrvText.label(l))),
              Text(signedMoney(total), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 13)),
            ],
          ),
        ),
        SheetCard(
          children: [
            for (final (i, r) in rows.indexed) ...[if (i > 0) const SheetRule(), r],
          ],
        ),
      ],
    );
    final mine = s.accounts.where((a) => a.side == 'mine').toList();
    final loose = s.accounts.where((a) => a.side == 'card' && a.poolId == null).toList();
    final loans = s.accounts.where((a) => a.side == 'loan').toList();
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: s.short ? 'Short' : 'In hand',
          subtitle: 'My money + Stable debt − On cards. Payments move each figure from where it was last known.',
          trailing: IconButton(
            tooltip: 'Add an account',
            icon: Icon(LucideIcons.plus, color: l.accent),
            onPressed: () => showGlassSheet<void>(context, (_) => const AccountSheet()),
          ),
        ),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            children: [
              if (s.anyKnown)
                const NowSummary()
              else
                Text(
                  accounts.isEmpty
                      ? 'Add your bank accounts, cards and cash with +. Bank messages keep them right after that.'
                      : 'Tell ORVYN what’s in your accounts and on your cards once, with Check balances.',
                  style: OrvText.muted(l),
                ),
              if (mine.isNotEmpty || s.onTheWayMinor > 0)
                group('My money', s.myMoneyMinor, [
                  for (final a in mine) row(a),
                  if (s.onTheWayMinor > 0)
                    SheetRow(
                      key: const Key('on-the-way'),
                      icon: LucideIcons.banknote,
                      label: 'On the way',
                      value: signedMoney(s.onTheWayMinor),
                    ),
                ]),
              if (s.pools.isNotEmpty || loose.isNotEmpty)
                group('On cards', -s.onCardsMinor, [
                  for (final p in s.pools) ...[
                    _PoolRow(p: p, now: now),
                    for (final a in s.accounts.where((a) => p.cards.contains(a.id))) row(a, inset: true),
                    if (p.unplacedMinor > 0)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(22, 2, 0, 8),
                        child: Text(
                          '${formatMoney(p.unplacedMinor)} not placed on a card yet',
                          style: OrvText.muted(l).copyWith(fontSize: 12),
                        ),
                      ),
                  ],
                  for (final a in loose) row(a),
                ]),
              const _StableSection(),
              const _ExpectedSection(),
              if (loans.isNotEmpty)
                group('Loans (not part of In hand)', -s.loansMinor, [for (final a in loans) row(a)]),
              if (s.notExplained.isNotEmpty) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(2, 14, 2, 4),
                  child: Text('NOT EXPLAINED', style: OrvText.label(l)),
                ),
                Text(
                  'What payments don’t account for between two figures. ORVYN never makes up a payment to fill it.',
                  style: OrvText.muted(l).copyWith(fontSize: 12),
                ),
                for (final n in s.notExplained.take(8))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${s.accounts.where((a) => a.id == n.id).firstOrNull?.name ?? s.pools.where((p) => p.id == n.id).firstOrNull?.name ?? ''} · '
                            '${MaterialLocalizations.of(context).formatShortMonthDay(DateTime.parse(n.at).toLocal())}',
                            style: OrvText.body(l).copyWith(fontSize: 13.5),
                          ),
                        ),
                        Text(
                          '${n.amountMinor > 0 ? '+' : '−'}${formatMoney(n.amountMinor.abs())} ${n.amountMinor > 0 ? 'more' : 'less'}',
                          style: OrvText.body(l)
                              .copyWith(fontSize: 13.5, color: l.c.warning, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
              ],
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: Row(
            children: [
              Expanded(
                child: OrvButton(
                  key: const Key('money-cards'),
                  label: 'Cards',
                  icon: LucideIcons.creditCard,
                  variant: ButtonVariant.secondary,
                  expand: true,
                  onPressed: () => showGlassSheet<void>(context, (_) => const CardsSheet()),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: OrvButton(
                  key: const Key('money-history'),
                  label: 'History',
                  icon: LucideIcons.chartLine,
                  variant: ButtonVariant.secondary,
                  expand: true,
                  onPressed: () => showGlassSheet<void>(context, (_) => const HistorySheet()),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                flex: 2,
                child: OrvButton(
                  key: const Key('check-balances'),
                  label: 'Check balances',
                  icon: LucideIcons.check,
                  variant: ButtonVariant.primary,
                  expand: true,
                  onPressed: () => showGlassSheet<void>(context, (_) => const CheckBalancesSheet()),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _PoolRow extends StatelessWidget {
  const _PoolRow({required this.p, required this.now});
  final PoolStanding p;
  final DateTime now;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 9),
      child: Row(
        children: [
          Icon(LucideIcons.creditCard, size: 18, color: l.c.text2),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(p.name, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 14.5)),
                Text(
                  [
                    'One limit of ${formatMoney(p.limitMinor)}',
                    if (p.freeMinor != null) '${formatMoney(p.freeMinor!)} free',
                    howKnown(context, p.known, now),
                  ].join(' · '),
                  style: OrvText.muted(l).copyWith(fontSize: 12, color: p.stale ? l.c.warning : null),
                ),
              ],
            ),
          ),
          Text(
            p.usedMinor == null ? '—' : signedMoney(-p.usedMinor!),
            style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, color: p.usedMinor == null ? l.c.text3 : null),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ stable debt and what's coming

class _StableSection extends ConsumerStatefulWidget {
  const _StableSection();
  @override
  ConsumerState<_StableSection> createState() => _StableSectionState();
}

class _StableSectionState extends ConsumerState<_StableSection> {
  final _name = TextEditingController();
  final _amount = TextEditingController();
  bool _adding = false;

  @override
  void dispose() {
    _name.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _change(String key, String name, int minor) => ref.read(moneyActionsProvider).put(moneyStable, null, {
    'key': key,
    'name': name,
    'amountMinor': minor,
    'from': _day(ref.read(clockProvider)()),
  });

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 14, 2, 2),
          child: Row(
            children: [
              Expanded(child: Text('STABLE DEBT', style: OrvText.label(l))),
              Text(
                signedMoney(s.stableDebtMinor),
                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 13),
              ),
            ],
          ),
        ),
        Text(
          'Debt you keep on the cards on purpose and roll from card to card. It isn’t today’s problem.',
          style: OrvText.muted(l).copyWith(fontSize: 12),
        ),
        for (final p in s.stable)
          _AmountRow(
            key: ValueKey('stable-${p.key}'),
            name: p.name,
            minor: p.amountMinor,
            onSave: (m) => _change(p.key, p.name, m),
            onRemove: () => _change(p.key, p.name, 0),
          ),
        if (_adding)
          SheetCard(
            children: [
              InlineField(
                controller: _name,
                fieldKey: const Key('stable-name'),
                hint: 'Part — “My own”',
                icon: LucideIcons.tag,
              ),
              const SheetRule(),
              InlineField(
                controller: _amount,
                fieldKey: const Key('stable-amount'),
                hint: 'Amount (₹)',
                icon: LucideIcons.indianRupee,
              ),
              const SheetRule(),
              Align(
                alignment: Alignment.centerRight,
                child: OrvButton(
                  key: const Key('stable-add'),
                  label: 'Add',
                  small: true,
                  variant: ButtonVariant.primary,
                  onPressed: () async {
                    final m = toMinor(_amount.text);
                    if (_name.text.trim().isEmpty || m == null) return;
                    await _change(const Uuid().v4(), _name.text.trim(), m);
                    _name.clear();
                    _amount.clear();
                    setState(() => _adding = false);
                  },
                ),
              ),
            ],
          )
        else
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              key: const Key('stable-new'),
              onPressed: () => setState(() => _adding = true),
              icon: Icon(LucideIcons.plus, size: 15, color: l.accent),
              label: Text(
                s.stable.isEmpty ? 'Add stable debt' : 'Add a part',
                style: OrvText.callout(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
              ),
            ),
          ),
      ],
    );
  }
}

class _AmountRow extends StatefulWidget {
  const _AmountRow({super.key, required this.name, required this.minor, required this.onSave, required this.onRemove});
  final String name;
  final int minor;
  final ValueChanged<int> onSave;
  final VoidCallback onRemove;
  @override
  State<_AmountRow> createState() => _AmountRowState();
}

class _AmountRowState extends State<_AmountRow> {
  late final _c = TextEditingController(text: _rupees(widget.minor));
  @override
  void didUpdateWidget(_AmountRow old) {
    super.didUpdateWidget(old);
    if (old.minor != widget.minor) _c.text = _rupees(widget.minor);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _commit() {
    final m = _minor(_c.text);
    if (m != null && m >= 0 && m != widget.minor) widget.onSave(m);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(widget.name, style: OrvText.body(l).copyWith(fontSize: 14.5))),
          SizedBox(
            width: 130,
            child: TextField(
              controller: _c,
              textAlign: TextAlign.right,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              onSubmitted: (_) => _commit(),
              onTapOutside: (_) => _commit(),
              style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
              decoration: const InputDecoration(isDense: true),
            ),
          ),
          IconButton(
            tooltip: 'Remove ${widget.name}',
            icon: Icon(LucideIcons.trash2, size: 16, color: l.c.text3),
            onPressed: widget.onRemove,
          ),
        ],
      ),
    );
  }
}

class _ExpectedSection extends ConsumerStatefulWidget {
  const _ExpectedSection();
  @override
  ConsumerState<_ExpectedSection> createState() => _ExpectedSectionState();
}

class _ExpectedSectionState extends ConsumerState<_ExpectedSection> {
  final _name = TextEditingController();
  final _amount = TextEditingController();
  bool _adding = false;

  @override
  void dispose() {
    _name.dispose();
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final actions = ref.read(moneyActionsProvider);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 14, 2, 2),
          child: Row(
            children: [
              Expanded(child: Text('EXPECTED', style: OrvText.label(l))),
              Text(
                formatMoney(s.expectedMinor),
                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 13, color: l.c.text2),
              ),
            ],
          ),
        ),
        Text('Money that will come. It never counts in In hand.', style: OrvText.muted(l).copyWith(fontSize: 12)),
        for (final e in s.expected)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 2),
            child: Row(
              children: [
                Expanded(child: Text(e.name, style: OrvText.body(l).copyWith(fontSize: 14.5))),
                Text(formatMoney(e.amountMinor), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700)),
                TextButton(
                  onPressed: () =>
                      actions.put(moneyExpected, e.id, {'doneAt': ref.read(clockProvider)().toUtc().toIso8601String()}),
                  child: Text('It came', style: OrvText.caption(l).copyWith(color: l.accent)),
                ),
                IconButton(
                  tooltip: 'Remove ${e.name}',
                  icon: Icon(LucideIcons.trash2, size: 16, color: l.c.text3),
                  onPressed: () => actions.drop(moneyExpected, e.id),
                ),
              ],
            ),
          ),
        if (_adding)
          SheetCard(
            children: [
              InlineField(
                controller: _name,
                fieldKey: const Key('expected-name'),
                hint: 'What — “Bonus”',
                icon: LucideIcons.tag,
              ),
              const SheetRule(),
              InlineField(
                controller: _amount,
                fieldKey: const Key('expected-amount'),
                hint: 'Amount (₹)',
                icon: LucideIcons.indianRupee,
              ),
              const SheetRule(),
              Align(
                alignment: Alignment.centerRight,
                child: OrvButton(
                  key: const Key('expected-add'),
                  label: 'Add',
                  small: true,
                  variant: ButtonVariant.primary,
                  onPressed: () async {
                    final m = toMinor(_amount.text);
                    if (_name.text.trim().isEmpty || m == null) return;
                    await actions.put(moneyExpected, null, {'name': _name.text.trim(), 'amountMinor': m});
                    _name.clear();
                    _amount.clear();
                    setState(() => _adding = false);
                  },
                ),
              ),
            ],
          )
        else
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              key: const Key('expected-new'),
              onPressed: () => setState(() => _adding = true),
              icon: Icon(LucideIcons.plus, size: 15, color: l.accent),
              label: Text(
                'Add money that will come',
                style: OrvText.callout(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
              ),
            ),
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ Check balances

class _Line {
  _Line({
    required this.key,
    required this.label,
    required this.sub,
    this.accountId,
    this.poolId,
    required this.kind,
    required this.nowMinor,
    required this.icon,
  });
  final String key;
  final String label;
  final String sub;
  final String? accountId;
  final String? poolId;
  final String kind;
  final int? nowMinor;
  final IconData icon;
}

/// Check balances (spec 0034 §3): every account and card filled in with what ORVYN thinks; change only what's wrong
/// and see In hand move while typing. Everything right: one tap, and each figure is "You checked, now".
class CheckBalancesSheet extends ConsumerStatefulWidget {
  const CheckBalancesSheet({super.key});
  @override
  ConsumerState<CheckBalancesSheet> createState() => _CheckBalancesSheetState();
}

class _CheckBalancesSheetState extends ConsumerState<CheckBalancesSheet> {
  late final List<_Line> _lines = () {
    final s = ref.read(standingProvider);
    return [
      for (final a in s.accounts)
        if (a.poolId == null)
          _Line(
            key: a.id,
            label: a.name,
            sub: a.side == 'mine'
                ? 'In it now'
                : a.side == 'loan'
                ? 'Owed on it'
                : (a.borrowed != null ? 'My part on ${a.borrowed}’s card' : 'Used on it'),
            accountId: a.id,
            kind: 'balance',
            nowMinor: a.nowMinor,
            icon: accountIcon(a.kind),
          ),
      for (final p in s.pools)
        _Line(
          key: p.id,
          label: p.name,
          sub:
              'Free limit, of ${formatMoney(p.limitMinor)} shared by ${p.cards.length} card${p.cards.length == 1 ? '' : 's'}',
          poolId: p.id,
          kind: 'free',
          nowMinor: p.freeMinor,
          icon: LucideIcons.creditCard,
        ),
    ];
  }();
  late final Map<String, TextEditingController> _c = {
    for (final l in _lines) l.key: TextEditingController(text: l.nowMinor == null ? '' : _rupees(l.nowMinor!)),
  };

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  List<_Line> get _changed => [
    for (final l in _lines)
      if (_minor(_c[l.key]!.text) != l.nowMinor && _minor(_c[l.key]!.text) != null) l,
  ];

  Future<void> _save() async {
    final at = ref.read(clockProvider)().toUtc().toIso8601String();
    final actions = ref.read(moneyActionsProvider);
    final changed = _changed.length;
    final toaster = Toaster.of(context);
    for (final l in _lines) {
      final m = _minor(_c[l.key]!.text);
      if (m == null) continue;
      await actions.put(moneyPoint, null, {
        'accountId': l.accountId,
        'poolId': l.poolId,
        'at': at,
        'kind': l.kind,
        'amountMinor': m,
        'source': 'person',
      });
    }
    toaster.show(changed > 0 ? '$changed figure${changed == 1 ? '' : 's'} corrected' : 'All checked');
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final data = ref.watch(standingDataProvider);
    final now = ref.read(clockProvider)();
    final changed = _changed;
    final live = data.at(now, [
      for (final x in changed)
        BalancePoint(
          accountId: x.accountId,
          poolId: x.poolId,
          at: now.toUtc().toIso8601String(),
          kind: x.kind,
          amountMinor: _minor(_c[x.key]!.text)!,
          source: 'person',
        ),
    ]);
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHead(title: 'Check balances', subtitle: 'Look at your bank apps and change only what’s wrong.'),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            children: [
              if (_lines.isEmpty)
                Text('Add your bank accounts and cards first.', style: OrvText.muted(l))
              else
                SheetCard(
                  children: [
                    for (final (i, x) in _lines.indexed) ...[
                      if (i > 0) const SheetRule(),
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Row(
                          children: [
                            Icon(x.icon, size: 18, color: l.c.text2),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    x.label,
                                    style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14.5),
                                  ),
                                  Text(x.sub, style: OrvText.muted(l).copyWith(fontSize: 12)),
                                ],
                              ),
                            ),
                            SizedBox(
                              width: 120,
                              child: Semantics(
                                label: '${x.label}: ${x.sub}',
                                child: TextField(
                                  key: Key('check-${x.key}'),
                                  controller: _c[x.key],
                                  textAlign: TextAlign.right,
                                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                                  onChanged: (_) => setState(() {}),
                                  style: OrvText.body(l).copyWith(
                                    fontWeight: FontWeight.w700,
                                    color: changed.contains(x) ? l.accent : null,
                                    fontFeatures: const [FontFeature.tabularFigures()],
                                  ),
                                  decoration: const InputDecoration(isDense: true, hintText: '—'),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  label: 'In hand while checking: ${signedMoney(live.inHandMinor)}',
                  excludeSemantics: true,
                  liveRegion: true,
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: live.short ? 'Short ' : 'In hand '),
                        TextSpan(
                          text: signedMoney(live.inHandMinor),
                          style: OrvText.heading(l).copyWith(color: live.short ? l.c.danger : l.c.text),
                        ),
                      ],
                    ),
                    style: OrvText.muted(l),
                  ),
                ),
              ),
              OrvButton(
                key: const Key('check-save'),
                label: changed.isEmpty ? 'All right' : 'Save',
                icon: LucideIcons.check,
                variant: ButtonVariant.primary,
                onPressed: _lines.isEmpty ? null : _save,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
