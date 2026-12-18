import 'dart:async';
import 'dart:math' as math;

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
import '../money/capture.dart';
import '../money/money.dart';
import 'money_activity.dart' show accountLabel;
import 'money_brain.dart' show J, moneyInsightsProvider, trackRecurring;
import 'money_filters.dart' show BudgetSheet;
import 'money_hand.dart' show HandCard, PeopleCard;
import 'money_manage.dart' show LearnedRules, ManageSheet, RepeatingList, toMinor;
import 'money_ui.dart';
import 'sheets.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';

/// Plans (spec 0027 §E): budgets, bills and repeating payments, subscriptions found, accounts and balances, people,
/// what ORVYN learned, and how Money fills itself (SMS on this phone, payments from mail).

String _ymd(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// "Today", "Tomorrow", "in 3 days", "2 days late".
String dueWords(String date, DateTime now) {
  final d = DateTime.parse(date);
  final n = DateTime(d.year, d.month, d.day).difference(DateTime(now.year, now.month, now.day)).inDays;
  if (n == 0) return 'due today';
  if (n == 1) return 'due tomorrow';
  if (n < 0) return '${-n} day${n == -1 ? '' : 's'} late';
  return 'in $n days';
}

/// `GET /money/settings` (spec 0027 §A): the mail switch, the mailboxes, how the last run went. Null when the server
/// doesn't have it yet or the phone is offline — the switch is then simply not shown.
final moneySettingsProvider = FutureProvider<J?>((ref) async {
  try {
    return await ref.read(apiProvider).get<J>('/money/settings');
  } catch (_) {
    return null;
  }
});

/// Whether this phone's notification access (bank SMS and UPI apps) is on; re-read when the app comes back.
final smsCaptureOnProvider = FutureProvider<bool>((ref) => ref.read(captureChannelProvider).enabled());

const captureDecidedKey = 'orvyn.money.capture.decided';

// ------------------------------------------------------------------ budget ring

/// How much of a budget is used, as a small ring (accent, warning past 80 %, danger past it).
class BudgetRing extends StatelessWidget {
  const BudgetRing({super.key, required this.used, required this.budget, this.size = 22});
  final int used;
  final int budget;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final share = budget <= 0 ? 0.0 : used / budget;
    final c = share > 1 ? l.c.danger : (share > 0.8 ? l.c.warning : l.accent);
    return Semantics(
      label: '${(share * 100).round()} percent of the budget',
      excludeSemantics: true,
      child: SizedBox.square(
        dimension: size,
        child: CustomPaint(painter: _Ring(share.clamp(0, 1).toDouble(), c, l.c.track)),
      ),
    );
  }
}

class _Ring extends CustomPainter {
  _Ring(this.share, this.colour, this.track);
  final double share;
  final Color colour;
  final Color track;
  @override
  void paint(Canvas canvas, Size size) {
    final stroke = size.width * 0.16;
    final rect = Offset(stroke / 2, stroke / 2) & Size(size.width - stroke, size.height - stroke);
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(rect, 0, math.pi * 2, false, p..color = track);
    if (share > 0) canvas.drawArc(rect, -math.pi / 2, math.pi * 2 * share, false, p..color = colour);
  }

  @override
  bool shouldRepaint(_Ring old) => old.share != share || old.colour != colour || old.track != track;
}

// ------------------------------------------------------------------ the Plans view

class MoneyPlans extends ConsumerWidget {
  const MoneyPlans({super.key, required this.month});
  final String month;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const GroupHeader(title: 'Budgets', icon: LucideIcons.target),
        _Budgets(month: month),
        const SizedBox(height: 18),
        const GroupHeader(title: 'Bills & repeating', icon: LucideIcons.calendarClock),
        const _Bills(),
        const _Subscriptions(),
        const SizedBox(height: 18),
        const GroupHeader(title: 'Accounts & balances', icon: LucideIcons.landmark),
        const HandCard(),
        const SizedBox(height: 18),
        const GroupHeader(title: 'People', icon: LucideIcons.handCoins),
        const PeopleCard(),
        const SizedBox(height: 18),
        GroupHeader(
          title: 'Learned',
          icon: LucideIcons.brain,
          trailing: TextButton(
            onPressed: () => showGlassSheet<void>(context, (_) => const ManageSheet()),
            child: const Text('Categories & accounts'),
          ),
        ),
        Glass(padding: const EdgeInsets.fromLTRB(14, 4, 6, 4), child: const LearnedRules()),
        const SizedBox(height: 18),
        const GroupHeader(title: 'Capture', icon: LucideIcons.radioTower),
        const CaptureCard(),
        const SizedBox(height: 8),
        Text(
          'SMS is read on this phone only. Mail is read on the server for bank senders only; nothing of the mail is kept.',
          style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
        ),
      ],
    );
  }
}

