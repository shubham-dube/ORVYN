import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../app/today.dart' show todayActionsProvider;
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/accounts.dart' show institutionOf;
import '../money/hand.dart';
import '../money/money.dart';
import 'money_manage.dart' show toMinor;
import 'money_now.dart' show CheckBalancesSheet, NowSheet, NowSummary;
import 'money_ui.dart';
import 'payment_sheet.dart' show accountIcon;
import 'sheets.dart';
import 'today_kit.dart';

/// What's in my hand and who owes whom (spec 0014).

String _rupees(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2);
String _iso(DateTime d) => d.toUtc().toIso8601String();
String _day(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

// ------------------------------------------------------------------ in hand (spec 0034 §1)

/// Plans: In hand and its parts, with Where it is and Check balances.
class HandCard extends ConsumerWidget {
  const HandCard({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(standingProvider);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    if (!s.anyKnown) {
      return Glass(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            IconTile(icon: LucideIcons.wallet, size: OrvTokens.sizeMd),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('What’s really in your hand?', style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                  Text(
                    'Tell ORVYN what’s in your accounts and on your cards once. Bank messages keep it right after that.',
                    style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 10),
            OrvButton(
              key: const Key('hand-setup'),
              label: accounts.isEmpty ? 'Start' : 'Set',
              small: true,
              variant: ButtonVariant.primary,
              onPressed: () => showGlassSheet<void>(context, (_) => const NowSheet()),
            ),
          ],
        ),
      );
    }
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const NowSummary(),
          const SizedBox(height: 6),
          Row(
            children: [
              TextButton(
                onPressed: () => showGlassSheet<void>(context, (_) => const NowSheet()),
                child: Text(
                  'Where it is',
                  style: OrvText.callout(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                ),
              ),
              const Spacer(),
              TextButton(
                onPressed: () => showGlassSheet<void>(context, (_) => const CheckBalancesSheet()),
                child: Text(
                  'Check balances',
                  style: OrvText.callout(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// One account: its name and kind, what it holds (or what's used on it) right now; a card's limit, shared or its
/// own, whose it is, and its days (spec 0034 §4).
class AccountSheet extends ConsumerStatefulWidget {
  const AccountSheet({super.key, this.account, this.nowMinor});
  final AccountItem? account;
  final int? nowMinor;
  @override
  ConsumerState<AccountSheet> createState() => _AccountSheetState();
}

class _AccountSheetState extends ConsumerState<AccountSheet> {
  late final _name = TextEditingController(text: widget.account?.name ?? '');
  late final _balance = TextEditingController(text: widget.nowMinor == null ? '' : _rupees(widget.nowMinor!));
  late final _limit = TextEditingController(
    text: widget.account?.creditLimitMinor == null ? '' : _rupees(widget.account!.creditLimitMinor!),
  );
  late final _holder = TextEditingController(text: widget.account?.holder ?? '');
  late final _statement = TextEditingController(text: '${widget.account?.data['statementDay'] ?? ''}');
  late final _due = TextEditingController(text: '${widget.account?.data['dueDay'] ?? ''}');
  // cash charge in %, yearly fee in rupees, and the pay-by reminder (spec 0034 §4)
  late final _cashPct = TextEditingController(
    text: widget.account?.data['cashChargeBp'] == null ? '' : '${(widget.account!.data['cashChargeBp'] as num) / 100}',
  );
  late final _fee = TextEditingController(
    text: widget.account?.data['yearlyFeeMinor'] == null
        ? ''
        : _rupees((widget.account!.data['yearlyFeeMinor'] as num).toInt()),
  );
  late bool _remindDue = widget.account?.data['remindDue'] == true;
  final _poolName = TextEditingController();
  final _poolLimit = TextEditingController();
  late String _kind = widget.account?.kind ?? 'bank';

  /// '' its own limit, a pool's id, or 'new'
  late String _pool = widget.account?.poolId ?? '';

  @override
  void dispose() {
    for (final c in [_name, _balance, _limit, _holder, _statement, _due, _cashPct, _fee, _poolName, _poolLimit]) {
      c.dispose();
    }
    super.dispose();
  }

  bool get _owed => _kind == 'card' || _kind == 'loan';
  int? _bp(String s) {
    final n = double.tryParse(s.trim().replaceAll('%', ''));
    return n != null && n >= 0 && n <= 10 ? (n * 100).round() : null;
  }

  int? _dayOf(String s) {
    final n = int.tryParse(s.trim());
    return n != null && n >= 1 && n <= 31 ? n : null;
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    if (name.isEmpty) return;
    final actions = ref.read(moneyActionsProvider);
    final card = _kind == 'card';
    final bank = widget.account?.institution ?? institutionOf(name);
    String? poolId = card && _pool.isNotEmpty && _pool != 'new' ? _pool : null;
    if (card && _pool == 'new') {
      final l = toMinor(_poolLimit.text);
      if (l == null) return;
      poolId = await actions.put(moneyPool, null, {
        'name': _poolName.text.trim().isEmpty ? '${bank ?? name} cards' : _poolName.text.trim(),
        'institution': bank,
        'limitMinor': l,
      });
    }
    final id = await actions.saveAccount(widget.account?.id, {
      'name': name,
      'kind': _kind,
      'creditLimitMinor': card && poolId == null ? toMinor(_limit.text) : null,
      'poolId': poolId,
      'holder': card && _holder.text.trim().isNotEmpty ? _holder.text.trim() : null,
      'statementDay': card ? _dayOf(_statement.text) : null,
      'dueDay': card ? _dayOf(_due.text) : null,
      'cashChargeBp': card ? _bp(_cashPct.text) : null,
      'yearlyFeeMinor': card ? toMinor(_fee.text) : null,
      'remindDue': card && _remindDue,
      // the bank its name says, unless one is set already: how bank messages find it (spec 0034 §2)
      if (widget.account?.institution == null && (_kind == 'bank' || _kind == 'card' || _kind == 'loan'))
        'institution': institutionOf(name),
    });
    // what's in it now is a figure the person checked (spec 0034 §3); payments move it from here
    final bal = toMinor(_balance.text) ?? (_balance.text.trim() == '0' ? 0 : null);
    if (bal != null && bal != widget.nowMinor) {
      await actions.put(moneyPoint, null, {
        'accountId': id,
        'poolId': null,
        'at': _iso(ref.read(clockProvider)()),
        'kind': 'balance',
        'amountMinor': bal,
        'source': 'person',
      });
    }
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final pools = ref.watch(poolsProvider).value ?? const <MoneyRow>[];
    final card = _kind == 'card';
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(title: widget.account == null ? 'New account' : widget.account!.name),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            children: [
              SizedBox(
                height: 40,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: [
                    for (final (k, name) in const [
                      ('bank', 'Bank'),
                      ('card', 'Credit card'),
                      ('cash', 'Cash'),
                      ('wallet', 'Wallet'),
                      ('upi', 'UPI'),
                      ('loan', 'Loan'),
                    ])
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: FactPill(
                          icon: accountIcon(k),
                          label: name,
                          set: _kind == k,
                          onTap: () => setState(() => _kind = k),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              SheetCard(
                children: [
                  InlineField(
                    controller: _name,
                    fieldKey: const Key('account-name'),
                    hint: _owed ? 'Name — “ICICI Amazon card”' : 'Name — “HDFC savings”',
                    icon: LucideIcons.tag,
                    bold: true,
                  ),
                ],
              ),
              if (card) ...[
                const SizedBox(height: 12),
                Text('LIMIT', style: OrvText.label(l)),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    FactPill(
                      icon: LucideIcons.creditCard,
                      label: 'Its own',
                      set: _pool.isEmpty,
                      onTap: () => setState(() => _pool = ''),
                    ),
                    for (final p in pools)
                      FactPill(
                        icon: LucideIcons.link,
                        label: 'Shares ${p.data['name']}',
                        set: _pool == p.id,
                        onTap: () => setState(() => _pool = p.id),
                      ),
                    FactPill(
                      key: const Key('pool-new'),
                      icon: LucideIcons.plus,
                      label: 'Shares a new limit',
                      set: _pool == 'new',
                      onTap: () => setState(() => _pool = 'new'),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                SheetCard(
                  children: [
                    if (_pool == 'new') ...[
                      InlineField(
                        controller: _poolName,
                        fieldKey: const Key('pool-name'),
                        hint: 'Shared limit name — “HDFC cards”',
                        icon: LucideIcons.link,
                      ),
                      const SheetRule(),
                      InlineField(
                        controller: _poolLimit,
                        fieldKey: const Key('pool-limit'),
                        hint: 'Shared limit (₹)',
                        icon: LucideIcons.gauge,
                      ),
                      const SheetRule(),
                    ] else if (_pool.isEmpty) ...[
                      InlineField(controller: _limit, hint: 'Credit limit (optional)', icon: LucideIcons.gauge),
                      const SheetRule(),
                    ],
                    InlineField(
                      controller: _holder,
                      fieldKey: const Key('account-holder'),
                      hint: 'Borrowed from (empty: mine)',
                      icon: LucideIcons.user,
                    ),
                    const SheetRule(),
                    Row(
                      children: [
                        Expanded(
                          child: InlineField(controller: _statement, hint: 'Statement day', icon: LucideIcons.calendar),
                        ),
                        Expanded(
                          child: InlineField(controller: _due, hint: 'Pay by day', icon: LucideIcons.calendarCheck),
                        ),
                      ],
                    ),
                    const SheetRule(),
                    Row(
                      children: [
                        Expanded(
                          child: InlineField(
                            controller: _cashPct,
                            fieldKey: const Key('account-cash-pct'),
                            hint: 'Cash charge %',
                            icon: LucideIcons.percent,
                          ),
                        ),
                        Expanded(
                          child: InlineField(controller: _fee, hint: 'Yearly fee ₹', icon: LucideIcons.receipt),
                        ),
                      ],
                    ),
                    const SheetRule(),
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      child: OrvSwitchRow(
                        key: const Key('account-remind-due'),
                        label: 'Remind me before the pay-by day',
                        subtitle: '3 days before and on the day, if any is left',
                        value: _remindDue,
                        onChanged: (v) => setState(() => _remindDue = v),
                      ),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 14),
              Text(
                card
                    ? (_holder.text.trim().isNotEmpty ? 'My part on it right now' : 'Used on it right now')
                    : (_owed ? 'Owed on it right now' : 'In it right now'),
                textAlign: TextAlign.center,
                style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w600),
              ),
              AmountHero(controller: _balance, tone: _owed ? l.c.danger : l.c.text),
              const SizedBox(height: 8),
              Text(
                'Saved as you checked it now. Payments and bank messages move it from here.',
                textAlign: TextAlign.center,
                style: OrvText.muted(l).copyWith(fontSize: 12),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: OrvButton(
            key: const Key('account-save'),
            label: 'Save',
            variant: ButtonVariant.primary,
            expand: true,
            onPressed: _save,
          ),
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ who owes whom

class PeopleCard extends ConsumerWidget {
  const PeopleCard({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final ious = ref.watch(iousProvider).value ?? const <IouItem>[];
    final people = peopleBalances(ious);
    final now = ref.watch(clockProvider)();
    final toMe = people.where((p) => p.netMinor > 0).fold<int>(0, (a, p) => a + p.netMinor);
    final iOwe = people.where((p) => p.netMinor < 0).fold<int>(0, (a, p) => a - p.netMinor);
    return Glass(
      padding: const EdgeInsets.fromLTRB(16, 14, 10, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(LucideIcons.handCoins, size: 15, color: l.accent),
              const SizedBox(width: 6),
              Expanded(child: Text('WHO OWES WHOM', style: OrvText.label(l))),
              IconButton(
                key: const Key('iou-add'),
                tooltip: 'Add who owes whom',
                visualDensity: VisualDensity.compact,
                icon: Icon(LucideIcons.plus, size: 19, color: l.accent),
                onPressed: () => showGlassSheet<void>(context, (_) => const DebtSheet()),
              ),
            ],
          ),
          if (people.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(0, 2, 6, 8),
              child: Text(
                'Lent someone money, or holding theirs? Keep it here — with a reminder in Today when it’s due.',
                style: OrvText.muted(l).copyWith(fontSize: 12.5),
              ),
            )
          else ...[
            Row(
              children: [
                if (toMe > 0) ...[
                  Text(formatMoney(toMe), style: OrvText.heading(l).copyWith(color: l.c.success)),
                  Text(' owed to you', style: OrvText.muted(l).copyWith(fontSize: 12.5)),
                  const SizedBox(width: 14),
                ],
                if (iOwe > 0) ...[
                  Text(formatMoney(iOwe), style: OrvText.heading(l).copyWith(color: l.c.danger)),
                  Text(' you owe', style: OrvText.muted(l).copyWith(fontSize: 12.5)),
                ],
              ],
            ),
            const SizedBox(height: 4),
            for (final p in people.take(5))
              InkWell(
                borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
                onTap: () => showGlassSheet<void>(context, (_) => PersonSheet(person: p.person)),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 7),
                  child: Row(
                    children: [
                      OrvAvatar(name: p.person, size: 30),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              p.person,
                              style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14.5),
                            ),
                            Text(
                              [
                                p.netMinor > 0 ? 'owes you' : 'you owe',
                                if (p.nextDue != null) 'due ${_dueWords(p.nextDue!, now)}',
                              ].join(' · '),
                              style: OrvText.muted(l).copyWith(
                                fontSize: 12,
                                color: p.nextDue != null && p.nextDue!.compareTo(_day(now)) < 0 ? l.c.danger : null,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Text(
                        formatMoney(p.netMinor.abs()),
                        style: OrvText.body(l)
                            .copyWith(fontWeight: FontWeight.w700, color: p.netMinor > 0 ? l.c.success : l.c.danger),
                      ),
                      const SizedBox(width: 6),
                    ],
                  ),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

String _dueWords(String day, DateTime now) {
  final d = DateTime.parse(day);
  final n = DateTime(d.year, d.month, d.day).difference(DateTime(now.year, now.month, now.day)).inDays;
  if (n == 0) return 'today';
  if (n == 1) return 'tomorrow';
  if (n < 0) return '${-n}d ago';
  if (n < 7) return 'in ${n}d';
  return '${d.day}/${d.month}';
}

/// A new debt: who, which way, how much, by when — a reminder in Today, and the money moving now if it did.
class DebtSheet extends ConsumerStatefulWidget {
  const DebtSheet({super.key, this.person, this.owedToMe = true});
  final String? person;
  final bool owedToMe;
  @override
  ConsumerState<DebtSheet> createState() => _DebtSheetState();
}

class _DebtSheetState extends ConsumerState<DebtSheet> {
  late bool _owedToMe = widget.owedToMe;
  final _amount = TextEditingController();
  late final _person = TextEditingController(text: widget.person ?? '');
  final _note = TextEditingController();
  String? _due;
  bool _sure = true;
  bool _remind = true;
  String? _accountId;
  bool _busy = false;
  String? _problem;

  @override
  void initState() {
    super.initState();
    _amount.addListener(() => setState(() {}));
    _person.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _amount.dispose();
    _person.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final minor = toMinor(_amount.text);
    final who = _person.text.trim();
    if (minor == null || who.isEmpty) return setState(() => _problem = 'Who, and how much?');
    setState(() => _busy = true);
    final now = ref.read(clockProvider)();
    final money = ref.read(moneyActionsProvider);
    String? taskId;
    if (_due != null && _remind) {
      taskId = await ref.read(todayActionsProvider).addParsed({
        'title': _owedToMe ? 'Collect ${formatMoney(minor)} from $who' : 'Pay ${formatMoney(minor)} back to $who',
        'dueDate': _due,
        'notes': _note.text.trim(),
        'tags': ['money'],
        'priority': 2,
      }, source: 'money');
    }
    final id = await money.saveIou(null, {
      'person': who,
      'direction': _owedToMe ? 'owed_to_me' : 'i_owe',
      'amountMinor': minor,
      'note': _note.text.trim(),
      'dueDate': _due,
      'sure': _sure,
      'taskId': taskId,
      'startedAt': _iso(now),
    });
    // the money moved now too: lent from an account, or borrowed into one (not spending, not income)
    if (_accountId != null) {
      await money.add({
        'amountMinor': minor,
        'direction': _owedToMe ? 'debit' : 'credit',
        'title': _owedToMe ? 'Lent to $who' : 'Borrowed from $who',
        'merchant': who,
        'accountId': _accountId,
        'counted': false,
        'iouId': id,
        'occurredAt': _iso(now),
        'reviewed': true,
      });
    }
    if (!mounted) return;
    Toaster.of(context).show(
      _owedToMe ? '$who owes you ${formatMoney(minor)}' : 'You owe $who ${formatMoney(minor)}',
      body: taskId == null ? null : 'A reminder is in Today',
      tone: ToastTone.success,
    );
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final loc = MaterialLocalizations.of(context);
    final known = {for (final d in ref.watch(iousProvider).value ?? const <IouItem>[]) d.person.trim()}
        .where(
          (p) =>
              p.isNotEmpty && p.toLowerCase().contains(_person.text.trim().toLowerCase()) && p != _person.text.trim(),
        )
        .take(6);
    final accounts = (ref.watch(accountsProvider).value ?? const <AccountItem>[]).where((a) => !a.archived).toList();
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHead(title: 'Who owes whom'),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            children: [
              Segment<bool>(
                value: _owedToMe,
                onChanged: (v) => setState(() => _owedToMe = v),
                options: [
                  (true, 'They owe me', LucideIcons.arrowDownLeft, l.c.success),
                  (false, 'I owe them', LucideIcons.arrowUpRight, l.c.danger),
                ],
              ),
              const SizedBox(height: 8),
              AmountHero(controller: _amount, tone: _owedToMe ? l.c.success : l.c.danger, autofocus: true),
              const SizedBox(height: 8),
              SheetCard(
                children: [
                  InlineField(
                    controller: _person,
                    fieldKey: const Key('iou-person'),
                    hint: 'Who — “Rahul”',
                    icon: LucideIcons.user,
                    bold: true,
                  ),
                  const SheetRule(),
                  InlineField(controller: _note, hint: 'For what — “cash for his rent”', icon: LucideIcons.pencilLine),
                ],
              ),
              if (known.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Wrap(
                    spacing: 6,
                    children: [
                      for (final p in known)
                        FactPill(icon: LucideIcons.user, label: p, set: false, onTap: () => _person.text = p),
                    ],
                  ),
                ),
              const SizedBox(height: 10),
              SheetCard(
                children: [
                  SheetRow(
                    icon: LucideIcons.calendarClock,
                    label: _owedToMe ? 'Back by' : 'Pay back by',
                    value: _due == null ? 'No date' : loc.formatMediumDate(DateTime.parse(_due!)),
                    onTap: () async {
                      final d = await showDatePicker(
                        context: context,
                        initialDate: now.add(const Duration(days: 7)),
                        firstDate: now.subtract(const Duration(days: 365)),
                        lastDate: now.add(const Duration(days: 365 * 3)),
                      );
                      if (d != null) setState(() => _due = _day(d));
                    },
                  ),
                  if (_due != null) ...[
                    const SheetRule(),
                    SheetRow(
                      icon: LucideIcons.bellRing,
                      label: 'Remind me in Today',
                      trailing: Switch(
                        value: _remind,
                        onChanged: (v) => setState(() => _remind = v),
                        activeTrackColor: l.accent,
                        inactiveTrackColor: l.c.line,
                      ),
                    ),
                  ],
                  if (_owedToMe) ...[
                    const SheetRule(),
                    SheetRow(
                      icon: LucideIcons.shieldCheck,
                      label: 'Sure to come back',
                      trailing: Switch(
                        value: _sure,
                        onChanged: (v) => setState(() => _sure = v),
                        activeTrackColor: l.accent,
                        inactiveTrackColor: l.c.line,
                      ),
                    ),
                  ],
                  if (accounts.isNotEmpty) ...[
                    const SheetRule(),
                    SheetRow(
                      icon: LucideIcons.landmark,
                      label: _owedToMe ? 'Money left from' : 'Money came into',
                      value: accounts.where((a) => a.id == _accountId).firstOrNull?.name ?? 'Not now',
                      onTap: () async {
                        final v = await pickOne<String>(context, _owedToMe ? 'Paid out from' : 'Came into', [
                          for (final a in accounts)
                            PickOption(a.id, a.name, icon: accountIcon(a.kind), selected: a.id == _accountId),
                          PickOption(
                            '',
                            'It didn’t move now',
                            icon: LucideIcons.circleSlash,
                            selected: _accountId == null,
                          ),
                        ]);
                        if (v != null) setState(() => _accountId = v.isEmpty ? null : v);
                      },
                    ),
                  ],
                ],
              ),
              if (!_sure && _owedToMe)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    'Shown, but not counted in what’s in your hand.',
                    style: OrvText.muted(l).copyWith(fontSize: 12),
                  ),
                ),
              if (_problem != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(_problem!, style: OrvText.muted(l).copyWith(color: l.c.danger)),
                ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: OrvButton(
            key: const Key('iou-save'),
            label: 'Save',
            variant: ButtonVariant.primary,
            expand: true,
            loading: _busy,
            onPressed: _save,
          ),
        ),
      ],
    );
  }
}

/// Everything with one person: what's open and what's done; record a payment, settle, or add another.
class PersonSheet extends ConsumerWidget {
  const PersonSheet({super.key, required this.person});
  final String person;

  Future<void> _record(BuildContext context, WidgetRef ref, IouItem d) async {
    final c = TextEditingController(text: _rupees(d.leftMinor));
    final minor = await showGlassSheet<int>(
      context,
      (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SheetHead(
            title: d.owedToMe ? '${d.person} paid you' : 'You paid ${d.person}',
            subtitle: '${formatMoney(d.leftMinor)} left of ${formatMoney(d.amountMinor)}',
          ),
          AmountHero(controller: c, tone: d.owedToMe ? ctx.orv.c.success : ctx.orv.c.danger, autofocus: true),
          Padding(
            padding: const EdgeInsets.all(16),
            child: OrvButton(
              label: 'Record',
              variant: ButtonVariant.primary,
              expand: true,
              onPressed: () => Navigator.of(ctx).pop(toMinor(c.text)),
            ),
          ),
        ],
      ),
    );
    if (minor == null) return;
    final now = ref.read(clockProvider)();
    final money = ref.read(moneyActionsProvider);
    final paid = (d.paidMinor + minor).clamp(0, d.amountMinor);
    await money.add({
      'amountMinor': minor,
      'direction': d.owedToMe ? 'credit' : 'debit',
      'title': d.owedToMe ? '${d.person} paid back' : 'Paid back ${d.person}',
      'merchant': d.person,
      'counted': false,
      'iouId': d.id,
      'occurredAt': _iso(now),
      'reviewed': true,
    });
    await money.saveIou(d.id, {'paidMinor': paid, if (paid >= d.amountMinor) 'settledAt': _iso(now)});
    if (paid >= d.amountMinor && d.taskId != null) {
      await ref.read(todayActionsProvider).complete(d.taskId!, true);
    }
    if (context.mounted) {
      unawaited(HapticFeedback.mediumImpact());
      Toaster.of(context).show(
        paid >= d.amountMinor ? 'All settled with ${d.person}' : '${formatMoney(d.amountMinor - paid)} left',
        tone: ToastTone.success,
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final all = (ref.watch(iousProvider).value ?? const <IouItem>[])
        .where((d) => d.person.trim().toLowerCase() == person.trim().toLowerCase())
        .toList();
    final open = all.where((d) => d.open).toList();
    final done = all.where((d) => !d.open).toList();
    final net = open.fold<int>(0, (a, d) => a + (d.owedToMe ? d.leftMinor : -d.leftMinor));
    Widget debt(IouItem d) {
      final progress = d.amountMinor == 0 ? 0.0 : d.paidMinor / d.amountMinor;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  d.owedToMe ? LucideIcons.arrowDownLeft : LucideIcons.arrowUpRight,
                  size: 16,
                  color: d.owedToMe ? l.c.success : l.c.danger,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        d.note.isEmpty ? (d.owedToMe ? 'Owes you' : 'You owe') : d.note,
                        style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14),
                      ),
                      Text(
                        [
                          loc.formatMediumDate(d.startedAt),
                          if (d.dueDate != null) 'due ${loc.formatShortMonthDay(DateTime.parse(d.dueDate!))}',
                          if (!d.sure && d.owedToMe) 'not sure',
                          if (!d.open) 'settled',
                        ].join(' · '),
                        style: OrvText.muted(l).copyWith(fontSize: 12),
                      ),
                    ],
                  ),
                ),
                Text(
                  d.open ? formatMoney(d.leftMinor) : formatMoney(d.amountMinor),
                  style: OrvText.body(l).copyWith(
                    fontWeight: FontWeight.w700,
                    decoration: d.open ? null : TextDecoration.lineThrough,
                    color: d.open ? (d.owedToMe ? l.c.success : l.c.danger) : l.c.text3,
                  ),
                ),
              ],
            ),
            if (d.open && d.paidMinor > 0) ...[
              const SizedBox(height: 6),
              ClipRRect(
                borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                child: LinearProgressIndicator(
                  value: progress,
                  minHeight: 4,
                  color: l.c.success,
                  backgroundColor: l.c.line,
                ),
              ),
              Text(
                '${formatMoney(d.paidMinor)} of ${formatMoney(d.amountMinor)} back',
                style: OrvText.muted(l).copyWith(fontSize: 11),
              ),
            ],
            if (d.open)
              Row(
                children: [
                  TextButton.icon(
                    icon: const Icon(LucideIcons.check, size: 15),
                    label: Text(d.owedToMe ? 'They paid' : 'I paid'),
                    onPressed: () => _record(context, ref, d),
                  ),
                  TextButton(
                    onPressed: () async {
                      final now = ref.read(clockProvider)();
                      await ref.read(moneyActionsProvider).saveIou(d.id, {'settledAt': _iso(now)});
                      if (d.taskId != null) await ref.read(todayActionsProvider).complete(d.taskId!, true);
                    },
                    child: const Text('Forget it'),
                  ),
                ],
              ),
          ],
        ),
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: person,
          subtitle: net == 0
              ? 'All square'
              : (net > 0 ? 'Owes you ${formatMoney(net)}' : 'You owe ${formatMoney(-net)}'),
          trailing: IconButton(
            tooltip: 'Add another',
            icon: Icon(LucideIcons.plus, color: l.accent),
            onPressed: () => showGlassSheet<void>(context, (_) => DebtSheet(person: person, owedToMe: net >= 0)),
          ),
        ),
        Flexible(
          child: ListView(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            children: [
              for (final d in open) debt(d),
              if (done.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text('SETTLED', style: OrvText.label(l)),
                for (final d in done.take(10)) debt(d),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
