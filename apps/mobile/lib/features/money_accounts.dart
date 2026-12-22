import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/accounts.dart';
import '../money/money.dart';
import 'sheets.dart';

/// Money v3 step 1 on the phone (spec 0034 §2, ADR-0023): payments ORVYN couldn't place wait as "Which account is
/// Kotak ··7734?", answered once for all of them; accounts capture split before are offered as one, with Undo.

String accountName(AccountItem a) => a.last4 != null && !a.name.contains(a.last4!) ? '${a.name} ··${a.last4}' : a.name;

class WaitingGroup {
  WaitingGroup(this.key, this.hint);
  final String key;
  final AccountHint hint;
  final ids = <String>[];
  var minor = 0;
  DateTime? latest;
  var payee = '';
}

/// Payments waiting for an account, one group per bank and digits, most first.
final waitingProvider = Provider<List<WaitingGroup>>((ref) {
  final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
  final groups = <String, WaitingGroup>{};
  for (final t in txs) {
    if (t.accountId != null) continue;
    final hint = AccountHint.fromJson(t.data['accountHint']);
    final key = hintKey(hint);
    if (key == null) continue;
    final g = groups[key] ??= WaitingGroup(key, hint!);
    g.ids.add(t.id);
    g.minor += t.amountMinor;
    if (g.latest == null || t.occurredAt.isAfter(g.latest!)) {
      g.latest = t.occurredAt;
      g.payee = '${formatMoney(t.amountMinor)}${t.merchant.isEmpty ? '' : ' at ${t.merchant}'}';
    }
  }
  return groups.values.toList()..sort((a, b) => b.ids.length.compareTo(a.ids.length));
});

String _question(AccountHint h) {
  final n = hintOf(h);
  if (n.app != null) return 'Which account do you use ${n.app} with?';
  return 'Which account is ${[n.bank, if (n.kind == 'card') 'card', if (n.last4 != null) '··${n.last4}'].whereType<String>().join(' ')}?';
}

/// "Which account?": one question per bank and digits; the answer places every payment waiting on it.
class WhichAccountCard extends ConsumerStatefulWidget {
  const WhichAccountCard({super.key});
  @override
  ConsumerState<WhichAccountCard> createState() => _WhichAccountCardState();
}

class _WhichAccountCardState extends ConsumerState<WhichAccountCard> {
  String? _busy;

  Future<void> _answer(WaitingGroup g, String? accountId, String name) async {
    setState(() => _busy = g.key);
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
      final moved = (r['moved'] as num?)?.toInt() ?? 0;
      toaster.show(
        '${moved == 1 ? '1 payment' : '$moved payments'} moved to $name',
        body: 'ORVYN won’t ask about these digits again.',
        tone: ToastTone.success,
      );
    } on Exception catch (_) {
      toaster.show('Couldn’t save that. Try again in a moment.', tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final waiting = ref.watch(waitingProvider);
    if (waiting.isEmpty) return const SizedBox.shrink();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final refs = [for (final a in accounts) a.ref];
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Glass(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, g) in waiting.take(3).indexed) ...[
              if (i > 0) Divider(height: 24, thickness: 1, color: l.c.line),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 2, right: 10),
                    child: Icon(LucideIcons.circleQuestionMark, size: 18, color: l.accent),
                  ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_question(g.hint), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                        const SizedBox(height: 2),
                        Text(
                          g.ids.length == 1
                              ? '${g.payee}. Counted as spent; no balance moves until you say.'
                              : '${g.ids.length} payments, ${formatMoney(g.minor)}. Latest ${g.payee}.',
                          style: OrvText.muted(l),
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            for (final (j, id) in choicesFor(g.hint, refs).take(3).indexed)
                              if (accounts.where((a) => a.id == id).firstOrNull case final a?)
                                OrvButton(
                                  label: accountName(a),
                                  small: true,
                                  variant: j == 0 ? ButtonVariant.primary : ButtonVariant.secondary,
                                  loading: _busy == g.key && j == 0,
                                  onPressed: _busy != null ? null : () => _answer(g, a.id, a.name),
                                ),
                            OrvButton(
                              label: 'Add ${nameFromHint(g.hint)}',
                              icon: LucideIcons.plus,
                              small: true,
                              variant: ButtonVariant.ghost,
                              onPressed: _busy != null ? null : () => _answer(g, null, nameFromHint(g.hint)),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
            if (waiting.length > 3) ...[
              const SizedBox(height: 10),
              Text('${waiting.length - 3} more after these.', style: OrvText.muted(l)),
            ],
          ],
        ),
      ),
    );
  }
}