class _Budgets extends ConsumerWidget {
  const _Budgets({required this.month});
  final String month;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final budgets = ref.watch(budgetsProvider).value ?? const <BudgetItem>[];
    final progress = budgetProgress(budgets, txs, month);
    void open({String? categoryId, bool overall = false}) => showGlassSheet<void>(
      context,
      (_) => BudgetSheet(cats: cats, budgets: budgets, categoryId: categoryId, overall: overall),
    );
    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 6, 8, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (progress.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(0, 8, 6, 6),
              child: Text(
                'A budget for the month, or for one category, shows how fast it goes and what is safe a day.',
                style: OrvText.muted(l),
              ),
            ),
          for (final p in progress)
            InkWell(
              borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
              onTap: () => open(categoryId: p.budget.categoryId, overall: p.budget.categoryId == null),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                child: Row(
                  children: [
                    BudgetRing(used: p.used, budget: p.budget.amountMinor, size: 26),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        p.budget.categoryId == null
                            ? 'Everything'
                            : (cats.where((c) => c.id == p.budget.categoryId).firstOrNull?.name ?? '—'),
                        style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: formatMoney(p.used),
                            style: TextStyle(color: p.used > p.budget.amountMinor ? l.c.danger : l.c.text),
                          ),
                          TextSpan(text: ' of ${formatMoney(p.budget.amountMinor)}'),
                        ],
                      ),
                      style: OrvText.small(l),
                    ),
                    const SizedBox(width: 6),
                  ],
                ),
              ),
            ),
          Align(
            alignment: Alignment.centerLeft,
            child: OrvButton(
              key: const Key('budget-add'),
              label: progress.any((p) => p.budget.categoryId == null) ? 'Budget a category' : 'Set a monthly budget',
              icon: LucideIcons.plus,
              small: true,
              variant: ButtonVariant.ghost,
              onPressed: () => open(overall: !progress.any((p) => p.budget.categoryId == null)),
            ),
          ),
        ],
      ),
    );
  }
}

class _Bills extends ConsumerWidget {
  const _Bills();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final bills = (ref.watch(billsProvider).value ?? const <BillItem>[]).where((b) => b.due).toList();
    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 8, 8, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final b in bills)
            InkWell(
              borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
              onTap: () => openBill(context, bill: b),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                child: Row(
                  children: [
                    IconTile(
                      icon: LucideIcons.receipt,
                      colour: b.dueDate.compareTo(_ymd(now)) < 0 ? l.c.warning : l.accent,
                      size: OrvTokens.sizeSm,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(b.title, style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                          Text(
                            [
                              dueWords(b.dueDate, now),
                              if (b.minDueMinor != null) 'min ${formatMoney(b.minDueMinor!)}',
                              if (b.source == 'email') 'from mail',
                            ].join(' · '),
                            style: OrvText.caption(l).copyWith(
                              fontWeight: FontWeight.w400,
                              color: b.dueDate.compareTo(_ymd(now)) < 0 ? l.c.warning : null,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Text(formatMoney(b.amountMinor), style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                    const SizedBox(width: 6),
                  ],
                ),
              ),
            ),
          if (bills.isNotEmpty) Divider(height: 16, color: l.c.line),
          const RepeatingList(),
          const SizedBox(height: 6),
          OrvButton(
            key: const Key('bill-add'),
            label: 'Add a bill',
            icon: LucideIcons.receipt,
            variant: ButtonVariant.secondary,
            onPressed: () => openBill(context),
          ),
        ],
      ),
    );
  }
}

