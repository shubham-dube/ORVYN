import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/brain.dart';
import '../money/money.dart';
import 'money_activity.dart' show accountShort, sourceName;
import 'money_kit.dart';
import 'money_ui.dart' show CategoryLook;
import 'payment_sheet.dart' show openPayment;
import 'sheets.dart' show showGlassSheet;

/// Money out that still needs a category: not a transfer, not left out, not a refund. Newest first.
List<TxItem> unfiledPayments(List<TxItem> txs) =>
    txs.where((t) => !t.credit && t.categoryId == null && !t.ignored && t.refundOf == null).toList()
      ..sort((a, b) => b.occurredAt.compareTo(a.occurredAt));

/// Payments "later" was pressed on, for this run of the app. They come back next time.
final _laterProvider = NotifierProvider<_Later, Set<String>>(_Later.new);

class _Later extends Notifier<Set<String>> {
  @override
  Set<String> build() => {};
  void add(String id) => state = {...state, id};
}

/// The payments filed together with [t]: it, and every unfiled one from the same shop.
List<TxItem> _sameShop(TxItem t, List<TxItem> unfiled) {
  final k = merchantKey(t.merchant);
  return unfiled.where((x) => x.id == t.id || (k.isNotEmpty && merchantKey(x.merchant) == k)).toList();
}

/// Files [t] (and the same shop's other unfiled payments) as [categoryId], or as not spending when it is null.
/// Saves on the phone first, shows an undo, then tells the server so it learns the shop (best effort).
Future<void> fileFromAsk(
  BuildContext context,
  WidgetRef ref,
  TxItem t, {
  String? categoryId,
  String? categoryName,
  bool always = false,
}) async {
  unawaited(HapticFeedback.selectionClick());
  final all = ref.read(transactionsProvider).value ?? const <TxItem>[];
  final batch = always ? _sameShop(t, unfiledPayments(all)) : [t];
  final before = {for (final x in batch) x.id: (x.categoryId, x.transfer, x.reviewed)};
  final actions = ref.read(moneyActionsProvider);
  for (final x in batch) {
    await actions.update(
      x.id,
      categoryId == null ? {'transfer': true, 'reviewed': true} : {'categoryId': categoryId, 'reviewed': true},
    );
  }
  final shop = t.merchant.isEmpty ? 'it' : t.merchant;
  if (context.mounted) {
    Toaster.of(context).show(
      categoryId == null ? 'Left out of spending' : 'Filed as ${categoryName ?? 'that'}',
      body: always
          ? 'From now on $shop is filed this way.${batch.length > 1 ? ' ${batch.length - 1} earlier too.' : ''}'
          : null,
      low: true,
      action: 'Undo',
      onAction: () async {
        for (final MapEntry(key: id, value: (cat, transfer, reviewed)) in before.entries) {
          await actions.update(id, {'categoryId': cat, 'transfer': transfer, 'reviewed': reviewed});
        }
      },
    );
  }
  if (t.merchant.isEmpty) return;
  try {
    await ref.read(apiProvider).post<dynamic>('/money/rules', {
      'merchant': t.merchant,
      'action': categoryId == null ? 'transfer' : 'category',
      'categoryId': categoryId,
      'always': always,
    });
  } catch (_) {
    // offline or the server said no: the payment is filed on the phone all the same
  }
}

/// "What was it?" (spec 0034 §9): the newest payment without a category, its likely categories as one tap each,
/// and a way to make the answer stick for that shop. Nothing when every payment is filed.
class FileAsk extends ConsumerStatefulWidget {
  const FileAsk({super.key});
  @override
  ConsumerState<FileAsk> createState() => _FileAskState();
}