/// "HDFC is here 4 times": accounts capture split, offered as one.
class JoinAccountsCard extends ConsumerWidget {
  const JoinAccountsCard({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final count = <String, int>{};
    for (final t in txs) {
      if (t.accountId != null) count[t.accountId!] = (count[t.accountId!] ?? 0) + 1;
    }
    final list = suggestJoins([for (final a in accounts) a.ref], (id) => count[id] ?? 0);
    if (list.isEmpty) return const SizedBox.shrink();
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Glass(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            for (final s in list)
              Row(
                children: [
                  Icon(LucideIcons.combine, size: 18, color: l.accent),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${s.bank} is here ${1 + s.others.length + s.maybe.length} times',
                          style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                        ),
                        Text('Messages made some of them.', style: OrvText.muted(l)),
                      ],
                    ),
                  ),
                  OrvButton(
                    label: 'Join them',
                    small: true,
                    variant: ButtonVariant.primary,
                    onPressed: () => showGlassSheet<void>(context, (_) => JoinSheet(suggestion: s, counts: count)),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Choose the one to keep and the ones that are the same; see what happens; join; Undo for 30 days.
class JoinSheet extends ConsumerStatefulWidget {
  const JoinSheet({super.key, required this.suggestion, required this.counts});
  final JoinSuggestion suggestion;
  final Map<String, int> counts;
  @override
  ConsumerState<JoinSheet> createState() => _JoinSheetState();
}

class _JoinSheetState extends ConsumerState<JoinSheet> {
  late String _keep = widget.suggestion.keep;
  late final Set<String> _picked = {...widget.suggestion.others};
  Map<String, dynamic>? _preview;
  bool _busy = false;
  Timer? _debounce;

  List<String> get _others => [
    for (final id in _picked)
      if (id != _keep) id,
  ];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  void _load() {
    _debounce?.cancel();
    setState(() => _preview = null);
    if (_others.isEmpty) return;
    final body = {'keep': _keep, 'others': _others};
    _debounce = Timer(const Duration(milliseconds: 150), () async {
      try {
        final p = await ref.read(apiProvider).post<Map<String, dynamic>>('/money/accounts/join/preview', body);
        if (mounted) setState(() => _preview = p);
      } on Exception catch (_) {}
    });
  }

  Future<void> _join() async {
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final api = ref.read(apiProvider);
    final sync = ref.read(syncProvider);
    final keepName = (ref.read(accountsProvider).value ?? const <AccountItem>[])
        .where((a) => a.id == _keep)
        .firstOrNull
        ?.name;
    try {
      final r = await api.post<Map<String, dynamic>>('/money/accounts/join', {'keep': _keep, 'others': _others});
      await sync.sync().catchError((Object _) {});
      nav.pop();
      final doubles = (r['doubles'] as num?)?.toInt() ?? 0;
      toaster.show(
        'Joined into ${keepName ?? 'one account'}',
        body: '${r['moving']} payments moved${doubles > 0 ? ', $doubles counted twice now once' : ''}.',
        tone: ToastTone.success,
        action: 'Undo',
        onAction: () => unawaited(
          api.post<dynamic>('/money/accounts/joins/${r['id']}/undo').then((_) => sync.sync()).catchError((Object _) {}),
        ),
      );
    } on Exception catch (_) {
      toaster.show('Couldn’t join them. Nothing changed.', tone: ToastTone.danger);
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final s = widget.suggestion;
    final group = [s.keep, ...s.others, ...s.maybe];
    final p = _preview;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Is this the same ${s.bank}?', style: OrvText.title(l)),
          const SizedBox(height: 4),
          Text('Tick the ones that are one account. The one you keep takes their payments.', style: OrvText.muted(l)),
          const SizedBox(height: 14),
          for (final id in group)
            if (accounts.where((a) => a.id == id).firstOrNull case final a?)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Semantics(
                  checked: id == _keep || _picked.contains(id),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(14),
                    onTap: id == _keep
                        ? null
                        : () {
                            setState(() => _picked.contains(id) ? _picked.remove(id) : _picked.add(id));
                            _load();
                          },
                    onLongPress: a.kind == 'upi'
                        ? null
                        : () {
                            setState(() {
                              _picked.add(_keep);
                              _keep = id;
                            });
                            _load();
                          },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: id == _keep ? l.accent : l.c.line, width: 1.5),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            id == _keep || _picked.contains(id) ? LucideIcons.squareCheck : LucideIcons.square,
                            size: 22,
                            color: id == _keep || _picked.contains(id) ? l.accent : l.c.text3,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(accountName(a), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                                Text(
                                  '${widget.counts[id] ?? 0} payments'
                                  '${a.kind == 'upi' ? ' · an app, not an account' : ''}'
                                  '${s.maybe.contains(id) ? ' · tick only if it was your debit card' : ''}',
                                  style: OrvText.muted(l),
                                ),
                              ],
                            ),
                          ),
                          if (id == _keep)
                            Text(
                              'Keep',
                              style: OrvText.muted(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          Text('Hold an account to keep it instead.', style: OrvText.muted(l)),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: l.c.raised, borderRadius: BorderRadius.circular(14)),
            child: Text(
              _others.isEmpty
                  ? 'Tick at least one to join.'
                  : p == null
                  ? 'Working out what moves…'
                  : '${p['moving']} payments move to the one you keep. '
                        '${(p['doubles'] as num? ?? 0) > 0 ? '${p['doubles']} were counted twice (${formatMoney((p['doublesMinor'] as num).toInt())}); they become one each. ' : 'Nothing was counted twice. '}'
                        'You can undo this for 30 days.',
              style: OrvText.body(l),
            ),
          ),
          const SizedBox(height: 16),
          OrvButton(
            label: 'Join into one account',
            variant: ButtonVariant.primary,
            expand: true,
            loading: _busy,
            onPressed: _others.isEmpty || _busy ? null : _join,
          ),
        ],
      ),
    );
  }
}