/// Charges that keep coming back and aren't tracked yet: track one as repeating, or ignore it.
class _Subscriptions extends ConsumerStatefulWidget {
  const _Subscriptions();
  @override
  ConsumerState<_Subscriptions> createState() => _SubscriptionsState();
}

class _SubscriptionsState extends ConsumerState<_Subscriptions> {
  static const _key = 'orvyn.money.subscriptions.ignored';
  Set<String> _ignored = {};

  @override
  void initState() {
    super.initState();
    ref.read(storeProvider).read(_key).then((v) {
      if (mounted && v != null) setState(() => _ignored = v.split('\n').where((x) => x.isNotEmpty).toSet());
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final month = monthKey(ref.watch(clockProvider)());
    final data = ref.watch(moneyInsightsProvider(month)).value;
    final found = <String, int>{};
    for (final c in [for (final x in (data?['cards'] as List?) ?? const []) J.from(x as Map)]) {
      final a = c['action'] as Map?;
      if (c['kind'] == 'new-subscription' && a?['kind'] == 'track-recurring') {
        found[a!['merchant'] as String] = (a['amountMinor'] as num).toInt();
      }
    }
    for (final u in [for (final x in (data?['upcoming'] as List?) ?? const []) J.from(x as Map)]) {
      if (u['kind'] == 'subscription') found.putIfAbsent(u['title'] as String, () => (u['amountMinor'] as num).toInt());
    }
    found.removeWhere((k, _) => _ignored.contains(k.toLowerCase()));
    if (found.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Glass(
        padding: const EdgeInsets.fromLTRB(14, 10, 8, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Found, not tracked yet', style: OrvText.caption(l)),
            for (final e in found.entries)
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                child: Row(
                  children: [
                    IconTile(icon: LucideIcons.repeat, colour: l.accent, size: OrvTokens.sizeSm),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        '${e.key} · ${formatMoney(e.value)}',
                        style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    TextButton(
                      onPressed: () {
                        setState(() => _ignored.add(e.key.toLowerCase()));
                        ref.read(storeProvider).write(_key, _ignored.join('\n'));
                      },
                      child: Text('Ignore', style: TextStyle(color: l.c.text2)),
                    ),
                    TextButton(
                      onPressed: () => trackRecurring(context, ref, e.key, e.value),
                      child: const Text('Track'),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ capture

/// How Money fills itself (spec 0027 §A, §E): bank SMS and UPI apps read on this phone, and payment alerts from mail
/// read on the server, matched so each payment counts once. [compact] is the one-time card on Overview: it shows
/// until both are decided ("Not now" decides too), then lives on in Plans.
class CaptureCard extends ConsumerStatefulWidget {
  const CaptureCard({super.key, this.compact = false});
  final bool compact;
  @override
  ConsumerState<CaptureCard> createState() => _CaptureCardState();
}

class _CaptureCardState extends ConsumerState<CaptureCard> with WidgetsBindingObserver {
  bool? _decided;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (widget.compact) {
      ref.read(storeProvider).read(captureDecidedKey).then((v) {
        if (mounted) setState(() => _decided = v == '1');
      });
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) ref.invalidate(smsCaptureOnProvider); // back from Android settings
  }

  Future<void> _mail(bool on) async {
    final toaster = Toaster.of(context);
    setState(() => _saving = true);
    try {
      await ref.read(apiProvider).put<dynamic>('/money/settings', {'mailCapture': on});
      ref.invalidate(moneySettingsProvider);
      toaster.show(
        on ? 'Reading payments from mail' : 'Mail is no longer read for payments',
        body: on ? 'The last 3 days first, then every 10 minutes. Each payment counts once.' : null,
        tone: on ? ToastTone.success : ToastTone.neutral,
      );
    } catch (_) {
      toaster.show('Couldn’t change that just now', body: 'Try again when you’re online.', tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _notNow() {
    ref.read(storeProvider).write(captureDecidedKey, '1');
    setState(() => _decided = true);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final sms = ref.watch(smsCaptureOnProvider).value;
    final settingsAsync = ref.watch(moneySettingsProvider);
    final settings = settingsAsync.value;
    final mailOn = settings?['mailCapture'] == true;
    final mailboxes = [for (final m in (settings?['mailboxes'] as List?) ?? const []) J.from(m as Map)];
    if (widget.compact) {
      // on Overview only while something is undecided
      if (_decided != false || sms == null || settingsAsync.isLoading) return const SizedBox.shrink();
      if (sms && (settings == null || mailOn)) return const SizedBox.shrink();
    }
    final lastRun = settings?['mailLastRunAt'] == null
        ? null
        : DateTime.tryParse(settings!['mailLastRunAt'] as String)?.toLocal();
    final mailLine = settings == null
        ? null
        : (mailboxes.isEmpty
              ? 'Connect a mailbox in Settings first.'
              : mailOn
              ? [
                  mailboxes.map((m) => m['label']).join(', '),
                  if (lastRun != null) 'checked ${shortClock(context, lastRun)}',
                  if (settings['mailLastFound'] != null) '${settings['mailLastFound']} found',
                ].join(' · ')
              : 'Debit and credit alerts from your banks, matched with SMS so each counts once.');

    Widget row({
      required IconData icon,
      required String title,
      required String line,
      required bool on,
      required Widget action,
    }) => ConstrainedBox(
      constraints: const BoxConstraints(minHeight: OrvTokens.sizeRowTwoLine),
      child: Row(
        children: [
          IconTile(icon: icon, colour: on ? l.c.success : l.accent, size: OrvTokens.sizeSm),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                Text(line, style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400)),
              ],
            ),
          ),
          const SizedBox(width: 8),
          action,
        ],
      ),
    );

    Widget smsAction() => widget.compact
        ? OrvButton(
            label: 'Turn on',
            small: true,
            variant: ButtonVariant.secondary,
            onPressed: () => ref.read(captureChannelProvider).openSettings(),
          )
        : Switch(
            value: sms ?? false,
            onChanged: (_) => ref.read(captureChannelProvider).openSettings(),
            activeTrackColor: l.c.accentFill,
            inactiveTrackColor: l.c.track,
          );
    Widget mailAction() => widget.compact
        ? OrvButton(
            label: 'Turn on',
            small: true,
            variant: ButtonVariant.secondary,
            loading: _saving,
            onPressed: mailboxes.isEmpty ? null : () => _mail(true),
          )
        : Semantics(
            label: 'Payments from mail',
            child: Switch(
              key: const Key('mail-capture'),
              value: mailOn,
              onChanged: _saving || (mailboxes.isEmpty && !mailOn) ? null : _mail,
              activeTrackColor: l.c.accentFill,
              inactiveTrackColor: l.c.track,
            ),
          );

    final rows = <Widget>[
      if (!widget.compact || sms != true)
        row(
          icon: LucideIcons.messageSquareText,
          title: 'Read payments from SMS',
          line: sms == true
              ? 'On · bank and UPI alerts, read on this phone'
              : 'Bank and UPI alerts, read on this phone only.',
          on: sms == true,
          action: smsAction(),
        ),
      if (mailLine != null && (!widget.compact || !mailOn))
        row(icon: LucideIcons.mail, title: 'Payments from mail', line: mailLine, on: mailOn, action: mailAction()),
    ];
    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 10, 10, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.compact)
            Row(
              children: [
                Expanded(
                  child: Text('Let Money fill itself', style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                ),
                TextButton(
                  onPressed: _notNow,
                  child: Text('Not now', style: TextStyle(color: l.c.text2)),
                ),
              ],
            ),
          for (final (i, r) in rows.indexed) ...[if (i > 0) Divider(height: 1, color: l.c.line), r],
          if (!widget.compact && lastRun == null && mailOn)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                'The first check runs in a minute: the last 3 days of mail.',
                style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w400),
              ),
            ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ bills

Future<void> openBill(BuildContext context, {BillItem? bill}) =>
    showGlassSheet<void>(context, (_) => BillSheet(bill: bill));

/// A bill (spec 0027 §C): what is due and by when; Mark paid (linked to the payment when there is one), Remind
/// (a task in Today the day before), Edit, Dismiss.
class BillSheet extends ConsumerStatefulWidget {
  const BillSheet({super.key, this.bill});
  final BillItem? bill;
  @override
  ConsumerState<BillSheet> createState() => _BillSheetState();
}

class _BillSheetState extends ConsumerState<BillSheet> {
  late final _title = TextEditingController(text: widget.bill?.title ?? '');
  late final _amount = TextEditingController(
    text: widget.bill == null
        ? ''
        : (widget.bill!.amountMinor % 100 == 0
              ? '${widget.bill!.amountMinor ~/ 100}'
              : (widget.bill!.amountMinor / 100).toStringAsFixed(2)),
  );
  late String _due = widget.bill?.dueDate ?? _ymd(ref.read(clockProvider)().add(const Duration(days: 7)));
  late String? _accountId = widget.bill?.accountId;
  String? _problem;

  @override
  void initState() {
    super.initState();
    _title.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _title.dispose();
    _amount.dispose();
    super.dispose();
  }

  BillItem? get _bill => widget.bill;

  Future<void> _save() async {
    final minor = toMinor(_amount.text);
    if (_title.text.trim().isEmpty || minor == null) {
      return setState(() => _problem = 'A name and the amount due, please.');
    }
    final nav = Navigator.of(context);
    await ref.read(moneyActionsProvider).saveBill(_bill?.id, {
      'title': _title.text.trim(),
      'amountMinor': minor,
      'dueDate': _due,
      'accountId': _accountId,
      if (_bill == null) ...{'source': 'manual', 'status': 'due'},
    });
    if (nav.mounted) nav.pop();
  }

  /// The payment that paid it: money out (or onto the card) of at least the minimum due, since 20 days before.
  TxItem? _payment() {
    final b = _bill!;
    final txs = ref.read(transactionsProvider).value ?? const <TxItem>[];
    final from = DateTime.parse(b.dueDate).subtract(const Duration(days: 20));
    final least = b.minDueMinor ?? b.amountMinor;
    final options = txs.where(
      (t) =>
          t.occurredAt.isAfter(from) &&
          t.amountMinor >= least &&
          (b.accountId == null || t.accountId == b.accountId || t.toAccountId == b.accountId) &&
          (!t.credit || t.accountId == b.accountId),
    );
    TxItem? best;
    for (final t in options) {
      if (best == null || (t.amountMinor - b.amountMinor).abs() < (best.amountMinor - b.amountMinor).abs()) best = t;
    }
    return best;
  }

  Future<void> _paid() async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final b = _bill!;
    final tx = _payment();
    await ref.read(moneyActionsProvider).saveBill(b.id, {'status': 'paid', 'paidTxId': tx?.id});
    unawaited(HapticFeedback.mediumImpact());
    toaster.show(
      '${b.title} paid',
      body: tx == null
          ? null
          : 'Linked to ${formatMoney(tx.amountMinor)} on ${tx.occurredAt.day}/${tx.occurredAt.month}',
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => ref.read(moneyActionsProvider).saveBill(b.id, {'status': 'due', 'paidTxId': null}),
    );
    if (nav.mounted) nav.pop();
  }

  Future<void> _remind() async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final b = _bill!;
    final today = _ymd(ref.read(clockProvider)());
    final before = _ymd(DateTime.parse(b.dueDate).subtract(const Duration(days: 1)));
    final day = before.compareTo(today) < 0 ? today : before;
    await ref.read(todayActionsProvider).addParsed({
      'title': 'Pay ${b.title} · ${formatMoney(b.amountMinor)}',
      'dueDate': day,
      'tags': ['money'],
      'priority': 2,
    }, source: 'money');
    toaster.show('In Today on ${day == today ? 'today' : day}', tone: ToastTone.success);
    if (nav.mounted) nav.pop();
  }

  Future<void> _dismiss() async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final b = _bill!;
    await ref.read(moneyActionsProvider).saveBill(b.id, {'status': 'dismissed'});
    toaster.show(
      'Dismissed',
      body: b.title,
      action: 'Undo',
      onAction: () => ref.read(moneyActionsProvider).saveBill(b.id, {'status': 'due'}),
    );
    if (nav.mounted) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final session = ref.watch(sessionProvider);
    final canRemind = session is SignedIn && session.me.can('today');
    final accounts = (ref.watch(accountsProvider).value ?? const <AccountItem>[]).where((a) => !a.archived).toList();
    final acct = accounts.where((a) => a.id == _accountId).firstOrNull;
    final b = _bill;
    final overdue = b != null && b.due && b.dueDate.compareTo(_ymd(now)) < 0;
    return SingleChildScrollView(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SheetHead(
            title: b == null ? 'New bill' : 'Bill',
            subtitle: b == null
                ? null
                : [
                    if (b.due) dueWords(b.dueDate, now) else (b.status == 'paid' ? 'Paid' : 'Dismissed'),
                    if (b.source == 'email') 'read from mail',
                    if (b.minDueMinor != null) 'minimum ${formatMoney(b.minDueMinor!)}',
                  ].join(' · '),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AmountHero(controller: _amount, tone: overdue ? l.c.warning : l.c.text, autofocus: b == null),
                const SizedBox(height: 10),
                SheetCard(
                  children: [
                    InlineField(
                      controller: _title,
                      fieldKey: const Key('bill-title'),
                      hint: 'What — “HDFC card bill”, “Electricity”',
                      icon: LucideIcons.receipt,
                      bold: true,
                    ),
                    const SheetRule(),
                    SheetRow(
                      icon: LucideIcons.calendar,
                      label: 'Due',
                      value: loc.formatMediumDate(DateTime.parse(_due)),
                      tone: overdue ? l.c.warning : null,
                      onTap: () async {
                        final d = await showDatePicker(
                          context: context,
                          initialDate: DateTime.parse(_due),
                          firstDate: DateTime(now.year - 1),
                          lastDate: DateTime(now.year + 2),
                        );
                        if (d != null) setState(() => _due = _ymd(d));
                      },
                    ),
                    if (accounts.isNotEmpty) ...[
                      const SheetRule(),
                      SheetRow(
                        icon: LucideIcons.creditCard,
                        label: 'For',
                        value: acct == null ? 'Not set' : accountLabel(acct),
                        onTap: () async {
                          final v = await pickOne<String>(context, 'Which card or account?', [
                            const PickOption('', 'None', icon: LucideIcons.circleSlash),
                            for (final a in accounts)
                              PickOption(
                                a.id,
                                accountLabel(a),
                                icon: LucideIcons.landmark,
                                selected: a.id == _accountId,
                              ),
                          ]);
                          if (v != null) setState(() => _accountId = v.isEmpty ? null : v);
                        },
                      ),
                    ],
                  ],
                ),
                if (_problem != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(_problem!, style: OrvText.small(l).copyWith(color: l.c.danger)),
                  ),
                const SizedBox(height: 14),
                if (b != null && b.due) ...[
                  OrvButton(
                    key: const Key('bill-paid'),
                    label: 'Mark paid',
                    icon: LucideIcons.check,
                    variant: ButtonVariant.primary,
                    expand: true,
                    onPressed: _paid,
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      if (canRemind) ...[
                        Expanded(
                          child: OrvButton(
                            label: 'Remind',
                            icon: LucideIcons.bellPlus,
                            variant: ButtonVariant.secondary,
                            expand: true,
                            onPressed: _remind,
                          ),
                        ),
                        const SizedBox(width: 8),
                      ],
                      Expanded(
                        child: OrvButton(
                          label: 'Save',
                          variant: ButtonVariant.secondary,
                          expand: true,
                          onPressed: _save,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: OrvButton(
                          label: 'Dismiss',
                          variant: ButtonVariant.ghost,
                          expand: true,
                          onPressed: _dismiss,
                        ),
                      ),
                    ],
                  ),
                ] else
                  OrvButton(
                    key: const Key('bill-save'),
                    label: b == null ? 'Add bill' : 'Save',
                    variant: ButtonVariant.primary,
                    expand: true,
                    onPressed: _save,
                  ),
                if (b != null && !b.due)
                  TextButton(
                    onPressed: () => ref.read(moneyActionsProvider).saveBill(b.id, {'status': 'due', 'paidTxId': null}),
                    child: const Text('Mark as still due'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// A colour for a category id, for marks and bars.
Color categoryColour(OrvLook l, List<CategoryItem> cats, String? id) =>
    labelColour(l, cats.where((c) => c.id == id).firstOrNull?.colour);