class _FileAskState extends ConsumerState<FileAsk> {
  bool _always = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final all = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final later = ref.watch(_laterProvider);
    final unfiled = unfiledPayments(all);
    final waiting = unfiled.where((t) => !later.contains(t.id)).toList();
    if (waiting.isEmpty) return const SizedBox.shrink();
    final t = waiting.first;
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final sugg = suggestCategories(t, cats, ref.watch(merchantProfilesProvider), all);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final acct = accounts.where((a) => a.id == t.accountId).firstOrNull;
    final loc = MaterialLocalizations.of(context);
    final when = TimeOfDay.fromDateTime(t.occurredAt);
    final meta = [
      if (acct != null) accountShort(acct),
      _sameDay(t.occurredAt) ? loc.formatTimeOfDay(when) : loc.formatShortMonthDay(t.occurredAt),
      if (t.source != 'manual') sourceName(t.source),
    ].join(' · ');
    final shop = t.merchant.isEmpty ? 'this shop' : t.merchant;
    final others = _sameShop(t, unfiled).length - 1;

    Future<void> file(CategoryItem? c) async {
      await fileFromAsk(context, ref, t, categoryId: c?.id, categoryName: c?.name, always: _always);
      if (mounted) setState(() => _always = false);
    }

    return AnimatedSwitcher(
      duration: OrvTokens.durationBase,
      child: Panel(
        key: ValueKey(t.id),
        border: l.c.accentSoft,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const MPill('What was it?', tone: 'accent', icon: LucideIcons.sparkles),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    waiting.length == 1 ? '1 new' : '1 of ${waiting.length} new',
                    style: OrvText.muted(l).copyWith(fontSize: 12.5),
                  ),
                ),
                TextButton(
                  onPressed: () => ref.read(_laterProvider.notifier).add(t.id),
                  style: TextButton.styleFrom(minimumSize: const Size(44, 32), visualDensity: VisualDensity.compact),
                  child: const Text('Later'),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Tile(letter: shop.isEmpty ? '?' : shop.characters.first.toUpperCase(), soft: 'neutral'),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${formatMoney(t.amountMinor)} at ${t.merchant.isEmpty ? 'a shop' : t.merchant}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.body(l).copyWith(fontSize: 14.5, fontWeight: FontWeight.w600),
                      ),
                      if (meta.isNotEmpty) Text(meta, maxLines: 1, style: OrvText.muted(l).copyWith(fontSize: 12.5)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        for (final (i, c) in sugg.indexed)
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: _Chip(label: c.name, icon: c.iconData, first: i == 0, onTap: () => file(c)),
                          ),
                      ],
                    ),
                  ),
                ),
                _Chip(
                  label: '',
                  icon: LucideIcons.ellipsis,
                  semantic: 'More categories',
                  onTap: () async {
                    await showGlassSheet<void>(context, (_) => FileSheet(tx: t, always: _always));
                    if (mounted) setState(() => _always = false);
                  },
                ),
              ],
            ),
            const SizedBox(height: 4),
            InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () => setState(() => _always = !_always),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    SizedBox(
                      width: 24,
                      height: 24,
                      child: Checkbox(value: _always, onChanged: (v) => setState(() => _always = v ?? false)),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        others > 0
                            ? 'Always file $shop this way, and the $others earlier'
                            : 'Always file $shop this way',
                        style: OrvText.muted(l).copyWith(fontSize: 13),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

bool _sameDay(DateTime d) {
  final n = DateTime.now();
  return d.year == n.year && d.month == n.month && d.day == n.day;
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label, required this.icon, required this.onTap, this.first = false, this.semantic});
  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool first;
  final String? semantic;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      button: true,
      label: semantic ?? label,
      child: Material(
        color: first ? l.c.accentSoft : l.c.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(10),
          side: BorderSide(color: first ? l.c.accentSoft : l.c.line),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          child: Container(
            height: 36,
            padding: EdgeInsets.symmetric(horizontal: label.isEmpty ? 9 : 11),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 16, color: first ? l.c.accentInk : l.c.text2),
                if (label.isNotEmpty) ...[
                  const SizedBox(width: 6),
                  Text(
                    label,
                    style: OrvText.body(l)
                        .copyWith(fontSize: 13.5, fontWeight: FontWeight.w500, color: first ? l.c.accentInk : l.c.text),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Every category to file a payment under: search, a grid, "not spending", "split it", and "always".
class FileSheet extends ConsumerStatefulWidget {
  const FileSheet({super.key, required this.tx, this.always = false});
  final TxItem tx;
  final bool always;
  @override
  ConsumerState<FileSheet> createState() => _FileSheetState();
}

class _FileSheetState extends ConsumerState<FileSheet> {
  String _q = '';
  String? _pick;
  late bool _always = widget.always;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final t = widget.tx;
    final all = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final cats = (ref.watch(categoriesProvider).value ?? const <CategoryItem>[])
        .where((c) => !c.archived && c.kind == (t.credit ? 'income' : 'expense'))
        .toList();
    final sugg = suggestCategories(t, cats, ref.watch(merchantProfilesProvider), all, n: 1);
    _pick ??= sugg.firstOrNull?.id;
    final q = _q.trim().toLowerCase();
    final shown = q.isEmpty ? cats : cats.where((c) => c.name.toLowerCase().contains(q)).toList();
    final picked = cats.where((c) => c.id == _pick).firstOrNull;
    final shop = t.merchant.isEmpty ? 'this shop' : t.merchant;
    final others = _sameShop(t, unfiledPayments(all)).length - 1;

    Future<void> done(CategoryItem? c) async {
      Navigator.of(context).pop();
      await fileFromAsk(context, ref, t, categoryId: c?.id, categoryName: c?.name, always: _always);
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(16, 8, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${formatMoney(t.amountMinor)} at ${t.merchant.isEmpty ? 'a shop' : t.merchant}',
            style: OrvText.heading(l).copyWith(fontSize: 16),
          ),
          const SizedBox(height: 10),
          TextField(
            onChanged: (v) => setState(() => _q = v),
            decoration: mField(
              l,
              hint: 'Find a category',
            ).copyWith(prefixIcon: const Icon(LucideIcons.search, size: 18)),
          ),
          const SizedBox(height: 10),
          ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.36),
            child: GridView.count(
              crossAxisCount: 4,
              shrinkWrap: true,
              mainAxisSpacing: 6,
              crossAxisSpacing: 6,
              childAspectRatio: 1.05,
              children: [
                for (final c in shown)
                  _Cell(
                    category: c,
                    on: c.id == _pick,
                    onTap: () {
                      HapticFeedback.selectionClick();
                      setState(() => _pick = c.id);
                    },
                  ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: MButton('Not spending', icon: LucideIcons.arrowLeftRight, height: 40, onTap: () => done(null)),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: MButton(
                  'Split it',
                  icon: LucideIcons.users,
                  height: 40,
                  onTap: () {
                    Navigator.of(context).pop();
                    openPayment(context, tx: t);
                  },
                ),
              ),
            ],
          ),
          CheckboxListTile(
            value: _always,
            onChanged: (v) => setState(() => _always = v ?? false),
            contentPadding: EdgeInsets.zero,
            dense: true,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(
              others > 0
                  ? 'Always file $shop here, and the $others earlier without a category'
                  : 'Always file $shop here',
              style: OrvText.muted(l).copyWith(fontSize: 13),
            ),
          ),
          SizedBox(
            width: double.infinity,
            child: MButton(
              picked == null ? 'Pick a category' : 'File as ${picked.name}',
              tone: 'primary',
              onTap: picked == null ? null : () => done(picked),
            ),
          ),
        ],
      ),
    );
  }
}

class _Cell extends StatelessWidget {
  const _Cell({required this.category, required this.on, required this.onTap});
  final CategoryItem category;
  final bool on;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Material(
      color: on ? l.c.accentSoft : l.c.sunken,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(6),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(category.iconData, size: 20, color: on ? l.c.accentInk : l.c.text2),
              const SizedBox(height: 4),
              Text(
                category.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: OrvText.body(l).copyWith(fontSize: 12, color: on ? l.c.accentInk : l.c.text),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
