import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/brain.dart';
import '../money/money.dart';
import '../money/parse.dart' show cleanMerchant;
import '../money/spend_date.dart';
import 'money_activity.dart' show capturedSources, seenInWords;
import 'money_manage.dart' show SmartFill, toMinor;
import 'money_ui.dart';
import 'sheets.dart';
import 'today_kit.dart';

/// Add or change a payment (spec 0014): the amount first, what it was for, who was paid, the category as icons,
/// then compact rows — when, account, between people, counted or not, a note. One sheet for add and edit.
Future<void> openPayment(BuildContext context, {TxItem? tx, Map<String, dynamic>? seed}) =>
    showGlassSheet<void>(context, (_) => PaymentSheet(tx: tx, seed: seed));

/// How a payment is between you and someone else.
enum Between { none, theyOwe, repaidMe, iOwe, iRepaid }

class PaymentSheet extends ConsumerStatefulWidget {
  const PaymentSheet({super.key, this.tx, this.seed});
  final TxItem? tx;

  /// amount (rupees text), credit, merchant, title, categoryId, date, time, note, rrule
  final Map<String, dynamic>? seed;
  @override
  ConsumerState<PaymentSheet> createState() => _PaymentSheetState();
}

class _PaymentSheetState extends ConsumerState<PaymentSheet> {
  late final TextEditingController _amount;
  late final TextEditingController _title;
  late final TextEditingController _merchant;
  late final TextEditingController _note;
  final _person = TextEditingController();

  /// 'debit' | 'credit' | 'move'
  late String _kind;
  String? _categoryId;
  String? _accountId;
  String? _toAccountId;
  late String _date;
  String? _time;
  late bool _counted;
  Between _between = Between.none;
  String? _settleIouId;
  bool _catTouched = false;
  bool _acctTouched = false;
  String? _why;
  String? _problem;
  bool _busy = false;
  bool _noteOpen = false;

  /// how it is filed, for the others with this name and the next ones too (spec 0037 §4)
  bool _all = false;

  bool get _editing => widget.tx != null;

