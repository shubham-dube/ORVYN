import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart';
import 'money_manage.dart' show toMinor;
import 'money_ui.dart';
import 'today_kit.dart';

/// A monthly budget for everything or one category: pick it, see what it is now, set the amount, or remove it.
class BudgetSheet extends ConsumerStatefulWidget {
  const BudgetSheet({super.key, required this.cats, required this.budgets, this.categoryId, this.overall = false});
  final List<CategoryItem> cats;
  final List<BudgetItem> budgets;
  final String? categoryId;

  /// open on "Everything"
  final bool overall;
  @override
  ConsumerState<BudgetSheet> createState() => _BudgetSheetState();
}

class _BudgetSheetState extends ConsumerState<BudgetSheet> {
  late String? _categoryId = widget.categoryId;
  final _amount = TextEditingController();

  BudgetItem? get _existing => widget.budgets
      .where((b) => !b.archived && b.categoryId == _categoryId)
      .fold<BudgetItem?>(null, (a, b) => a == null || b.from.compareTo(a.from) > 0 ? b : a);

  @override
  void initState() {
    super.initState();
    _fill();
  }

  void _fill() {
    final e = _existing;
    _amount.text = e == null ? '' : '${e.amountMinor ~/ 100}';
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cats = widget.cats.where((c) => c.kind == 'expense' && !c.archived).toList();
    final name = _categoryId == null ? 'Everything' : cats.where((c) => c.id == _categoryId).firstOrNull?.name ?? '';
    final existing = _existing;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: 'Monthly budget',
          subtitle: existing == null ? 'For $name' : 'For $name · now ${formatMoney(existing.amountMinor)}',
          trailing: existing == null
              ? null
              : IconButton(
                  tooltip: 'Remove this budget',
                  icon: Icon(LucideIcons.trash2, size: 18, color: l.c.danger),
                  onPressed: () async {
                    await ref.read(moneyActionsProvider).removeBudget(existing.id);
                    if (context.mounted) Navigator.of(context).pop();
                  },
                ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: FactPill(
                  icon: LucideIcons.layers,
                  label: 'Everything',
                  set: _categoryId == null,
                  onTap: () => setState(() {
                    _categoryId = null;
                    _fill();
                  }),
                ),
              ),
              const SizedBox(height: 8),
              CategoryPicker(
                cats: cats,
                value: _categoryId,
                onChanged: (v) => setState(() {
                  _categoryId = v;
                  _fill();
                }),
              ),
              const SizedBox(height: 4),
              AmountHero(controller: _amount, tone: l.c.text, autofocus: true),
              Text('a month', textAlign: TextAlign.center, style: OrvText.muted(l)),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 12),
          child: OrvButton(
            label: 'Save',
            variant: ButtonVariant.primary,
            expand: true,
            onPressed: () async {
              final v = toMinor(_amount.text);
              if (v == null) return;
              await ref.read(moneyActionsProvider).saveBudget(existing?.id, {
                'categoryId': _categoryId,
                'amountMinor': v,
                'from': existing?.from ?? monthKey(ref.read(clockProvider)()),
              });
              if (context.mounted) {
                Toaster.of(context).show('$name: ${formatMoney(v)} a month', tone: ToastTone.success);
                Navigator.of(context).pop();
              }
            },
          ),
        ),
      ],
    );
  }
}
