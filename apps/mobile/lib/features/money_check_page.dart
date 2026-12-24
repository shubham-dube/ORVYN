import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart' show clockProvider;
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/hand.dart';
import '../money/money.dart';
import '../money/standing.dart';
import 'money_import.dart' show SubTop;
import 'money_kit.dart';
import 'money_manage.dart' show toMinor;
import 'money_now.dart' show signedMoney;

/// Check balances (spec 0034 §3, board PCheck): every account and card filled in with what ORVYN thinks; change only
/// what's wrong and watch In hand move while typing. All right: one tap, and each figure is "You checked, now".
Future<void> openCheckBalances(BuildContext context) => Navigator.of(
  context,
  rootNavigator: true,
).push(MaterialPageRoute<void>(builder: (_) => const CheckBalancesScreen()));

const _week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/// 38,240 in the field (Indian grouping, no ₹); paise only when there are some.
String _rupees(int minor) {
  final f = formatMoney(minor.abs()).replaceAll('₹', '');
  return '${minor < 0 ? '-' : ''}$f';
}

int? _minor(String s) {
  final t = s.replaceAll(RegExp(r'[₹,\s]'), '');
  if (t.isEmpty || !RegExp(r'^-?\d+(\.\d{1,2})?$').hasMatch(t)) return null;
  return toMinor(t);
}

class _Line {
  _Line({
    required this.key,
    required this.label,
    required this.panel,
    required this.colour,
    required this.letter,
    this.accountId,
    this.poolId,
    required this.nowMinor,
  });
  final String key;
  final String label;

  /// 'mine' | 'cards' | 'loans'
  final String panel;
  final Color colour;
  final String letter;
  final String? accountId;
  final String? poolId;
  final int? nowMinor;
}

class CheckBalancesScreen extends ConsumerStatefulWidget {
  const CheckBalancesScreen({super.key});
  @override
  ConsumerState<CheckBalancesScreen> createState() => _CheckBalancesScreenState();
}