  @override
  void initState() {
    super.initState();
    final t = widget.tx;
    final s = widget.seed ?? const <String, dynamic>{};
    final now = ref.read(clockProvider)();
    String rupees(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : (minor / 100).toStringAsFixed(2);
    _amount = TextEditingController(text: t != null ? rupees(t.amountMinor) : (s['amount'] as String? ?? ''));
    _title = TextEditingController(text: t?.title ?? (s['title'] as String? ?? ''));
    _merchant = TextEditingController(text: t?.merchant ?? (s['merchant'] as String? ?? ''));
    _note = TextEditingController(text: t?.note ?? (s['note'] as String? ?? ''));
    _noteOpen = _note.text.isNotEmpty;
    _kind = t != null
        ? (t.transfer ? 'move' : (t.credit ? 'credit' : 'debit'))
        : ((s['credit'] as bool? ?? false) ? 'credit' : 'debit');
    _categoryId = t?.categoryId ?? s['categoryId'] as String?;
    _catTouched = _categoryId != null;
    _accountId = t?.accountId;
    _acctTouched = _accountId != null;
    _toAccountId = t?.toAccountId;
    final at = t?.occurredAt;
    _date = at != null ? dayKeyOf(at) : (s['date'] as String? ?? dayKeyOf(now));
    _time = at != null
        ? '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}'
        : s['time'] as String?;
    _counted = t?.counted ?? true;
    _merchant.addListener(_onMerchant);
    _amount.addListener(() => setState(() {}));
    _title.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    for (final c in [_amount, _title, _merchant, _note, _person]) {
      c.dispose();
    }
    super.dispose();
  }

  static String dayKeyOf(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  void _onMerchant() {
    final p = ref.read(merchantProfilesProvider)[merchantKey(_merchant.text)];
    setState(() {
      if (!_catTouched) {
        if (p?.categoryId != null) {
          _categoryId = p!.categoryId;
          final times = (p.filed * p.categoryShare).round();
          _why = times <= 1 ? 'Like last time at ${p.merchant}' : 'Like your last $times at ${p.merchant}';
        } else {
          final guess = cleanMerchant(_merchant.text).category;
          final c = (ref.read(categoriesProvider).value ?? const <CategoryItem>[])
              .where((c) => guess != null && c.slug == guess)
              .firstOrNull;
          _categoryId = c?.id;
          _why = c == null ? null : 'Sounds like ${c.name}';
        }
      }
      if (!_acctTouched && p?.accountId != null) _accountId = p!.accountId;
    });
  }

  void _useProfile(MerchantProfile p, {bool amount = true}) {
    _merchant.removeListener(_onMerchant);
    _merchant.text = p.merchant;
    _merchant.addListener(_onMerchant);
    if (amount && toMinor(_amount.text) == null) {
      _amount.text = p.medianMinor % 100 == 0 ? '${p.medianMinor ~/ 100}' : (p.medianMinor / 100).toStringAsFixed(2);
    }
    if (_kind != 'move') _kind = p.credit ? 'credit' : 'debit';
    _onMerchant();
  }

  Color _tone(OrvLook l) => switch (_kind) {
    'credit' => l.c.success,
    'move' => l.accent,
    _ => l.c.text,
  };

  // ------------------------------------------------------------------ pickers

  Future<void> _pickWhen() async {
    final now = ref.read(clockProvider)();
    final today = dayKeyOf(now);
    final yesterday = dayKeyOf(now.subtract(const Duration(days: 1)));
    final v = await pickOne<String>(context, 'When', [
      PickOption(today, 'Today', icon: LucideIcons.sun, selected: _date == today),
      PickOption(yesterday, 'Yesterday', icon: LucideIcons.history, selected: _date == yesterday),
      const PickOption('pick', 'Pick a day…', icon: LucideIcons.calendarSearch),
      PickOption('time', _time == null ? 'Add a time…' : 'Change the time ($_time)', icon: LucideIcons.clock),
      if (_time != null) const PickOption('notime', 'No time', icon: LucideIcons.circleSlash),
    ]);
    if (v == null || !mounted) return;
    if (v == 'pick') {
      final d = await showDatePicker(
        context: context,
        initialDate: DateTime.parse(_date),
        firstDate: DateTime(now.year - 5),
        lastDate: now,
      );
      if (d != null) setState(() => _date = dayKeyOf(d));
    } else if (v == 'time') {
      final parts = _time?.split(':').map(int.parse).toList();
      final t = await showTimePicker(
        context: context,
        initialTime: TimeOfDay(hour: parts?[0] ?? now.hour, minute: parts?[1] ?? now.minute),
      );
      if (t != null) {
        setState(() => _time = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}');
      }
    } else if (v == 'notime') {
      setState(() => _time = null);
    } else {
      setState(() => _date = v);
    }
  }

  Future<void> _pickAccount({bool to = false}) async {
    final accounts = (ref.read(accountsProvider).value ?? const <AccountItem>[]).where((a) => !a.archived).toList();
    final cur = to ? _toAccountId : _accountId;
    final v = await pickOne<String>(context, to ? 'Moved to' : (_kind == 'credit' ? 'Into' : 'Paid from'), [
      for (final a in accounts)
        PickOption(
          a.id,
          '${a.name}${a.last4 == null ? '' : ' ··${a.last4}'}',
          icon: _accountIcon(a.kind),
          sub: a.owed ? 'Card / loan' : null,
          selected: a.id == cur,
        ),
      PickOption('', 'Not set', icon: LucideIcons.circleSlash, selected: cur == null),
    ]);
    if (v == null) return;
    setState(() {
      if (to) {
        _toAccountId = v.isEmpty ? null : v;
      } else {
        _acctTouched = true;
        _accountId = v.isEmpty ? null : v;
      }
    });
  }

  Future<void> _pickBetween() async {
    final credit = _kind == 'credit';
    final v = await pickOne<Between>(context, 'Between you and someone?', [
      PickOption(Between.none, 'No, it’s just mine', icon: LucideIcons.user, selected: _between == Between.none),
      if (!credit) ...[
        PickOption(
          Between.theyOwe,
          'I lent it / paid for someone',
          sub: 'They owe you; not counted as spending',
          icon: LucideIcons.handCoins,
          selected: _between == Between.theyOwe,
        ),
        PickOption(
          Between.iRepaid,
          'Paying back what I owed',
          sub: 'Settles a debt; not spending',
          icon: LucideIcons.undo2,
          selected: _between == Between.iRepaid,
        ),
      ] else ...[
        PickOption(
          Between.repaidMe,
          'Someone paid me back',
          sub: 'Settles what they owe; not income',
          icon: LucideIcons.undo2,
          selected: _between == Between.repaidMe,
        ),
        PickOption(
          Between.iOwe,
          'I borrowed it / holding it for someone',
          sub: 'You owe it; not income',
          icon: LucideIcons.handCoins,
          selected: _between == Between.iOwe,
        ),
      ],
    ]);
    if (v == null || !mounted) return;
    setState(() {
      _between = v;
      _settleIouId = null;
    });
    if (v == Between.repaidMe || v == Between.iRepaid) await _pickDebt(owedToMe: v == Between.repaidMe);
  }

  Future<void> _pickDebt({required bool owedToMe}) async {
    final open = (ref.read(iousProvider).value ?? const <IouItem>[]).where((d) => d.open && d.owedToMe == owedToMe);
    if (open.isEmpty) {
      Toaster.of(context).show(owedToMe ? 'Nobody owes you anything yet' : 'You don’t owe anyone yet');
      setState(() => _between = Between.none);
      return;
    }
    final v = await pickOne<String>(context, owedToMe ? 'Who paid you back?' : 'Who are you paying back?', [
      for (final d in open)
        PickOption(
          d.id,
          '${d.person} · ${formatMoney(d.leftMinor)} left',
          sub: d.note.isEmpty ? null : d.note,
          icon: LucideIcons.user,
          selected: d.id == _settleIouId,
        ),
    ]);
    if (v == null) return;
    final d = open.firstWhere((d) => d.id == v);
    setState(() {
      _settleIouId = v;
      if (toMinor(_amount.text) == null) {
        _amount.text = d.leftMinor % 100 == 0 ? '${d.leftMinor ~/ 100}' : (d.leftMinor / 100).toStringAsFixed(2);
      }
      if (_title.text.trim().isEmpty) _title.text = owedToMe ? '${d.person} paid back' : 'Paid back ${d.person}';
    });
  }

  // ------------------------------------------------------------------ save

  Future<void> _save() async {
    final now = ref.read(clockProvider)();
    final minor = toMinor(_amount.text);
    if (minor == null) return setState(() => _problem = 'Enter an amount above zero.');
    if (_date.compareTo(dayKeyOf(now)) > 0) {
      return setState(() => _problem = 'That day hasn’t happened yet.');
    }
    // one that came from a statement may not say where it went; a new one must
    if (_kind == 'move' &&
        (_editing
            ? _accountId != null && _accountId == _toAccountId
            : _accountId == null || _toAccountId == null || _accountId == _toAccountId)) {
      return setState(() => _problem = 'Pick both accounts the money moved between.');
    }
    if ((_between == Between.theyOwe || _between == Between.iOwe) && _person.text.trim().isEmpty) {
      return setState(() => _problem = 'Who is it with?');
    }
    setState(() => _busy = true);
    final actions = ref.read(moneyActionsProvider);
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    unawaited(HapticFeedback.lightImpact());
    final credit = _kind == 'credit';
    final title = _title.text.trim();
    try {
      final at = occurredAtFor(date: _date, time: _time, now: now);
      String? iouId = widget.tx?.iouId;
      // between people: a new debt, or a payment towards one
      if (!_editing && (_between == Between.theyOwe || _between == Between.iOwe)) {
        iouId = await actions.saveIou(null, {
          'person': _person.text.trim(),
          'direction': _between == Between.theyOwe ? 'owed_to_me' : 'i_owe',
          'amountMinor': minor,
          'note': title,
          'startedAt': at.toUtc().toIso8601String(),
        });
      } else if (!_editing && _settleIouId != null) {
        final d = (ref.read(iousProvider).value ?? const <IouItem>[]).firstWhere((d) => d.id == _settleIouId);
        final paid = (d.paidMinor + minor).clamp(0, d.amountMinor);
        await actions.saveIou(d.id, {
          'paidMinor': paid,
          if (paid >= d.amountMinor) 'settledAt': now.toUtc().toIso8601String(),
        });
        iouId = d.id;
      }
      final between = _between != Between.none || (widget.tx?.iouId != null);
      final fields = <String, dynamic>{
        'amountMinor': minor,
        'direction': credit ? 'credit' : 'debit',
        'title': title,
        'merchant': _merchant.text.trim(),
        'categoryId': _kind == 'move' ? null : _categoryId,
        'accountId': _accountId,
        'toAccountId': _kind == 'move' ? _toAccountId : null,
        'transfer': _kind == 'move',
        'counted': _kind != 'move' && !between && _counted,
        'iouId': iouId,
        'note': _note.text,
        'occurredAt': at.toUtc().toIso8601String(),
        'reviewed': true,
      };
      if (_editing) {
        final alike = _all && _refiled ? _alike() : const <TxItem>[];
        final before = {
          for (final t in alike)
            t.id: {'categoryId': t.categoryId, 'counted': t.counted, 'transfer': t.transfer, 'reviewed': t.reviewed},
        };
        await actions.update(widget.tx!.id, fields);
        for (final t in alike) {
          await actions.update(t.id, {
            for (final k in const ['categoryId', 'counted', 'transfer', 'reviewed']) k: fields[k],
          });
        }
        final name = _merchant.text.trim();
        if (_all && _refiled) {
          // the server files the next ones the same way; offline or refused, these are filed all the same
          unawaited(
            ref
                .read(apiProvider)
                .post<dynamic>('/money/rules', {
                  'merchant': name,
                  'action': _kind == 'move' ? 'transfer' : (_counted ? 'category' : 'person'),
                  'categoryId': fields['categoryId'],
                  'always': true,
                })
                .then((_) {}, onError: (Object _) {}),
          );
          toaster.show(
            '${alike.length + 1} from $name filed',
            body: 'The next ones too.',
            tone: ToastTone.success,
            action: alike.isEmpty ? null : 'Undo',
            onAction: () async {
              for (final MapEntry(key: id, value: was) in before.entries) {
                await actions.update(id, was);
              }
            },
          );
        } else {
          toaster.show('Saved', tone: ToastTone.success);
        }
      } else {
        await actions.add(fields);
        toaster.show(
          '${_kind == 'move' ? 'Moved' : (credit ? 'Received' : 'Spent')} ${formatMoney(minor)}',
          body: title.isEmpty ? (_merchant.text.trim().isEmpty ? null : _merchant.text.trim()) : title,
          tone: ToastTone.success,
        );
      }
      if (nav.mounted) nav.pop();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// How it is filed changed: offered to the others with this name.
  bool get _refiled {
    final t = widget.tx;
    if (t == null || merchantKey(_merchant.text).isEmpty || _between != Between.none || t.iouId != null) return false;
    final moved = _kind == 'move';
    return (moved != t.transfer || (!moved && _counted != t.counted) || (!moved && _categoryId != t.categoryId)) &&
        (moved || !_counted || _categoryId != null);
  }

  List<TxItem> _alike() {
    final t = widget.tx!;
    final key = merchantKey(_merchant.text);
    return [
      for (final x in ref.read(transactionsProvider).value ?? const <TxItem>[])
        if (x.id != t.id &&
            x.credit == t.credit &&
            x.refundOf == null &&
            x.iouId == null &&
            merchantKey(x.merchant) == key)
          x,
    ];
  }

  /// Where this payment was seen ("Seen in SMS and mail, counted once", spec 0027 §B) and, for money in, the
  /// payment it gives money back for (§D).
  List<Widget> _provenance(OrvLook l) {
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final t = txs.where((x) => x.id == widget.tx!.id).firstOrNull ?? widget.tx!;
    final sources = capturedSources(t);
    final original = txs.where((x) => x.id == t.refundOf).firstOrNull;
    final loc = MaterialLocalizations.of(context);
    return [
      if (sources.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(sources.length > 1 ? LucideIcons.layers : LucideIcons.radioTower, size: 13, color: l.c.text3),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  sources.length > 1
                      ? 'Seen in ${seenInWords(sources)}, counted once'
                      : 'Read from ${seenInWords(sources)}',
                  style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
                ),
              ),
            ],
          ),
        ),
      if (t.credit && !t.transfer) ...[
        const SizedBox(height: 10),
        SheetCard(
          children: [
            SheetRow(
              icon: LucideIcons.undo2,
              label: 'Refund of',
              value: original == null
                  ? 'Not a refund'
                  : '${original.label.isEmpty ? 'a payment' : original.label} · ${formatMoney(original.amountMinor)}, '
                        '${loc.formatShortMonthDay(original.occurredAt)}',
              tone: original == null ? null : l.c.success,
              onTap: () => _pickRefund(t, txs),
            ),
          ],
        ),
      ],
    ];
  }

