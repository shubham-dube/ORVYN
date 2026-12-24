import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/accounts.dart';
import '../money/hand.dart';
import '../money/money.dart';
import 'money_accounts.dart' show JoinSheet;
import 'money_activity.dart' show capturedSources, sourceName;
import 'money_hand.dart' show AccountSheet, PeopleCard;
import 'money_import.dart' show SubTop, openImport;
import 'money_kit.dart';
import 'money_manage.dart' show LearnedRules, ManageSheet;
import 'money_now_page.dart' show knownWords;
import 'money_spending.dart' show CaptureCard;
import 'payment_sheet.dart' show openPayment;
import 'sheets.dart' show showGlassSheet;

/// Accounts (board PAccounts): my money, account by account, with how each figure is known; banks that are here more
/// than once; add an account or import. An account opens on its own page (board PAccount): its figure, correct, import,
/// move and details; which months its statements cover; and its payments with what was left after each.

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthWords = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];
String _ordinal(int n) =>
    '$n${n % 10 == 1 && n != 11
        ? 'st'
        : n % 10 == 2 && n != 12
        ? 'nd'
        : n % 10 == 3 && n != 13
        ? 'rd'
        : 'th'}';
const _kindWord = {
  'bank': 'Savings',
  'cash': 'Cash in hand',
  'wallet': 'Wallet',
  'upi': 'UPI',
  'loan': 'Loan',
  'card': 'Card',
};

/// "Not the same" for a bank here more than once: this phone stops asking.
const _apartKey = 'orvyn.money.joins.apart';

Color _tileColour(AccountItem a) =>
    a.kind == 'cash' ? const Color(0xFF0B6E49) : bankColour(a.institution, kind: a.kind);
String _tileLetter(AccountItem a) => a.kind == 'cash' ? '₹' : initialOf(a.name, a.institution);

class AccountsPage extends ConsumerStatefulWidget {
  const AccountsPage({super.key});
  @override
  ConsumerState<AccountsPage> createState() => _AccountsPageState();
}

class _AccountsPageState extends ConsumerState<AccountsPage> {
  Set<String> _apart = {};

  @override
  void initState() {
    super.initState();
    ref.read(storeProvider).read(_apartKey).then((v) {
      if (mounted && v != null && v.isNotEmpty) setState(() => _apart = v.split('\n').toSet());
    });
  }

  void _notSame(String bank) {
    unawaited(HapticFeedback.selectionClick());
    setState(() => _apart = {..._apart, bank});
    ref.read(storeProvider).write(_apartKey, _apart.join('\n'));
    Toaster.of(context).show(
      'ORVYN won’t ask about $bank again',
      action: 'Undo',
      onAction: () {
        setState(() => _apart = {..._apart}..remove(bank));
        ref.read(storeProvider).write(_apartKey, _apart.join('\n'));
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final now = ref.read(clockProvider)();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final mine = [
      for (final st in s.accounts)
        if (st.side == 'mine' && st.borrowed == null)
          if (accounts.where((a) => a.id == st.id && !a.archived).firstOrNull case final acc?) (st, acc),
    ]..sort((a, b) => (b.$1.nowMinor ?? -1 << 40).compareTo(a.$1.nowMinor ?? -1 << 40));
    final count = <String, int>{};
    for (final t in txs) {
      if (t.accountId != null) count[t.accountId!] = (count[t.accountId!] ?? 0) + 1;
    }
    final joins = suggestJoins([
      for (final a in accounts) a.ref,
    ], (id) => count[id] ?? 0).where((j) => !_apart.contains(j.bank)).toList();
    String word(int n) => const {1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five'}[n] ?? '$n';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Panel(
          title: 'My money',
          total: money(s.myMoneyMinor),
          child: Column(
            children: [
              for (final (i, (st, acc)) in mine.indexed)
                MRow(
                  first: i == 0,
                  tile: Tile(bank: acc.institution, colour: _tileColour(acc), letter: _tileLetter(acc), size: 32),
                  title: accountLabel(acc),
                  sub: st.nowMinor == null ? 'Not known yet' : knownWords(st.known, now),
                  value: st.nowMinor == null ? '—' : money(st.nowMinor!),
                  valueSub: st.nowMinor == null || st.stale ? 'check it' : null,
                  valueSubColour: l.c.warning,
                  onTap: () => openAccount(context, acc.id),
                ),
              if (s.onTheWayMinor > 0)
                MRow(
                  first: mine.isEmpty,
                  tile: Tile(colour: l.c.accentFill, icon: LucideIcons.arrowRight, size: 32),
                  title: 'On the way',
                  sub: '${s.onTheWay.length} transfer${s.onTheWay.length == 1 ? '' : 's'} not arrived yet',
                  value: money(s.onTheWayMinor),
                ),
              if (mine.isEmpty && s.onTheWayMinor <= 0)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                    'Add your bank accounts and cash, or import a statement, and ORVYN keeps them up to date.',
                    style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
                  ),
                ),
            ],
          ),
        ),
        for (final j in joins)
          Panel(
            label: '${j.bank} is here ${1 + j.others.length + j.maybe.length} times',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Tile(soft: 'accent', icon: LucideIcons.merge, size: 32),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${j.bank} is here ${1 + j.others.length + j.maybe.length} times',
                            style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'You added one, messages made ${word(j.others.length + j.maybe.length)}.',
                            style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: MButton(
                        'Join them',
                        tone: 'primary',
                        onTap: () => showGlassSheet<void>(context, (_) => JoinSheet(suggestion: j, counts: count)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(child: MButton('Not the same', onTap: () => _notSame(j.bank))),
                  ],
                ),
              ],
            ),
          ),
        Row(
          children: [
            Expanded(
              child: MButton(
                'Add account',
                icon: LucideIcons.plus,
                height: 48,
                onTap: () => showGlassSheet<void>(context, (_) => const AccountSheet()),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: MButton('Import', icon: LucideIcons.fileDown, height: 48, onTap: () => openImport(context)),
            ),
          ],
        ),
        const SizedBox(height: 18),
        Center(
          child: TextButton.icon(
            onPressed: () => Navigator.of(
              context,
              rootNavigator: true,
            ).push(MaterialPageRoute<void>(builder: (_) => const MoneySettingsScreen())),
            icon: Icon(LucideIcons.settings2, size: 17, color: l.c.text2),
            label: Text('Money settings', style: OrvText.small(l).copyWith(fontSize: 15)),
          ),
        ),
      ],
    );
  }
}

