import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'common.dart';
import 'home_cards.dart' show homeProvider;
import 'money_ui.dart' show SheetCard, SheetRule;
import 'sheets.dart';

typedef J = Map<String, dynamic>;

const _sectionName = {
  'weather': 'Weather',
  'focus': 'Your three for today',
  'agenda': 'Your day',
  'ipo': 'IPOs',
  'money': 'Money',
  'markets': 'Markets',
  'work': 'From your tools',
  'mail': 'Mail',
  'drop': 'Drop',
  'library': 'Running out',
  'yesterday': 'Yesterday',
};
const _nudgeName = {
  'slipped': ('Things that slipped', '3 or more overdue tasks, with “Move to today”'),
  'budget': ('Budget drifting', 'A budget at 80% early in the month, or used up'),
  'payments': ('Payments waiting', '5 or more captured payments not looked at'),
  'drop': ('Drop piling up', '3 or more things waiting for a day'),
};

/// Reads both settings, then opens the sheet.
Future<void> openMorningSheet(BuildContext context, WidgetRef ref) async {
  final session = ref.read(sessionProvider);
  final mine = session is SignedIn && session.me.can('brief');
  final api = ref.read(apiProvider);
  final toaster = Toaster.of(context);
  try {
    final (home, value) = await (
      api.get<J>('/home/settings'),
      mine ? api.get<J>('/brief/settings') : Future<J?>.value(),
    ).wait;
    if (context.mounted) await showGlassSheet<void>(context, (_) => MorningSheet(value: value, home: home));
  } on ParallelWaitError<Object?, Object?> {
    toaster.show('Couldn’t open that', body: 'Try again in a moment', tone: ToastTone.danger);
  }
}

/// Morning and evening (spec 0038 §4): the morning notification and what it says, the place for the weather, the nudges,
/// and when Home turns to the evening. [value] is null for someone without the morning notification.
class MorningSheet extends ConsumerStatefulWidget {
  const MorningSheet({super.key, required this.value, required this.home});
  final J? value;
  final J home;
  @override
  ConsumerState<MorningSheet> createState() => _MorningSheetState();
}

class _MorningSheetState extends ConsumerState<MorningSheet> {
  late final J? _v = widget.value;
  late bool _enabled = _v?['enabled'] == true;
  late String _at = _v?['at'] as String? ?? '07:30';
  late String _evening = widget.home['eveningAt'] as String? ?? '18:00';
  late bool _ai = _v?['ai'] != false;
  late J? _place = ((widget.home['place'] ?? _v?['place']) as Map?)?.cast<String, dynamic>();
  late final Set<String> _sections = {...((_v?['sections'] as List?) ?? const []).cast<String>()};
  late final J _n = ((_v?['nudges'] as Map?) ?? const {'enabled': false, 'kinds': <String>[], 'max': 2}).cast();
  late bool _nudges = _n['enabled'] == true;
  late final Set<String> _kinds = {...(_n['kinds'] as List).cast<String>()};
  late int _max = (_n['max'] as num).toInt();
  final _q = TextEditingController();
  List<J> _found = const [];
  Timer? _soon;
  bool _busy = false;