  /// Link money in to the payment it refunds: same merchant first, then any payment of at least that much in the
  /// last 60 days. Linked, it counts, and comes off that payment's category.
  Future<void> _pickRefund(TxItem t, List<TxItem> txs) async {
    final since = t.occurredAt.subtract(const Duration(days: 60));
    final key = merchantKey(t.merchant);
    final options =
        txs
            .where(
              (x) =>
                  !x.credit &&
                  !x.transfer &&
                  x.amountMinor >= t.amountMinor &&
                  x.occurredAt.isAfter(since) &&
                  x.occurredAt.isBefore(t.occurredAt),
            )
            .toList()
          ..sort((a, b) {
            final sa = key.isNotEmpty && merchantKey(a.merchant) == key ? 0 : 1;
            final sb = key.isNotEmpty && merchantKey(b.merchant) == key ? 0 : 1;
            return sa != sb ? sa - sb : b.occurredAt.compareTo(a.occurredAt);
          });
    final loc = MaterialLocalizations.of(context);
    final v = await pickOne<String>(context, 'Money back for…', [
      PickOption('', 'Not a refund', icon: LucideIcons.circleSlash, selected: t.refundOf == null),
      for (final x in options.take(12))
        PickOption(
          x.id,
          x.label.isEmpty ? 'Payment' : x.label,
          sub: '${formatMoney(x.amountMinor)} · ${loc.formatShortMonthDay(x.occurredAt)}',
          icon: LucideIcons.receipt,
          selected: x.id == t.refundOf,
        ),
    ]);
    if (v == null) return;
    await ref.read(moneyActionsProvider).update(t.id, {
      'refundOf': v.isEmpty ? null : v,
      if (v.isNotEmpty) ...{'counted': true, 'reviewed': true},
    });
    if (v.isNotEmpty) setState(() => _counted = true);
  }

