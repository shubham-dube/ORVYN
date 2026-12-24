import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart';
import 'money_kit.dart';
import 'sheets.dart' show showGlassSheet;

String _said(int b) => b > 0 ? 'holds mine' : (b < 0 ? 'I hold theirs' : 'square');

/// With people (spec 0035 §3), as on the web: what each person holds of mine, or I hold of theirs.
class WithPeople extends ConsumerWidget {
  const WithPeople({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final all = ref.watch(peopleBalancesProvider);
    final live = all.where((b) => b.person.data['archived'] != true || b.balanceMinor != 0).toList();
    final holds = live.fold<int>(0, (s, b) => s + (b.balanceMinor > 0 ? b.balanceMinor : 0));
    return Panel(
      title: 'With people',
      total: holds > 0 ? money(holds) : null,
      aside: GestureDetector(
        key: const Key('people-add'),
        onTap: () => showGlassSheet<void>(context, (_) => const _AddPerson()),
        child: Icon(LucideIcons.plus, size: 18, color: l.c.text2, semanticLabel: 'Add a person'),
      ),
      child: live.isEmpty
          ? Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                'Money you give friends or family and get back: add them, and payments to or from them are asked about.',
                style: OrvText.small(l),
              ),
            )
          : Column(
              children: [
                for (final (i, b) in live.take(8).indexed)
                  MRow(
                    first: i == 0,
                    tile: Tile(
                      soft: b.balanceMinor < 0 ? 'warning' : (b.balanceMinor > 0 ? 'accent' : 'neutral'),
                      letter: '${b.person.data['name'] ?? '?'}'.characters.first.toUpperCase(),
                    ),
                    title: '${b.person.data['name'] ?? ''}',
                    sub: '${_said(b.balanceMinor)}${b.person.data['sure'] == false ? ' · not sure' : ''}',
                    value: b.balanceMinor == 0 ? '—' : money(b.balanceMinor.abs()),
                    onTap: () => showGlassSheet<void>(context, (_) => PersonSheet(id: b.person.id)),
                  ),
              ],
            ),
    );
  }
}

class _AddPerson extends ConsumerStatefulWidget {
  const _AddPerson();
  @override
  ConsumerState<_AddPerson> createState() => _AddPersonState();
}

class _AddPersonState extends ConsumerState<_AddPerson> {
  final _name = TextEditingController(), _phone = TextEditingController(), _upi = TextEditingController();
  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _upi.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Add a person', style: OrvText.heading(l)),
          const SizedBox(height: 12),
          TextField(
            key: const Key('person-name'),
            controller: _name,
            decoration: mField(l, hint: 'Name'),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _phone,
            keyboardType: TextInputType.phone,
            decoration: mField(l, hint: 'Phone'),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _upi,
            decoration: mField(l, hint: 'UPI ID, name@bank'),
          ),
          const SizedBox(height: 14),
          MButton(
            'Add',
            tone: 'primary',
            onTap: () async {
              final name = _name.text.trim();
              if (name.isEmpty) return;
              await ref.read(moneyActionsProvider).savePerson(null, {
                'name': name,
                'phone': _phone.text.trim(),
                'upi': _upi.text.trim(),
              });
              if (context.mounted) Navigator.of(context).pop();
            },
          ),
        ],
      ),
    );
  }
}

/// A person's page: the balance, Sent and Received in one tap each, and every movement.
class PersonSheet extends ConsumerStatefulWidget {
  const PersonSheet({super.key, required this.id});
  final String id;
  @override
  ConsumerState<PersonSheet> createState() => _PersonSheetState();
}