  @override
  void dispose() {
    _q.dispose();
    _soon?.cancel();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    try {
      final api = ref.read(apiProvider);
      // the one place is the morning's; an older one kept for Home alone gives way to it
      await api.put<dynamic>('/home/settings', {
        ...widget.home,
        'eveningAt': _evening,
        'place': _v == null ? _place : null,
      });
      if (_v != null) {
        await api.put<dynamic>('/brief/settings', {
          'enabled': _enabled,
          'at': _at,
          'ai': _ai,
          'place': _place,
          'sections': [
            for (final k in _sectionName.keys)
              if (_sections.contains(k)) k,
          ],
          'nudges': {
            'enabled': _nudges,
            'kinds': [
              for (final k in _nudgeName.keys)
                if (_kinds.contains(k)) k,
            ],
            'max': _max,
          },
        });
      }
      ref.invalidate(homeProvider);
      if (mounted) Navigator.of(context).pop();
      toaster.show('Saved', tone: ToastTone.success);
    } catch (e) {
      toaster.show('Couldn’t save', body: messageFor(e), tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pick(String now, ValueChanged<String> set) async {
    final p = now.split(':');
    final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: int.parse(p[0]), minute: int.parse(p[1])),
    );
    if (t == null || !mounted) return;
    setState(() => set('${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}'));
  }

  Widget _time(OrvLook l, String name, String at, ValueChanged<String> set) => Row(
    children: [
      Expanded(child: Text(name, style: OrvText.body(l).copyWith(fontSize: 14))),
      TextButton(onPressed: () => _pick(at, set), child: Text(at)),
    ],
  );

  Widget _label(OrvLook l, String t) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 16, 4, 6),
    child: Text(t.toUpperCase(), style: OrvText.label(l)),
  );

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return StickySheet(
      title: 'Morning and evening',
      footer: OrvButton(label: 'Save', variant: ButtonVariant.primary, expand: true, loading: _busy, onPressed: _save),
      children: [
        SheetCard(
          children: [
            if (_v != null) ...[
              OrvSwitchRow(label: 'Good morning', value: _enabled, onChanged: (v) => setState(() => _enabled = v)),
              _time(l, 'One notification, at', _at, (t) => _at = t),
              const SheetRule(),
              OrvSwitchRow(label: 'Write it with AI', value: _ai, onChanged: (v) => setState(() => _ai = v)),
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Text(
                  'A short opening from the day’s facts. They go to the AI provider; it only writes.',
                  style: OrvText.muted(l).copyWith(fontSize: 12),
                ),
              ),
              const SheetRule(),
            ],
            _time(l, 'Home turns to the evening at', _evening, (t) => _evening = t),
          ],
        ),
        _label(l, 'Weather for'),
        if (_place != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              children: [
                Icon(LucideIcons.mapPin, size: 15, color: l.accent),
                const SizedBox(width: 6),
                Expanded(child: Text(_place!['name'] as String, style: OrvText.body(l))),
                TextButton(onPressed: () => setState(() => _place = null), child: const Text('Remove')),
              ],
            ),
          ),
        FocusRing(
          radius: 14,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: TextField(
            key: const Key('weather-place'),
            controller: _q,
            style: OrvText.body(l),
            onChanged: (q) {
              _soon?.cancel();
              if (q.trim().length < 2) {
                setState(() => _found = const []);
                return;
              }
              _soon = Timer(const Duration(milliseconds: 300), () async {
                try {
                  final r = await ref.read(apiProvider).get<List<dynamic>>('/brief/places', query: {'q': q.trim()});
                  if (mounted) setState(() => _found = [for (final x in r) x as J]);
                } catch (_) {}
              });
            },
            decoration:
                bareInput(
                  l,
                  hint: _place == null ? 'Your city, e.g. Bengaluru' : 'Change the place…',
                  fontSize: 15,
                  padding: const EdgeInsets.symmetric(vertical: 10),
                ).copyWith(
                  prefixIcon: Icon(LucideIcons.search, size: 16, color: l.c.text3),
                  prefixIconConstraints: const BoxConstraints(minWidth: 30),
                ),
          ),
        ),
        for (final p in _found)
          InkWell(
            onTap: () => setState(() {
              _place = p;
              _found = const [];
              _q.clear();
            }),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
              child: Text(p['name'] as String, style: OrvText.body(l).copyWith(fontSize: 14)),
            ),
          ),
        if (_v != null) ...[
          _label(l, 'What the morning says'),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final e in _sectionName.entries)
                FilterChip(
                  label: Text(e.value),
                  selected: _sections.contains(e.key),
                  showCheckmark: false,
                  onSelected: (v) => setState(() => v ? _sections.add(e.key) : _sections.remove(e.key)),
                  selectedColor: l.c.accentSoft,
                  side: BorderSide(color: _sections.contains(e.key) ? l.c.accentFill : l.c.line),
                  backgroundColor: Colors.transparent,
                ),
            ],
          ),
          _label(l, 'Nudges during the day'),
          SheetCard(
            children: [
              OrvSwitchRow(
                label: 'Nudges, between your morning time and 8 pm',
                value: _nudges,
                onChanged: (v) => setState(() => _nudges = v),
              ),
              for (final e in _nudgeName.entries)
                InkWell(
                  onTap: !_nudges
                      ? null
                      : () => setState(() => _kinds.contains(e.key) ? _kinds.remove(e.key) : _kinds.add(e.key)),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                e.value.$1,
                                style: OrvText.body(l).copyWith(fontSize: 14, color: _nudges ? null : l.c.text3),
                              ),
                              Text(e.value.$2, style: OrvText.muted(l).copyWith(fontSize: 12)),
                            ],
                          ),
                        ),
                        Checkbox(
                          value: _kinds.contains(e.key),
                          onChanged: !_nudges
                              ? null
                              : (v) => setState(() => v == true ? _kinds.add(e.key) : _kinds.remove(e.key)),
                        ),
                      ],
                    ),
                  ),
                ),
              Row(
                children: [
                  Expanded(child: Text('At most a day', style: OrvText.body(l).copyWith(fontSize: 14))),
                  for (final n in [1, 2, 3])
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: ChoiceChip(
                        label: Text('$n'),
                        selected: _max == n,
                        showCheckmark: false,
                        onSelected: !_nudges ? null : (_) => setState(() => _max = n),
                        selectedColor: l.c.accentSoft,
                        side: BorderSide(color: _max == n ? l.c.accentFill : l.c.line),
                        backgroundColor: Colors.transparent,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 8),
            ],
          ),
        ],
      ],
    );
  }
}