class _CheckBalancesScreenState extends ConsumerState<CheckBalancesScreen> {
  bool _busy = false;
  late final List<_Line> _lines = () {
    final s = ref.read(standingProvider);
    final items = ref.read(accountsProvider).value ?? const <AccountItem>[];
    AccountItem? item(String id) => items.where((a) => a.id == id).firstOrNull;
    return [
      for (final p in s.pools)
        () {
          final first = p.cards.isEmpty ? null : item(p.cards.first);
          return _Line(
            key: p.id,
            label: p.cards.length > 1 ? '${p.name}, ${p.cards.length} cards' : p.name,
            panel: 'cards',
            colour: bankColour(first?.institution, kind: 'card'),
            letter: initialOf(p.name, first?.institution),
            poolId: p.id,
            nowMinor: p.usedMinor,
          );
        }(),
      for (final a in s.accounts)
        if (a.poolId == null)
          () {
            final it = item(a.id);
            return _Line(
              key: a.id,
              label: a.name,
              panel: a.side == 'mine' ? 'mine' : (a.side == 'loan' ? 'loans' : 'cards'),
              colour: a.borrowed != null ? const Color(0xFF8A1F4D) : bankColour(it?.institution, kind: a.kind),
              letter: initialOf(a.name, it?.institution),
              accountId: a.id,
              nowMinor: a.nowMinor,
            );
          }(),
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

  int? _typed(_Line l) => _minor(_c[l.key]!.text);
  List<_Line> get _changed => [
    for (final l in _lines)
      if (_typed(l) != null && _typed(l) != l.nowMinor) l,
  ];

  Future<void> _save() async {
    if (_busy) return;
    setState(() => _busy = true);
    unawaited(HapticFeedback.mediumImpact());
    final at = ref.read(clockProvider)().toUtc().toIso8601String();
    final actions = ref.read(moneyActionsProvider);
    final changed = _changed.length;
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    for (final l in _lines) {
      final m = _typed(l);
      if (m == null) continue;
      await actions.put(moneyPoint, null, {
        'accountId': l.accountId,
        'poolId': l.poolId,
        'at': at,
        'kind': 'balance',
        'amountMinor': m,
        'source': 'person',
      });
    }
    toaster.show(
      changed > 0 ? '$changed figure${changed == 1 ? '' : 's'} corrected' : 'All checked',
      body: 'Each figure is “You checked, today” now.',
      tone: ToastTone.success,
    );
    if (mounted) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final data = ref.watch(standingDataProvider);
    final now = ref.read(clockProvider)();
    final changed = _changed;
    final live = data.at(now, [
      for (final x in changed)
        BalancePoint(
          accountId: x.accountId,
          poolId: x.poolId,
          at: now.toUtc().toIso8601String(),
          kind: 'balance',
          amountMinor: _typed(x)!,
          source: 'person',
        ),
    ]);
    final bottom = MediaQuery.paddingOf(context).bottom;

    Widget row(_Line x, bool first) {
      final typed = _typed(x);
      final isChanged = changed.contains(x);
      final (sub, subColour) = isChanged
          ? (x.nowMinor == null ? 'New figure' : 'Was ${money(x.nowMinor!)}', l.c.accentInk)
          : typed == null
          ? ('Not known yet', l.c.text3)
          : ('Matches', l.c.success);
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(
          border: first ? null : Border(top: BorderSide(color: l.c.line)),
        ),
        child: Row(
          children: [
            Tile(colour: x.colour, letter: x.letter, size: 32),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    x.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                  ),
                  const SizedBox(height: 2),
                  AnimatedSwitcher(
                    duration: const Duration(milliseconds: 160),
                    child: Text(
                      sub,
                      key: ValueKey(sub),
                      style: OrvText.small(l).copyWith(fontSize: 14.5, color: subColour),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 10),
            SizedBox(
              width: 118,
              child: Semantics(
                label: '${x.label}: ${x.panel == 'mine' ? 'in it now' : 'owed on it'}',
                child: TextField(
                  key: Key('check-${x.key}'),
                  controller: _c[x.key],
                  textAlign: TextAlign.right,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  textInputAction: TextInputAction.next,
                  onChanged: (_) => setState(() {}),
                  style: OrvText.body(l).copyWith(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: isChanged ? l.c.accentInk : l.c.text,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                  decoration: mField(
                    l,
                    hint: '—',
                  ).copyWith(contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13)),
                ),
              ),
            ),
          ],
        ),
      );
    }

    // money between my accounts: part of my money, worked out from the payments, so it is shown, not typed
    final way = ref.watch(standingProvider).onTheWayMinor;
    Widget wayRow() => Semantics(
      label: 'On the way: ${money(way)}, from your payments',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: l.c.line)),
        ),
        child: Row(
          children: [
            Tile(colour: l.accent, icon: LucideIcons.arrowRight, size: 32),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('On the way', style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 2),
                  Text('From your payments', style: OrvText.small(l).copyWith(fontSize: 14.5, color: l.c.text3)),
                ],
              ),
            ),
            const SizedBox(width: 10),
            Container(
              width: 118,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
              decoration: BoxDecoration(
                color: l.c.sunken,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: l.c.line),
              ),
              child: Text(
                _rupees(way),
                textAlign: TextAlign.right,
                style: OrvText.body(l).copyWith(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: l.c.text2,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      ),
    );

    Widget panel(String key, String title) {
      // banks first, cash after them, as the board has it
      final lines = [
        ..._lines.where((x) => x.panel == key && x.letter != '₹'),
        ..._lines.where((x) => x.panel == key && x.letter == '₹'),
      ];
      if (lines.isEmpty) return const SizedBox.shrink();
      final extra = key == 'mine' && way > 0;
      final sum = lines.fold<int>(0, (a, x) => a + (_typed(x) ?? 0)) + (extra ? way : 0);
      return Panel(
        title: title,
        total: money(sum),
        child: Column(children: [for (final (i, x) in lines.indexed) row(x, i == 0), if (extra) wayRow()]),
      );
    }

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(
            'Check balances',
            aside: Text(
              '${_week[now.weekday - 1]} ${now.day} ${_months[now.month - 1]}',
              style: OrvText.small(l).copyWith(fontSize: 15),
            ),
          ),
          Expanded(
            child: _lines.isEmpty
                ? Padding(
                    padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                    child: Text('Add your bank accounts and cards first.', style: OrvText.small(l)),
                  )
                : ListView(
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
                    children: [panel('mine', 'My money'), panel('cards', 'On cards'), panel('loans', 'Loans')],
                  ),
          ),
          Container(
            padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 14),
            decoration: BoxDecoration(
              color: l.c.surface,
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    label: 'In hand while checking: ${signedMoney(live.inHandMinor)}',
                    excludeSemantics: true,
                    liveRegion: true,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(live.short ? 'Short' : 'In hand', style: OrvText.small(l).copyWith(fontSize: 15)),
                        TweenAnimationBuilder<double>(
                          tween: Tween(end: live.inHandMinor.toDouble()),
                          duration: const Duration(milliseconds: 220),
                          curve: Curves.easeOutCubic,
                          builder: (_, v, _) => Text(
                            money(v.round()),
                            style: OrvText.display(l).copyWith(
                              fontSize: 22,
                              fontWeight: FontWeight.w600,
                              letterSpacing: -0.6,
                              color: live.short ? ink.bad : l.c.text,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                SizedBox(
                  width: 180,
                  child: MButton(
                    changed.isEmpty
                        ? 'All correct, save'
                        : 'Save ${changed.length} change${changed.length == 1 ? '' : 's'}',
                    key: const Key('check-save'),
                    tone: 'primary',
                    height: 48,
                    busy: _busy,
                    onTap: _lines.isEmpty ? null : _save,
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