class _PersonSheetState extends ConsumerState<PersonSheet> {
  late final TextEditingController _amount;
  @override
  void initState() {
    super.initState();
    final p = (ref.read(peopleProvider).value ?? const <MoneyRow>[]).where((x) => x.id == widget.id).firstOrNull;
    _amount = TextEditingController(text: '${((p?.data['quickMinor'] as num?)?.toInt() ?? 1500000) ~/ 100}');
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  int get _minor => ((double.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0) * 100).round();

  Future<void> _move(MoneyRow p, int sign) async {
    final m = _minor;
    if (m <= 0) return;
    final a = ref.read(moneyActionsProvider);
    final id = await a.addPersonEntry({'personId': p.id, 'amountMinor': sign * m});
    if (sign > 0 && m != (p.data['quickMinor'] as num?)?.toInt()) await a.savePerson(p.id, {'quickMinor': m});
    if (!mounted) return;
    final name = '${p.data['name']}';
    Toaster.of(context).show(
      '${sign > 0 ? 'Sent' : 'Received'} ${money(m)}',
      body: sign > 0 ? '$name holds it now.' : 'Back from $name.',
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => a.removePersonEntry(id),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final p = (ref.watch(peopleProvider).value ?? const <MoneyRow>[]).where((x) => x.id == widget.id).firstOrNull;
    if (p == null) return const SizedBox.shrink();
    final b = ref.watch(peopleBalancesProvider).where((x) => x.person.id == widget.id).firstOrNull?.balanceMinor ?? 0;
    final entries = [
      for (final e in ref.watch(personEntriesProvider).value ?? const <MoneyRow>[])
        if (e.data['personId'] == widget.id) e,
    ];
    final people = ref.watch(peopleProvider).value ?? const <MoneyRow>[];
    String nameOf(Object? id) => '${people.where((x) => x.id == id).firstOrNull?.data['name'] ?? ''}';
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('${p.data['name']}', style: OrvText.heading(l)),
          const SizedBox(height: 8),
          Figure(
            label: b > 0 ? 'Holds of mine' : (b < 0 ? 'I hold of theirs' : 'Square'),
            value: money(b.abs()),
            size: 28,
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const Key('person-amount'),
                  controller: _amount,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: mField(l, prefix: '₹ '),
                  onChanged: (_) => setState(() {}),
                ),
              ),
              const SizedBox(width: 8),
              MButton('Sent', icon: LucideIcons.arrowUpRight, onTap: _minor > 0 ? () => _move(p, 1) : null),
              const SizedBox(width: 6),
              MButton('Received', icon: LucideIcons.arrowDownLeft, onTap: _minor > 0 ? () => _move(p, -1) : null),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Checkbox(
                value: p.data['sure'] == false,
                onChanged: (v) => ref.read(moneyActionsProvider).savePerson(p.id, {'sure': v != true}),
              ),
              Expanded(
                child: Text('Not sure it comes back: count it only after what’s coming', style: OrvText.small(l)),
              ),
            ],
          ),
          const SizedBox(height: 6),
          mLabel(l, 'Movements'),
          if (entries.isEmpty) Text('Nothing yet.', style: OrvText.small(l)),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 280),
            child: ListView(
              shrinkWrap: true,
              children: [
                for (final (i, e) in entries.take(40).indexed)
                  MRow(
                    first: i == 0,
                    title: switch (e.data['kind']) {
                      'sent' => 'Sent',
                      'received' => 'Received',
                      'result' => 'IPO result',
                      'settle' => 'Settled',
                      _ => 'Adjusted',
                    },
                    sub: [
                      '${e.data['on'] ?? ''}'.split('T').first,
                      if (e.data['tag'] == 'ipo') 'IPO',
                      if (e.data['forPersonId'] != null) 'for ${nameOf(e.data['forPersonId'])}',
                      if ((e.data['paidBy'] ?? '') != '') 'paid by ${e.data['paidBy']}',
                    ].join(' · '),
                    value:
                        '${((e.data['amountMinor'] as num?) ?? 0) > 0 ? '+' : '−'}${money(((e.data['amountMinor'] as num?)?.toInt() ?? 0).abs())}',
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