  // ------------------------------------------------------------------ build

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final loc = MaterialLocalizations.of(context);
    final accounts = (ref.watch(accountsProvider).value ?? const <AccountItem>[]).where((a) => !a.archived).toList();
    final cats = (ref.watch(categoriesProvider).value ?? const <CategoryItem>[])
        .where((c) => !c.archived && c.kind == (_kind == 'credit' ? 'income' : 'expense'))
        .toList();
    final ious = ref.watch(iousProvider).value ?? const <IouItem>[];
    final linked = ious.where((d) => d.id == (widget.tx?.iouId ?? _settleIouId)).firstOrNull;
    final today = dayKeyOf(now);
    final when = [
      _date == today
          ? 'Today'
          : (_date == dayKeyOf(now.subtract(const Duration(days: 1)))
                ? 'Yesterday'
                : loc.formatMediumDate(DateTime.parse(_date))),
      ?_time,
    ].join(', ');
    String acct(String? id) {
      final a = accounts.where((a) => a.id == id).firstOrNull;
      return a == null ? 'Not set' : '${a.name}${a.last4 == null ? '' : ' ··${a.last4}'}';
    }

    final betweenLabel = switch (_between) {
      Between.none => linked == null ? 'No' : '${linked.person} · ${linked.owedToMe ? 'owes you' : 'you owe'}',
      Between.theyOwe => 'They’ll owe you',
      Between.repaidMe => linked == null ? 'Paid back' : '${linked.person} paid back',
      Between.iOwe => 'You’ll owe it',
      Between.iRepaid => linked == null ? 'Paying back' : 'Paying back ${linked.person}',
    };
    final max = MediaQuery.sizeOf(context).height * 0.92 - MediaQuery.viewInsetsOf(context).bottom;

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: max.clamp(320, double.infinity)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SheetHead(
            title: _editing ? 'Payment' : 'New payment',
            subtitle: _editing && widget.tx!.rawMerchant.isNotEmpty && widget.tx!.rawMerchant != widget.tx!.merchant
                ? 'The message said: ${widget.tx!.rawMerchant}'
                : null,
            trailing: _editing
                ? IconButton(
                    tooltip: 'Delete payment',
                    icon: Icon(LucideIcons.trash2, size: 19, color: l.c.danger),
                    onPressed: () async {
                      final ok = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: const Text('Delete this payment?'),
                          actions: [
                            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Keep')),
                            TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Delete')),
                          ],
                        ),
                      );
                      if (ok != true) return;
                      await ref.read(moneyActionsProvider).remove(widget.tx!.id);
                      if (context.mounted) Navigator.of(context).pop();
                    },
                  )
                : null,
          ),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
              children: [
                Segment<String>(
                  value: _kind,
                  onChanged: (v) => setState(() {
                    _kind = v;
                    _between = Between.none;
                    _settleIouId = null;
                    if (!_catTouched) _categoryId = null;
                  }),
                  options: [
                    ('debit', 'Spent', LucideIcons.arrowUpRight, l.c.danger),
                    ('credit', 'Got', LucideIcons.arrowDownLeft, l.c.success),
                    ('move', 'Moved', LucideIcons.arrowLeftRight, l.accent),
                  ],
                ),
                const SizedBox(height: 10),
                AmountHero(controller: _amount, tone: _tone(l), autofocus: !_editing),
                if (_editing) ..._provenance(l),
                const SizedBox(height: 10),
                SheetCard(
                  children: [
                    InlineField(
                      controller: _title,
                      fieldKey: const Key('money-title'),
                      hint: _kind == 'move' ? 'What for — “card bill”' : 'What for — “Dinner with Riya”',
                      icon: LucideIcons.pencilLine,
                      bold: true,
                      size: 16,
                    ),
                    if (_kind != 'move') ...[
                      const SheetRule(),
                      InlineField(
                        controller: _merchant,
                        fieldKey: const Key('money-merchant'),
                        hint: _kind == 'credit' ? 'From whom' : 'Paid to (shop, person, app)',
                        icon: LucideIcons.store,
                      ),
                    ],
                  ],
                ),
                if (_kind != 'move')
                  SmartFill(
                    merchant: _merchant.text,
                    amountMinor: toMinor(_amount.text),
                    why: _why,
                    onPick: _useProfile,
                    onAmount: (m) =>
                        setState(() => _amount.text = m % 100 == 0 ? '${m ~/ 100}' : (m / 100).toStringAsFixed(2)),
                  ),
                if (_kind != 'move' && _between == Between.none && (linked == null)) ...[
                  const SizedBox(height: 12),
                  CategoryPicker(
                    cats: cats,
                    value: _categoryId,
                    onChanged: (v) => setState(() {
                      _catTouched = true;
                      _why = null;
                      _categoryId = v;
                    }),
                  ),
                ],
                const SizedBox(height: 10),
                SheetCard(
                  children: [
                    SheetRow(icon: LucideIcons.calendar, label: 'When', value: when, onTap: _pickWhen),
                    if (accounts.isNotEmpty) ...[
                      const SheetRule(),
                      SheetRow(
                        icon: LucideIcons.landmark,
                        label: _kind == 'move' ? 'From' : (_kind == 'credit' ? 'Into' : 'From'),
                        value: acct(_accountId),
                        onTap: () => _pickAccount(),
                      ),
                    ],
                    if (_kind == 'move') ...[
                      const SheetRule(),
                      SheetRow(
                        icon: LucideIcons.arrowRight,
                        label: 'To',
                        value: acct(_toAccountId),
                        onTap: () => _pickAccount(to: true),
                      ),
                    ],
                    if (_kind != 'move') ...[
                      const SheetRule(),
                      SheetRow(
                        icon: LucideIcons.users,
                        label: 'With someone',
                        value: betweenLabel,
                        tone: _between != Between.none || linked != null ? l.accent : null,
                        onTap: _editing ? null : _pickBetween,
                      ),
                      if (_between == Between.theyOwe || _between == Between.iOwe) ...[
                        const SheetRule(),
                        InlineField(
                          controller: _person,
                          fieldKey: const Key('money-person'),
                          hint: _between == Between.theyOwe ? 'Who owes you? (name)' : 'Whose money is it? (name)',
                          icon: LucideIcons.user,
                        ),
                      ],
                    ],
                    if (_kind != 'move' && _between == Between.none && linked == null) ...[
                      const SheetRule(),
                      SheetRow(
                        icon: LucideIcons.chartPie,
                        label: _kind == 'credit' ? 'Counts as income' : 'Counts as spending',
                        trailing: Switch(
                          value: _counted,
                          onChanged: (v) => setState(() => _counted = v),
                          activeTrackColor: l.accent,
                          inactiveTrackColor: l.c.line,
                        ),
                      ),
                    ],
                    const SheetRule(),
                    if (_noteOpen)
                      InlineField(
                        controller: _note,
                        hint: 'Details, a reference…',
                        icon: LucideIcons.stickyNote,
                        maxLines: 4,
                      )
                    else
                      SheetRow(
                        icon: LucideIcons.stickyNote,
                        label: 'Note',
                        value: '+ Add',
                        onTap: () => setState(() => _noteOpen = true),
                      ),
                  ],
                ),
                if (_editing && _refiled) ...[
                  const SizedBox(height: 10),
                  SheetCard(
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(14, 8, 12, 8),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(() {
                                final n = _alike().length;
                                final name = _merchant.text.trim();
                                return n == 0 ? '$name from now on too' : 'The other $n from $name, and from now on';
                              }(), style: OrvText.callout(l)),
                            ),
                            const SizedBox(width: 10),
                            Switch(
                              key: const Key('money-all-alike'),
                              value: _all,
                              onChanged: (v) => setState(() => _all = v),
                              activeTrackColor: l.accent,
                              inactiveTrackColor: l.c.line,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
                if (_problem != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(_problem!, style: OrvText.muted(l).copyWith(color: l.c.danger)),
                  ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: OrvButton(
              key: const Key('money-save'),
              label: (_editing
                  ? 'Save'
                  : '${_kind == 'move' ? 'Move' : (_kind == 'credit' ? 'Add money in' : 'Add spending')}${toMinor(_amount.text) == null ? '' : ' · ${formatMoney(toMinor(_amount.text)!)}'}'),
              variant: ButtonVariant.primary,
              expand: true,
              loading: _busy,
              onPressed: _save,
            ),
          ),
        ],
      ),
    );
  }
}

IconData _accountIcon(String kind) => switch (kind) {
  'card' => LucideIcons.creditCard,
  'loan' => LucideIcons.landmark,
  'cash' => LucideIcons.banknote,
  'wallet' => LucideIcons.wallet,
  'upi' => LucideIcons.smartphone,
  _ => LucideIcons.building2,
};

IconData accountIcon(String kind) => _accountIcon(kind);
