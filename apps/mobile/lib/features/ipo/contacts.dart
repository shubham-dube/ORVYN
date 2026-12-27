import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/controls.dart';
import '../../design/theme.dart';
import '../../design/toast.dart';
import 'data.dart';
import 'kit.dart';

typedef PhoneContact = ({String name, String phone});

/// The phone's contacts (names and numbers), read through the native side only when asked (spec 0035 §9). A test
/// gives its own list.
final contactsReaderProvider = Provider<Future<List<PhoneContact>> Function()>((ref) {
  const ch = MethodChannel('orvyn/contacts');
  return () async {
    final r = await ch.invokeMethod<List<dynamic>>('list') ?? const [];
    return [
      for (final x in r)
        if (x is Map) (name: '${x['name'] ?? ''}', phone: '${x['phone'] ?? ''}'),
    ];
  };
});

const _as = [
  ('ready', 'Ready'),
  ('ask', 'Ask first'),
  ('quiet', 'Quiet'),
  ('backer', 'Backer'),
  ('checked', 'Check only'),
];

/// Import contacts: pick several, say how each works, and only their name and number come in.
class IpoContactsScreen extends ConsumerStatefulWidget {
  const IpoContactsScreen({super.key});
  @override
  ConsumerState<IpoContactsScreen> createState() => _IpoContactsScreenState();
}

class _IpoContactsScreenState extends ConsumerState<IpoContactsScreen> {
  late final _q = TextEditingController()..addListener(() => setState(() {}));
  List<PhoneContact>? _all;
  String? _error;
  final _picked = <int, String>{};

  @override
  void initState() {
    super.initState();
    ref
        .read(contactsReaderProvider)()
        .then(
          (l) => mounted ? setState(() => _all = l) : null,
          onError: (Object e) => mounted
              ? setState(
                  () => _error = e is PlatformException && e.code == 'denied'
                      ? 'ORVYN needs to see your contacts to add from them. You can allow it in the phone’s settings.'
                      : 'Couldn’t read your contacts.',
                )
              : null,
        );
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _add() async {
    final all = _all!;
    final toaster = Toaster.of(context);
    final router = GoRouter.of(context);
    num added = 0, skipped = 0;
    final ok = await ipoDo(context, (api) async {
      final r = await api.post<Map<String, dynamic>>('/ipo/pool/partners/import', {
        'people': [
          for (final e in _picked.entries)
            {
              'name': all[e.key].name,
              'phone': all[e.key].phone,
              if (e.value == 'backer' || e.value == 'checked') 'role': e.value else 'way': e.value,
            },
        ],
      });
      added = r['added'] as num? ?? 0;
      skipped = r['skipped'] as num? ?? 0;
    });
    if (!ok) return;
    toaster.show(
      'Added $added ${added == 1 ? 'person' : 'people'}',
      body: skipped > 0 ? '$skipped already there.' : null,
      tone: ToastTone.success,
    );
    router.canPop() ? router.pop() : router.go('/ipo/people');
  }

  @override
  Widget build(BuildContext context) {
    final q = _q.text.trim().toLowerCase();
    final all = _all ?? const <PhoneContact>[];
    final shown = [
      for (final (i, c) in all.indexed)
        if (q.isEmpty || c.name.toLowerCase().contains(q) || c.phone.contains(q)) i,
    ];
    final n = _picked.length;
    return IpoSubPage(
      title: 'Import contacts',
      back: '/ipo/people',
      path: null,
      bar: Act(
        n == 0 ? 'Pick people' : 'Add $n ${n == 1 ? 'person' : 'people'}',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: n == 0 ? null : _add,
      ),
      builder: (context, _) {
        final l = context.orv;
        return [
          Text(
            'Picked from your phone’s contacts. Only the name and number come in. Add PAN later, or never.',
            style: ipoText(l, 13.5, c: l.c.text2),
          ),
          if (_error != null)
            IpoCard(child: Nothing(_error!))
          else if (_all == null)
            const IpoBlank(320)
          else ...[
            if (all.length > 8) IpoField(_q, label: 'Search contacts', hint: 'Search contacts', showLabel: false),
            IpoCard(
              child: shown.isEmpty
                  ? const Nothing('No contacts match.')
                  : Rows([for (final i in shown.take(300)) _row(context, i, all[i])]),
            ),
          ],
        ];
      },
    );
  }

  Widget _row(BuildContext context, int i, PhoneContact c) {
    final l = context.orv;
    final as = _picked[i];
    return Row(
      children: [
        Expanded(
          child: Semantics(
            container: true,
            checked: as != null,
            label: c.name,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => as == null ? _picked[i] = 'ask' : _picked.remove(i)),
              child: Row(
                children: [
                  OrvCheck(on: as != null, tone: as == null ? null : l.c.accentFill),
                  const SizedBox(width: 12),
                  PersonTile(c.name, unknown: as == null, quiet: as == 'quiet'),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(c.name, style: ipoText(l, 14, w: FontWeight.w500)),
                        if (c.phone.isNotEmpty) Text(c.phone, style: ipoText(l, 12.5, c: l.c.text2)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (as != null)
          IpoChip(
            _as.firstWhere((x) => x.$1 == as).$2,
            tone: as == 'ready' ? 'good' : 'accent',
            end: LucideIcons.chevronDown,
            onTap: () async {
              final v = await chooseOne<String>(context, 'How does ${c.name} work?', _as, now: as);
              if (v != null && mounted) setState(() => _picked[i] = v);
            },
          ),
      ],
    );
  }
}