/// What used to sit under the accounts: how Money fills itself (SMS, mail), what it learned, categories, people.
class MoneySettingsScreen extends ConsumerWidget {
  const MoneySettingsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          const SubTop('Money settings'),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(context).bottom + 40),
              children: [
                Panel(
                  title: 'How Money fills itself',
                  sub:
                      'SMS is read on this phone only. Mail is read on the server for bank senders only; nothing of '
                      'the mail is kept.',
                  child: const CaptureCard(),
                ),
                Panel(
                  title: 'What ORVYN learned',
                  aside: MButton(
                    'Categories & accounts',
                    height: 40,
                    onTap: () => showGlassSheet<void>(context, (_) => const ManageSheet()),
                  ),
                  child: const LearnedRules(),
                ),
                const Panel(title: 'People', child: PeopleCard()),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

Future<void> openAccount(BuildContext context, String id) {
  unawaited(HapticFeedback.selectionClick());
  return Navigator.of(
    context,
    rootNavigator: true,
  ).push(MaterialPageRoute<void>(builder: (_) => AccountScreen(id: id)));
}

/// What one payment did to an account's money: + in, − out; 0 when it doesn't touch it.
int _effect(TxItem t, String id) => t.accountId == id
    ? (t.credit ? t.amountMinor : -t.amountMinor)
    : t.toAccountId == id
    ? t.amountMinor
    : 0;

class AccountScreen extends ConsumerWidget {
  const AccountScreen({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = ref.read(clockProvider)();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final acc = accounts.where((a) => a.id == id).firstOrNull;
    final s = ref.watch(standingProvider);
    final st = s.accounts.where((a) => a.id == id).firstOrNull;
    if (acc == null) {
      return Scaffold(
        backgroundColor: l.c.bg,
        body: const Column(children: [SubTop('Account')]),
      );
    }
    final cash = acc.kind == 'cash';
    final nowMinor = st?.nowMinor;
    final said = knownWords(st?.known, now);
    final (knownText, knownColour) = nowMinor == null
        ? ('Not known yet: tell ORVYN what it holds', l.c.text2)
        : st!.stale
        ? ('$said · check it', l.c.warning)
        : st.known?.source == 'sms' || st.known?.source == 'email'
        ? (
            said.replaceFirst(
              RegExp('^Bank (SMS|mail)'),
              'Matches the bank’s ${st.known?.source == 'sms' ? 'SMS' : 'mail'}',
            ),
            l.c.success,
          )
        : st.known?.source == 'statement'
        ? (said.replaceFirst('Statement', 'Matches the statement'), l.c.success)
        : (said, l.c.text2);
    final mine = [
      for (final a in accounts)
        if (!a.archived && !a.owed && a.id != id) a,
    ];

    Widget action(IconData icon, String label, VoidCallback? onTap) => Expanded(
      child: Semantics(
        button: true,
        enabled: onTap != null,
        label: label,
        excludeSemantics: true,
        child: Opacity(
          opacity: onTap == null ? 0.45 : 1,
          child: Press(
            onTap: onTap ?? () {},
            child: Column(
              children: [
                Container(
                  width: 58,
                  height: 48,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: l.c.accentSoft, borderRadius: BorderRadius.circular(16)),
                  child: Icon(icon, size: 24, color: l.c.accentInk),
                ),
                const SizedBox(height: 8),
                Text(label, style: OrvText.body(l).copyWith(fontSize: 14.5)),
              ],
            ),
          ),
        ),
      ),
    );

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(
            acc.name,
            aside: PopupMenuButton<String>(
              tooltip: 'More',
              icon: Icon(LucideIcons.ellipsis, color: l.c.text2),
              onSelected: (v) {
                if (v == 'edit') showGlassSheet<void>(context, (_) => AccountSheet(account: acc, nowMinor: nowMinor));
              },
              itemBuilder: (_) => const [PopupMenuItem(value: 'edit', child: Text('Edit account'))],
            ),
          ),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(context).bottom + 40),
              children: [
                Panel(
                  label: acc.name,
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Tile(bank: acc.institution, colour: _tileColour(acc), letter: _tileLetter(acc), size: 60),
                          const SizedBox(width: 18),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  acc.name,
                                  style: OrvText.body(l).copyWith(fontSize: 21, fontWeight: FontWeight.w600),
                                ),
                                Text(
                                  [_kindWord[acc.kind] ?? 'Account', if (acc.last4 != null) '··${acc.last4}'].join(' '),
                                  style: OrvText.small(l).copyWith(fontSize: 14.5),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Semantics(
                        label: '${acc.name} holds ${nowMinor == null ? 'not known' : money(nowMinor)}',
                        excludeSemantics: true,
                        child: Text(
                          nowMinor == null ? '—' : money(nowMinor),
                          style: OrvText.display(l)
                              .copyWith(fontSize: 32, fontWeight: FontWeight.w600, letterSpacing: -0.9),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(knownText, style: OrvText.body(l).copyWith(fontSize: 14.5, color: knownColour)),
                      const SizedBox(height: 16),
                      Divider(height: 1, color: l.c.line),
                      const SizedBox(height: 16),
                      Row(
                        children: [
                          action(
                            LucideIcons.pencil,
                            'Correct',
                            () => showGlassSheet<void>(context, (_) => _CorrectSheet(acc: acc, nowMinor: nowMinor)),
                          ),
                          if (!cash) action(LucideIcons.fileDown, 'Import', () => openImport(context)),
                          action(
                            LucideIcons.arrowLeftRight,
                            'Move',
                            mine.isEmpty
                                ? null
                                : () => showGlassSheet<void>(context, (_) => _MoveSheet(from: acc, to: mine)),
                          ),
                          if (!cash)
                            action(LucideIcons.lock, 'Details', () {
                              Navigator.of(context).popUntil((r) => r.isFirst);
                              GoRouter.of(context).go('/vault');
                            }),
                        ],
                      ),
                    ],
                  ),
                ),
                if (!cash) _Statements(acc: acc),
                _Payments(acc: acc, nowMinor: nowMinor),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Statements extends ConsumerWidget {
  const _Statements({required this.acc});
  final AccountItem acc;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ink = MoneyInk.of(l);
    final now = ref.read(clockProvider)();
    final year = now.year;
    final imports = ref.watch(importsProvider).value ?? const <MoneyRow>[];
    final days = <String>{};
    for (final im in imports) {
      final d = im.data;
      if (d['accountId'] != acc.id || d['state'] != 'in' || d['from'] == null || d['to'] == null) continue;
      var x = DateTime.parse('${d['from']}T12:00:00');
      final end = DateTime.parse('${d['to']}T12:00:00');
      for (var n = 0; !x.isAfter(end) && n < 800; n++, x = x.add(const Duration(days: 1))) {
        if (x.year == year) days.add(monthKey(x) + x.day.toString().padLeft(2, '0'));
      }
    }
    final covered = [
      for (var m = 1; m <= 12; m++)
        () {
          final inMonth = DateTime(year, m + 1, 0).day;
          var n = 0, last = 0;
          for (var d = 1; d <= inMonth; d++) {
            if (days.contains('$year-${m.toString().padLeft(2, '0')}${d.toString().padLeft(2, '0')}')) {
              n++;
              last = d;
            }
          }
          return (share: n / inMonth, last: last);
        }(),
    ];
    final full = [
      for (var i = 0; i < 12; i++)
        if (covered[i].share >= 0.999) i,
    ];
    final partial = [
      for (var i = 0; i < 12; i++)
        if (covered[i].share > 0 && covered[i].share < 0.999 && i >= (full.firstOrNull ?? 0)) i,
    ].firstOrNull;
    final words = [
      if (full.length == 1) '${_monthWords[full.first]} is in.',
      if (full.length > 1) '${_monthWords[full.first]} to ${_monthWords[full.last]} are in.',
      if (partial != null) '${_monthWords[partial]} is in up to the ${_ordinal(covered[partial].last)}.',
    ].join(' ');
    return Panel(
      title: 'Statements',
      sub: words.isEmpty ? 'None yet. Import one and ORVYN checks every payment against it.' : words,
      child: Semantics(
        label: words.isEmpty ? 'No statements brought in this year' : words,
        excludeSemantics: true,
        child: Row(
          children: [
            for (var i = 0; i < 12; i++) ...[
              if (i > 0) const SizedBox(width: 4),
              Expanded(
                child: Column(
                  children: [
                    Track(height: 30, radius: 7, parts: [(covered[i].share, ink.mine)]),
                    const SizedBox(height: 8),
                    Text(_months[i][0], style: OrvText.small(l).copyWith(fontSize: 14)),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Payments extends ConsumerStatefulWidget {
  const _Payments({required this.acc, required this.nowMinor});
  final AccountItem acc;
  final int? nowMinor;
  @override
  ConsumerState<_Payments> createState() => _PaymentsState();
}

class _PaymentsState extends ConsumerState<_Payments> {
  int _shown = 30;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final id = widget.acc.id;
    final now = ref.read(clockProvider)();
    final today = DateTime(now.year, now.month, now.day);
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    // newest first: the balance after the newest is the figure now, each older one is before the next
    var bal = widget.nowMinor;
    final rows = <(TxItem, int?)>[];
    for (final t in txs) {
      final e = _effect(t, id);
      if (e == 0) continue;
      rows.add((t, bal));
      if (bal != null) bal -= e;
    }
    String when(DateTime d) {
      final n = today.difference(DateTime(d.year, d.month, d.day)).inDays;
      return n == 0
          ? 'today'
          : n == 1
          ? 'yesterday'
          : '${d.day} ${_months[d.month - 1]}';
    }

    String what(TxItem t) {
      final to = accounts.where((a) => a.id == t.toAccountId).firstOrNull;
      if (t.groupId != null) return 'Cash from a card';
      if (t.transfer && to?.kind == 'card') return 'Card bill, not spending';
      if (t.transfer || t.toAccountId != null) return 'My transfer';
      final c = cats.where((x) => x.id == t.categoryId).firstOrNull;
      return c?.name ?? (t.reviewed ? 'Not filed' : 'To check');
    }

    String title(TxItem t) {
      if (t.toAccountId == id && t.accountId != id) {
        return accounts.where((a) => a.id == t.accountId).firstOrNull?.name ?? t.label;
      }
      final to = accounts.where((a) => a.id == t.toAccountId).firstOrNull;
      if (to != null && t.accountId == id) return to.kind == 'card' ? '${to.name} bill' : to.name;
      return t.label.isNotEmpty ? t.label : what(t);
    }

    final shown = rows.take(_shown).toList();
    return Panel(
      title: 'Payments',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (rows.isEmpty)
            Text(
              'No payments yet. Messages from this bank and statements fill this in.',
              style: OrvText.small(l).copyWith(fontSize: 14.5),
            ),
          for (final (i, (t, after)) in shown.indexed)
            () {
              final e = _effect(t, id);
              return MRow(
                first: i == 0,
                title: title(t),
                sub: '${what(t)}${t.transfer || t.toAccountId != null ? '' : ', ${when(t.occurredAt)}'}',
                value: '${e > 0 ? '+' : '−'}${money(e.abs())}',
                valueColour: e > 0 ? l.c.success : null,
                valueSub: after == null ? capturedSources(t).map(sourceName).join(', ') : 'left ${money(after)}',
                onTap: () => openPayment(context, tx: t),
              );
            }(),
          if (rows.length > _shown) ...[
            const SizedBox(height: 10),
            MButton('Show more', onTap: () => setState(() => _shown += 40)),
          ],
        ],
      ),
    );
  }
}

class _CorrectSheet extends ConsumerStatefulWidget {
  const _CorrectSheet({required this.acc, required this.nowMinor});
  final AccountItem acc;
  final int? nowMinor;
  @override
  ConsumerState<_CorrectSheet> createState() => _CorrectSheetState();
}

class _CorrectSheetState extends ConsumerState<_CorrectSheet> {
  late final _v = TextEditingController(text: widget.nowMinor == null ? '' : '${widget.nowMinor! ~/ 100}');
  @override
  void dispose() {
    _v.dispose();
    super.dispose();
  }

  int? get _m {
    final d = double.tryParse(_v.text.replaceAll(RegExp(r'[₹,\s]'), ''));
    return d == null ? null : (d * 100).round();
  }

  Future<void> _save() async {
    final m = _m;
    if (m == null) return;
    final toaster = Toaster.of(context);
    Navigator.of(context).pop();
    unawaited(HapticFeedback.lightImpact());
    final actions = ref.read(moneyActionsProvider);
    final id = await actions.put(moneyPoint, null, {
      'accountId': widget.acc.id,
      'poolId': null,
      'at': DateTime.now().toUtc().toIso8601String(),
      'kind': 'balance',
      'amountMinor': m,
      'source': 'person',
    });
    toaster.show(
      '${widget.acc.name}: ${money(m)}',
      body: 'ORVYN counts from here',
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => actions.drop(moneyPoint, id),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final m = _m;
    final diff = m != null && widget.nowMinor != null ? m - widget.nowMinor! : null;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Correct balance', style: OrvText.title2(l)),
          Text('What ${widget.acc.name} holds now, as the bank app shows it', style: OrvText.small(l)),
          const SizedBox(height: 14),
          TextField(
            controller: _v,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => _save(),
            style: OrvText.title(l).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
            decoration: mField(l, prefix: '₹ '),
          ),
          const SizedBox(height: 8),
          Text(
            diff == null || diff == 0
                ? 'ORVYN counts every payment from this figure on.'
                : '${diff > 0 ? '+' : '−'}${money(diff.abs())} against what ORVYN had',
            style: OrvText.small(l),
          ),
          const SizedBox(height: 16),
          MButton('Save', tone: 'primary', onTap: m == null ? null : _save),
        ],
      ),
    );
  }
}

class _MoveSheet extends ConsumerStatefulWidget {
  const _MoveSheet({required this.from, required this.to});
  final AccountItem from;
  final List<AccountItem> to;
  @override
  ConsumerState<_MoveSheet> createState() => _MoveSheetState();
}

class _MoveSheetState extends ConsumerState<_MoveSheet> {
  final _v = TextEditingController();
  late String _to = widget.to.first.id;
  @override
  void dispose() {
    _v.dispose();
    super.dispose();
  }

  int? get _m {
    final d = double.tryParse(_v.text.replaceAll(RegExp(r'[₹,\s]'), ''));
    return d == null || d <= 0 ? null : (d * 100).round();
  }

  Future<void> _save() async {
    final m = _m;
    final target = widget.to.where((a) => a.id == _to).firstOrNull;
    if (m == null || target == null) return;
    final toaster = Toaster.of(context);
    Navigator.of(context).pop();
    unawaited(HapticFeedback.lightImpact());
    final actions = ref.read(moneyActionsProvider);
    final id = await actions.add({
      'amountMinor': m,
      'direction': 'debit',
      'accountId': widget.from.id,
      'toAccountId': target.id,
      'transfer': true,
      'merchant': target.name,
      'occurredAt': DateTime.now().toUtc().toIso8601String(),
      'reviewed': true,
    });
    toaster.show(
      '${money(m)} moved to ${target.name}',
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => actions.remove(id),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Move money', style: OrvText.title2(l)),
          Text(
            'From ${widget.from.name}. A move between your own accounts is never spending.',
            style: OrvText.small(l),
          ),
          const SizedBox(height: 10),
          for (final (i, a) in widget.to.indexed)
            MRow(
              first: i == 0,
              tile: Tile(bank: a.institution, colour: _tileColour(a), letter: _tileLetter(a)),
              title: accountLabel(a),
              trailing: Icon(
                a.id == _to ? LucideIcons.circleCheck : LucideIcons.circle,
                color: a.id == _to ? l.c.accentFill : l.c.text3,
              ),
              onTap: () => setState(() => _to = a.id),
            ),
          const SizedBox(height: 10),
          TextField(
            controller: _v,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            decoration: mField(l, prefix: '₹ ', hint: 'Amount'),
          ),
          const SizedBox(height: 16),
          MButton('Move', tone: 'primary', onTap: _m == null ? null : _save),
        ],
      ),
    );
  }
}
