import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'ipo_screen.dart' show poolPartnersProvider, poolSummaryProvider;
import 'sheets.dart';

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

/// Add from contacts: several at once, name and phone filled. They start at Ask first.
class ContactsSheet extends ConsumerStatefulWidget {
  const ContactsSheet({super.key});
  @override
  ConsumerState<ContactsSheet> createState() => _ContactsSheetState();
}

class _ContactsSheetState extends ConsumerState<ContactsSheet> {
  final _q = TextEditingController();
  List<PhoneContact>? _all;
  String? _error;
  final _picked = <int>{};
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _q.addListener(() => setState(() {}));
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

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final q = _q.text.trim().toLowerCase();
    final all = _all ?? const <PhoneContact>[];
    final shown = [
      for (final (i, c) in all.indexed)
        if (q.isEmpty || c.name.toLowerCase().contains(q) || c.phone.contains(q)) i,
    ];
    return StickySheet(
      title: 'Add from contacts',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          key: const Key('contacts-add'),
          label: _picked.isEmpty ? 'Pick people' : 'Add ${_picked.length}',
          variant: ButtonVariant.primary,
          onPressed: _picked.isEmpty || _busy
              ? null
              : () async {
                  setState(() => _busy = true);
                  try {
                    final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/ipo/pool/partners/import', {
                      'people': [
                        for (final i in _picked) {'name': all[i].name, 'phone': all[i].phone},
                      ],
                    });
                    ref.invalidate(poolPartnersProvider);
                    ref.invalidate(poolSummaryProvider);
                    if (!context.mounted) return;
                    final added = r['added'] as num? ?? 0, skipped = r['skipped'] as num? ?? 0;
                    Toaster.of(context).show(
                      'Added $added ${added == 1 ? 'person' : 'people'}',
                      body: skipped > 0 ? '$skipped already there.' : 'They start at Ask first.',
                      tone: ToastTone.success,
                    );
                    Navigator.of(context).pop();
                  } finally {
                    if (mounted) setState(() => _busy = false);
                  }
                },
        ),
      ),
      children: [
        if (_error != null)
          Text(_error!, style: OrvText.muted(l))
        else if (_all == null)
          const LinearProgressIndicator(minHeight: 2)
        else ...[
          OrvField(label: 'Search', controller: _q),
          const SizedBox(height: 6),
          if (shown.isEmpty) Text('No contacts match.', style: OrvText.muted(l)),
          for (final i in shown.take(300))
            CheckboxListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              value: _picked.contains(i),
              onChanged: (v) => setState(() => v == true ? _picked.add(i) : _picked.remove(i)),
              title: Text(all[i].name, style: OrvText.body(l)),
              subtitle: all[i].phone.isEmpty ? null : Text(all[i].phone, style: OrvText.muted(l)),
            ),
        ],
      ],
    );
  }
}
