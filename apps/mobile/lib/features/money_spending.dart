import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/capture.dart';
import '../money/money.dart';
import 'money_brain.dart' show J, moneyInsightsProvider;
import 'money_filters.dart' show BudgetSheet;
import 'money_hand.dart' show HandCard, PeopleCard;
import 'money_manage.dart' show LearnedRules, ManageSheet;
import 'sheets.dart';
import 'today_calendar.dart' show labelColour;
import 'today_kit.dart';

/// Spending and Accounts (spec 0034): budgets and how spending changed; accounts and balances, people, what ORVYN
/// learned, and how Money fills itself.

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

// ------------------------------------------------------------------ the Spending and Accounts views

/// The top of Spending (spec 0034 §9): budgets, then how spending changed over six months. The list follows it.
class SpendingTop extends ConsumerWidget {
  const SpendingTop({super.key, required this.month});
  final String month;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final change = ref.watch(moneyInsightsProvider(month)).value?['change'] as Map?;
    final sentences = [for (final x in (change?['sentences'] as List?) ?? const []) '$x'];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const GroupHeader(title: 'Budgets', icon: LucideIcons.target),
        _Budgets(month: month),
        if (sentences.isNotEmpty) ...[
          const SizedBox(height: 18),
          const GroupHeader(title: 'How it changed · six months', icon: LucideIcons.chartLine),
          Glass(
            key: const Key('spend-change'),
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (i, t) in sentences.indexed)
                  Padding(
                    padding: EdgeInsets.only(top: i == 0 ? 0 : 8),
                    child: Text(t, style: OrvText.body(l).copyWith(fontSize: 14.5)),
                  ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 18),
      ],
    );
  }
}

/// Accounts (spec 0034 §3): accounts and balances, people, what ORVYN learned, and how Money fills itself (SMS on this
/// phone, payments from mail).
class MoneyAccountsView extends ConsumerWidget {
  const MoneyAccountsView({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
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

// ------------------------------------------------------------------ capture

/// How Money fills itself (spec 0027 §A, §E): bank SMS and UPI apps read on this phone, and payment alerts from mail
/// read on the server, matched so each payment counts once. [compact] is the one-time card on Overview: it shows
/// until both are decided ("Not now" decides too), then lives on in Accounts.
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
    final body = Column(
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
      );
    // in Money settings it sits inside a panel; on Now it is its own, like the panels around it
    if (!widget.compact) return body;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(20, 12, 12, 10),
      decoration: BoxDecoration(
        color: l.c.surface,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: l.c.line),
      ),
      child: body,
    );
  }
}

/// A colour for a category id, for marks and bars.
Color categoryColour(OrvLook l, List<CategoryItem> cats, String? id) =>
    labelColour(l, cats.where((c) => c.id == id).firstOrNull?.colour);
