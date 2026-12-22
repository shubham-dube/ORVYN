import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';

import '../app/lock.dart' show authenticatorProvider;
import '../app/state.dart';
import '../core/config.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/card_share.dart';
import '../money/money.dart';
import '../vault/link_crypto.dart';
import '../vault/vault.dart';
import '../vault/vault_crypto.dart' show KdfParams;
import 'common.dart' show messageFor;
import 'money_ui.dart';
import 'sheets.dart' show showGlassSheet;

/// Card details kept in the Vault, shared to WhatsApp or by a secure link that opens only with the owner's OK
/// (spec 0034 §4, ADR-0025). The details are encrypted on the phone; the server keeps only sealed blobs.
typedef J = Map<String, dynamic>;

/// Details show for 30 seconds, then close.
const openSeconds = 30;
const _photoMax = 1024 * 1024;

/// How hard the link password is to guess at (lighter in tests).
final linkKdfProvider = Provider<KdfParams>((_) => linkKdf);

/// A photo of a card, smaller than a usual phone photo so it fits the Vault's 1 MB.
final cardPhotoProvider = Provider<Future<({Uint8List bytes, String mime})?> Function({required bool camera})>(
  (_) => ({required bool camera}) async {
    final x = await ImagePicker().pickImage(
      source: camera ? ImageSource.camera : ImageSource.gallery,
      maxWidth: 1400,
      imageQuality: 70,
    );
    if (x == null) return null;
    return (bytes: await x.readAsBytes(), mime: x.mimeType ?? 'image/jpeg');
  },
);

OpenItem? itemOf(WidgetRef ref, AccountItem a) {
  final id = a.data['vaultItemId'] as String?;
  if (id == null) return null;
  return ref.read(vaultProvider).items.where((i) => i.id == id).firstOrNull;
}

J? photoOf(OpenItem? item, String side) {
  for (final a in (item?.payload['attachments'] as List?) ?? const []) {
    if (a is Map && a['side'] == side) return a.cast<String, dynamic>();
  }
  return null;
}

String _last4(String? n) {
  final d = (n ?? '').replaceAll(RegExp(r'\D'), '');
  return d.length >= 4 ? d.substring(d.length - 4) : d;
}

/// The Vault's fingerprint or its password, every time: an open Vault isn't enough to show card details.
class VaultCheck extends ConsumerStatefulWidget {
  const VaultCheck({super.key, required this.why, required this.onOpen});
  final String why;
  final VoidCallback onOpen;
  @override
  ConsumerState<VaultCheck> createState() => _VaultCheckState();
}

class _VaultCheckState extends ConsumerState<VaultCheck> {
  final _pass = TextEditingController();
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _pass.dispose();
    super.dispose();
  }

  Future<void> _password() async {
    if (_pass.text.isEmpty) return;
    setState(() => _busy = true);
    try {
      await ref.read(vaultProvider.notifier).unlockWith(_pass.text);
      widget.onOpen();
    } catch (_) {
      if (mounted) setState(() => _error = 'That isn’t your Vault password.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _finger() async {
    if (await ref.read(vaultProvider.notifier).unlockWithFingerprint()) widget.onOpen();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = ref.watch(vaultProvider);
    if (v.status == VaultStatus.none) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: Text('Set up your Vault first: card details are kept there.', style: OrvText.muted(l)),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(widget.why, style: OrvText.muted(l)),
          const SizedBox(height: 12),
          if (v.fingerprint) ...[
            OrvButton(
              key: const Key('vault-check-finger'),
              label: 'Use fingerprint',
              icon: Icons.fingerprint,
              variant: ButtonVariant.primary,
              onPressed: _finger,
            ),
            const SizedBox(height: 12),
          ],
          OrvField(
            key: const Key('vault-check-pass'),
            label: 'Vault password',
            controller: _pass,
            obscure: true,
            error: _error,
            onSubmitted: (_) => _password(),
          ),
          const SizedBox(height: 10),
          OrvButton(label: 'Unlock', loading: _busy, onPressed: _password),
        ],
      ),
    );
  }
}

/// "Your cards": tap for details, tick (or long-press) several to share in one go; the links shared so far.
class YourCards extends ConsumerStatefulWidget {
  const YourCards({super.key});
  @override
  ConsumerState<YourCards> createState() => _YourCardsState();
}

class _YourCardsState extends ConsumerState<YourCards> {
  final _chosen = <String>{};
  int _bump = 0;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cards = (ref.watch(accountsProvider).value ?? const <AccountItem>[])
        .where((a) => a.kind == 'card' && !a.archived)
        .toList();
    if (cards.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 14, 2, 6),
          child: Row(
            children: [
              Expanded(child: Text('YOUR CARDS', style: OrvText.label(l))),
              OrvButton(
                key: const Key('cards-share'),
                small: true,
                icon: Icons.ios_share,
                label: _chosen.length > 1 ? 'Share ${_chosen.length} cards' : 'Share details',
                onPressed: _chosen.isEmpty
                    ? null
                    : () async {
                        await showGlassSheet<void>(context, (_) => ShareCardsSheet(ids: _chosen.toList()));
                        if (mounted) {
                          setState(() {
                            _chosen.clear();
                            _bump++;
                          });
                        }
                      },
              ),
            ],
          ),
        ),
        SheetCard(
          children: [
            for (final (i, a) in cards.indexed) ...[
              if (i > 0) const SheetRule(),
              Semantics(
                label: 'Details of ${a.name}',
                button: true,
                child: InkWell(
                  key: Key('card-${a.id}'),
                  onTap: _chosen.isNotEmpty
                      ? () => setState(() => _chosen.contains(a.id) ? _chosen.remove(a.id) : _chosen.add(a.id))
                      : () => showGlassSheet<void>(context, (_) => CardDetailsSheet(account: a)),
                  onLongPress: () => setState(() => _chosen.add(a.id)),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
                    child: Row(
                      children: [
                        Semantics(
                          label: 'Choose ${a.name}',
                          checked: _chosen.contains(a.id),
                          child: GestureDetector(
                            key: Key('card-pick-${a.id}'),
                            onTap: () =>
                                setState(() => _chosen.contains(a.id) ? _chosen.remove(a.id) : _chosen.add(a.id)),
                            child: Padding(
                              padding: const EdgeInsets.all(6),
                              child: OrvCheck(on: _chosen.contains(a.id)),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${a.name}${a.last4 != null ? ' ··${a.last4}' : ''}',
                                style: OrvText.body(l).copyWith(fontSize: 14.5),
                              ),
                              Text(
                                a.data['vaultItemId'] != null ? 'Details in the Vault' : 'No details kept',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        Icon(Icons.chevron_right, color: l.c.text3),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
        SharedLinks(key: ValueKey(_bump)),
      ],
    );
  }
}

/// One card's details: unlocked each time, no screenshots, closes after 30 seconds.
class CardDetailsSheet extends ConsumerStatefulWidget {
  const CardDetailsSheet({super.key, required this.account});
  final AccountItem account;
  @override
  ConsumerState<CardDetailsSheet> createState() => _CardDetailsSheetState();
}

class _CardDetailsSheetState extends ConsumerState<CardDetailsSheet> {
  bool _open = false;
  bool _editing = false;
  int _left = openSeconds;
  Timer? _tick;
  String? _savedId;
  final _shown = <String>{};
  late final CardNative _native = ref.read(cardNativeProvider);

  @override
  void initState() {
    super.initState();
    unawaited(_native.secure(true));
  }

  @override
  void dispose() {
    _tick?.cancel();
    unawaited(_native.secure(false));
    super.dispose();
  }

  void _count() {
    _tick?.cancel();
    _left = openSeconds;
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() => _left--);
      if (_left <= 0) {
        _tick?.cancel();
        Navigator.of(context).maybePop();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final a = widget.account;
    final id = _savedId ?? a.data['vaultItemId'] as String?;
    final item = ref.watch(vaultProvider).items.where((i) => i.id == id).firstOrNull;
    final f = item?.fields ?? const <String, String>{};
    Widget row(String key, String label, bool secret) {
      final v = f[key] ?? '';
      if (v.isEmpty) return const SizedBox.shrink();
      final hidden = secret && !_shown.contains(key);
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          children: [
            SizedBox(width: 110, child: Text(label, style: OrvText.muted(l))),
            Expanded(
              child: Text(
                hidden ? '•' * (v.length < 12 ? v.length : 12) : (key == 'number' ? groupNumber(v) : v),
                style: OrvText.body(l).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ),
            if (secret)
              TextButton(
                onPressed: () => setState(() => _shown.contains(key) ? _shown.remove(key) : _shown.add(key)),
                child: Text(hidden ? 'Show' : 'Hide'),
              ),
            OrvIconButton(
              icon: Icons.copy_rounded,
              label: 'Copy $label',
              onTap: () async {
                await ref.read(vaultProvider.notifier).copySecret(v);
                if (context.mounted) Toaster.of(context).show('$label copied', body: 'The clipboard clears itself.');
              },
            ),
          ],
        ),
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: a.name,
          subtitle: _open && !_editing && item != null ? 'Closes in $_left s' : 'Card details, from your Vault',
        ),
        Flexible(
          child: SingleChildScrollView(
            child: !_open
                ? VaultCheck(
                    why: 'Card details open with your fingerprint or Vault password, every time.',
                    onOpen: () {
                      setState(() => _open = true);
                      if (item != null) _count();
                    },
                  )
                : _editing || item == null
                ? CardDetailsForm(
                    account: a,
                    item: item,
                    onSaved: (payload) async {
                      final vault = ref.read(vaultProvider.notifier);
                      final toaster = Toaster.of(context);
                      final saved = await vault.saveItem(item?.id, payload);
                      if (saved != a.data['vaultItemId']) {
                        await ref.read(moneyActionsProvider).saveAccount(a.id, {'vaultItemId': saved});
                      }
                      if (!mounted) return;
                      toaster.show('Kept in your Vault', tone: ToastTone.success);
                      setState(() {
                        _savedId = saved;
                        _editing = false;
                      });
                      _count();
                    },
                    onCancel: () => item != null ? setState(() => _editing = false) : Navigator.of(context).maybePop(),
                  )
                : Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        row('holder', 'Name on card', false),
                        row('number', 'Card number', true),
                        row('expiry', 'Valid till', false),
                        row('cvv', 'CVV', true),
                        row('pin', 'PIN', true),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            for (final side in ['front', 'back'])
                              if (photoOf(item, side) case final p?)
                                ClipRRect(
                                  borderRadius: BorderRadius.circular(10),
                                  child: Image.memory(
                                    base64Decode(p['data'] as String),
                                    height: 120,
                                    semanticLabel: '${side == 'front' ? 'Front' : 'Back'} of ${a.name}',
                                    errorBuilder: (_, _, _) =>
                                        Text('This photo can’t be shown', style: OrvText.muted(l)),
                                  ),
                                ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        OrvButton(
                          label: 'Change details',
                          onPressed: () {
                            _tick?.cancel();
                            setState(() => _editing = true);
                          },
                        ),
                      ],
                    ),
                  ),
          ),
        ),
      ],
    );
  }
}

class CardDetailsForm extends ConsumerStatefulWidget {
  const CardDetailsForm({
    super.key,
    required this.account,
    required this.item,
    required this.onSaved,
    required this.onCancel,
  });
  final AccountItem account;
  final OpenItem? item;
  final Future<void> Function(J payload) onSaved;
  final VoidCallback onCancel;
  @override
  ConsumerState<CardDetailsForm> createState() => _CardDetailsFormState();
}

class _CardDetailsFormState extends ConsumerState<CardDetailsForm> {
  late final Map<String, TextEditingController> _c = {
    for (final k in ['holder', 'number', 'expiry', 'cvv', 'pin'])
      k: TextEditingController(text: widget.item?.fields[k] ?? ''),
  };
  late final List<J> _photos = [
    for (final a in (widget.item?.payload['attachments'] as List?) ?? const [])
      if (a is Map) a.cast<String, dynamic>(),
  ];
  bool _busy = false;

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pick(String side, bool camera) async {
    final p = await ref.read(cardPhotoProvider)(camera: camera);
    if (p == null || !mounted) return;
    if (p.bytes.length > _photoMax) {
      Toaster.of(context).show('Photo too large', body: 'Up to 1 MB.', tone: ToastTone.danger);
      return;
    }
    setState(() {
      _photos.removeWhere((x) => x['side'] == side);
      _photos.add({
        'name': '$side.${p.mime.split('/').last}',
        'mime': p.mime,
        'data': base64Encode(p.bytes),
        'side': side,
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    Widget field(String k, String label, {TextInputType? type, bool secret = false}) => Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: OrvField(key: Key('card-$k'), label: label, controller: _c[k]!, keyboardType: type, obscure: secret),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          field('holder', 'Name on card'),
          field('number', 'Card number', type: TextInputType.number),
          field('expiry', 'Valid till (MM/YY)', type: TextInputType.datetime),
          field('cvv', 'CVV', type: TextInputType.number, secret: true),
          field('pin', 'PIN', type: TextInputType.number, secret: true),
          Text('The PIN stays in the Vault: it is never shared.', style: OrvText.muted(l).copyWith(fontSize: 12)),
          const SizedBox(height: 10),
          for (final side in ['front', 'back'])
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${side == 'front' ? 'Front' : 'Back'} photo${_photos.any((p) => p['side'] == side) ? ' ✓' : ''}',
                      style: OrvText.body(l),
                    ),
                  ),
                  OrvIconButton(
                    icon: Icons.photo_camera_outlined,
                    label: 'Take the $side photo',
                    onTap: () => _pick(side, true),
                  ),
                  OrvIconButton(
                    icon: Icons.photo_library_outlined,
                    label: 'Choose the $side photo',
                    onTap: () => _pick(side, false),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: OrvButton(label: 'Cancel', onPressed: widget.onCancel),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: OrvButton(
                  key: const Key('card-save'),
                  label: 'Keep in Vault',
                  variant: ButtonVariant.primary,
                  loading: _busy,
                  onPressed: () async {
                    setState(() => _busy = true);
                    try {
                      await widget.onSaved({
                        'kind': 'card',
                        'title': widget.item?.title.isNotEmpty == true ? widget.item!.title : widget.account.name,
                        'fields': {
                          for (final e in _c.entries)
                            if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(),
                        },
                        'notes': widget.item?.notes ?? '',
                        'attachments': _photos,
                      });
                    } finally {
                      if (mounted) setState(() => _busy = false);
                    }
                  },
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Share one card or several: pick what goes, then WhatsApp (with photos), another app, copy, or a secure link.
class ShareCardsSheet extends ConsumerStatefulWidget {
  const ShareCardsSheet({super.key, required this.ids});
  final List<String> ids;
  @override
  ConsumerState<ShareCardsSheet> createState() => _ShareCardsSheetState();
}

class _ShareCardsSheetState extends ConsumerState<ShareCardsSheet> {
  bool _open = false;
  bool _link = false;
  bool _whatsApp = false;
  final _pick = Map<String, bool>.of(shareDefault);
  late final CardNative _native = ref.read(cardNativeProvider);

  @override
  void initState() {
    super.initState();
    unawaited(_native.secure(true));
    _native.hasWhatsApp().then((v) {
      if (mounted) setState(() => _whatsApp = v);
    });
  }

  @override
  void dispose() {
    unawaited(_native.secure(false));
    super.dispose();
  }

  List<(AccountItem, OpenItem?)> _cards() {
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    ref.watch(vaultProvider);
    return [
      for (final id in widget.ids)
        if (accounts.where((a) => a.id == id).firstOrNull case final a?) (a, itemOf(ref, a)),
    ];
  }

  List<SharePhoto> _photos(List<(AccountItem, OpenItem?)> cards) => [
    for (final (a, item) in cards)
      for (final side in ['front', 'back'])
        if (_pick[side] == true)
          if (photoOf(item, side) case final p?)
            (
              name: '${a.name}-$side.${(p['mime'] as String).split('/').last}',
              bytes: base64Decode(p['data'] as String),
            ),
  ];

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cards = _cards();
    final title = cards.length == 1 ? 'Share ${cards.first.$1.name}' : 'Share ${cards.length} cards';
    final text = cardMessage([
      for (final (a, item) in cards)
        ShareCard(
          title: a.name,
          network: a.data['network'] as String?,
          holder: item?.fields['holder'],
          number: item?.fields['number'],
          expiry: item?.fields['expiry'],
          cvv: item?.fields['cvv'],
        ),
    ], _pick);
    final risky = shareRisky.where((k) => _pick[k] == true).toList();
    final missing = cards.where((c) => c.$2 == null).map((c) => c.$1.name).toList();
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(title: title, subtitle: 'Choose what goes. The PIN is never shared.'),
        Flexible(
          child: SingleChildScrollView(
            child: !_open
                ? VaultCheck(
                    why: 'Sharing opens the details with your fingerprint or Vault password.',
                    onOpen: () => setState(() => _open = true),
                  )
                : Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (missing.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: Text(
                              'No details kept for ${missing.join(', ')}: add them first.',
                              style: OrvText.muted(l).copyWith(color: l.c.warning),
                            ),
                          ),
                        for (final k in shareParts)
                          OrvSwitchRow(
                            key: Key('share-$k'),
                            label: shareLabel[k]!,
                            value: _pick[k] == true,
                            onChanged: (v) => setState(() => _pick[k] = v),
                          ),
                        if (risky.isNotEmpty)
                          Semantics(
                            liveRegion: true,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Text(
                                'With the ${risky.map((k) => shareLabel[k]).join(' and ')}, anyone who sees it can pay '
                                'with the card. Send it only to someone you trust, and delete it after.',
                                style: OrvText.body(l).copyWith(color: l.c.danger, fontSize: 13.5),
                              ),
                            ),
                          ),
                        const SizedBox(height: 8),
                        Segmented<bool>(
                          value: _link,
                          expand: true,
                          options: const [(false, 'Send', null), (true, 'Secure link', null)],
                          onChanged: (v) => setState(() => _link = v),
                        ),
                        const SizedBox(height: 12),
                        if (!_link) ...[
                          Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(12)),
                            child: Text(text, key: const Key('share-text'), style: OrvText.body(l)),
                          ),
                          const SizedBox(height: 12),
                          if (_whatsApp)
                            OrvButton(
                              key: const Key('share-whatsapp'),
                              label: 'WhatsApp',
                              icon: Icons.chat_outlined,
                              variant: ButtonVariant.primary,
                              onPressed: () => _send(text, _photos(cards), true),
                            ),
                          const SizedBox(height: 8),
                          OrvButton(
                            key: const Key('share-app'),
                            label: 'Another app',
                            icon: Icons.ios_share,
                            onPressed: () => _send(text, _photos(cards), false),
                          ),
                          const SizedBox(height: 8),
                          OrvButton(
                            key: const Key('share-copy'),
                            label: 'Copy text',
                            icon: Icons.copy_rounded,
                            variant: ButtonVariant.ghost,
                            onPressed: () async {
                              await Clipboard.setData(ClipboardData(text: text));
                              Timer(
                                const Duration(seconds: 60),
                                () => Clipboard.setData(const ClipboardData(text: '')),
                              );
                              if (context.mounted) {
                                Toaster.of(context).show('Copied', body: 'The clipboard clears itself in a minute.');
                              }
                            },
                          ),
                        ] else
                          SecureLinkForm(cards: cards, pick: _pick),
                      ],
                    ),
                  ),
          ),
        ),
      ],
    );
  }

  Future<void> _send(String text, List<SharePhoto> photos, bool whatsapp) async {
    final ok = await _native.share(text: text, photos: photos, whatsapp: whatsapp);
    if (!mounted) return;
    if (!ok) {
      Toaster.of(context).show('It couldn’t be shared', tone: ToastTone.danger);
    } else {
      Navigator.of(context).maybePop();
    }
  }
}

const _ends = {'15m': '15 minutes', '1h': '1 hour', '1d': '1 day'};

/// The secure link: sealed on the phone with a password of four words; the key stays in the link's # part.
class SecureLinkForm extends ConsumerStatefulWidget {
  const SecureLinkForm({super.key, required this.cards, required this.pick});
  final List<(AccountItem, OpenItem?)> cards;
  final Map<String, bool> pick;
  @override
  ConsumerState<SecureLinkForm> createState() => _SecureLinkFormState();
}

class _SecureLinkFormState extends ConsumerState<SecureLinkForm> {
  String _endsAfter = '1h';
  int _view = 2;
  late final _words = TextEditingController(text: linkWords());
  bool _busy = false;
  ({String url, String password})? _made;

  @override
  void dispose() {
    _words.dispose();
    super.dispose();
  }

  Future<void> _make() async {
    final words = _words.text.trim();
    final cards = widget.cards.where((c) => c.$2 != null).toList();
    if (cards.isEmpty || words.isEmpty) return;
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    try {
      final id = const Uuid().v4();
      final parts = <LinkPart>[];
      for (final (a, item) in cards) {
        final f = item!.fields;
        bool on(String k) => widget.pick[k] == true && (f[k == 'name' ? 'holder' : k] ?? '').isNotEmpty;
        parts.add(LinkPart(a.id, 'label', '${a.name} ··${a.last4 ?? _last4(f['number'])}'));
        if (on('name')) parts.add(LinkPart(a.id, 'name', f['holder']!));
        if (on('number')) parts.add(LinkPart(a.id, 'number', f['number']!));
        if (on('expiry')) parts.add(LinkPart(a.id, 'expiry', f['expiry']!));
        if (on('cvv')) parts.add(LinkPart(a.id, 'cvv', f['cvv']!));
        for (final side in ['front', 'back']) {
          final p = photoOf(item, side);
          if (widget.pick[side] == true && p != null) parts.add(LinkPart(a.id, side, '${p['mime']};${p['data']}'));
        }
      }
      final sealed = await ref.read(vaultRunnerProvider)(
        () => sealLink(id, parts, words, kdf: ref.read(linkKdfProvider)),
      );
      J part(({String card, String field, String blob}) p) => {'card': p.card, 'field': p.field, 'blob': p.blob};
      final photos = sealed.parts.where((p) => p.field == 'front' || p.field == 'back').toList();
      final api = ref.read(apiProvider);
      await api.post<dynamic>('/vault/links', {
        'id': id,
        'salt': sealed.salt,
        'kdf': {'ops': sealed.kdf.ops, 'memKiB': sealed.kdf.memKiB},
        'check': sealed.check,
        'ends': _endsAfter,
        'viewMinutes': _view,
        'cardIds': [for (final c in cards) c.$1.id],
        'parts': [for (final p in sealed.parts.where((p) => !photos.contains(p))) part(p)],
      });
      for (final p in photos) {
        await api.post<dynamic>('/vault/links/$id/parts', {
          'parts': [part(p)],
        });
      }
      if (mounted) setState(() => _made = (url: '${Config.webUrl}/l/$id#${sealed.linkKey}', password: words));
    } catch (e) {
      toaster.show('The link wasn’t made', body: messageFor(e), tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final made = _made;
    if (made != null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Link', style: OrvText.label(l)),
          SelectableText(made.url, key: const Key('link-url'), style: OrvText.body(l).copyWith(fontSize: 13)),
          const SizedBox(height: 10),
          Text('Password', style: OrvText.label(l)),
          SelectableText(made.password, key: const Key('link-password'), style: OrvText.body(l)),
          const SizedBox(height: 10),
          Text(
            'Send the link and the password separately (say the password, or another app). Each time they ask, your '
            'phone asks you.',
            style: OrvText.muted(l).copyWith(fontSize: 12),
          ),
          const SizedBox(height: 10),
          OrvButton(
            label: 'Share the link',
            icon: Icons.ios_share,
            variant: ButtonVariant.primary,
            onPressed: () => ref.read(cardNativeProvider).share(text: made.url),
          ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('ENDS AFTER', style: OrvText.label(l)),
        const SizedBox(height: 6),
        Segmented<String>(
          value: _endsAfter,
          expand: true,
          options: [for (final e in _ends.entries) (e.key, e.value, null)],
          onChanged: (v) => setState(() => _endsAfter = v),
        ),
        const SizedBox(height: 10),
        Text('EACH OK SHOWS FOR', style: OrvText.label(l)),
        const SizedBox(height: 6),
        Segmented<int>(
          value: _view,
          expand: true,
          options: const [(2, '2 min', null), (5, '5 min', null), (15, '15 min', null)],
          onChanged: (v) => setState(() => _view = v),
        ),
        const SizedBox(height: 10),
        OrvField(key: const Key('link-words'), label: 'Password', controller: _words),
        const SizedBox(height: 10),
        OrvButton(
          key: const Key('link-make'),
          label: 'Make the link',
          variant: ButtonVariant.primary,
          loading: _busy,
          onPressed: _make,
        ),
      ],
    );
  }
}

const _askWord = {
  'asking': 'waiting',
  'allowed': 'shown',
  'refused': 'said no',
  'lapsed': 'not answered',
  'over': 'shown',
};

/// Links shared so far: who asked, what was shown, End now.
class SharedLinks extends ConsumerStatefulWidget {
  const SharedLinks({super.key});
  @override
  ConsumerState<SharedLinks> createState() => _SharedLinksState();
}

class _SharedLinksState extends ConsumerState<SharedLinks> {
  List<J>? _links;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await ref.read(apiProvider).get<List<dynamic>>('/vault/links');
      if (!mounted) return;
      setState(() => _links = [for (final x in r) x as J]);
    } catch (_) {
      if (mounted) setState(() => _links ??= []);
    }
    _poll?.cancel();
    final open = _links?.any((l) => l['state'] == 'open') ?? false;
    if (open && mounted) _poll = Timer(const Duration(seconds: 5), () => unawaited(_load()));
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final links = _links;
    if (links == null || links.isEmpty) return const SizedBox.shrink();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    String nameOf(Object? id) => accounts.where((a) => a.id == id).firstOrNull?.name ?? 'A card';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 14, 2, 6),
          child: Text('SHARED LINKS', style: OrvText.label(l)),
        ),
        SheetCard(
          children: [
            for (final (i, link) in links.indexed) ...[
              if (i > 0) const SheetRule(),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text((link['cardIds'] as List).map(nameOf).join(', '), style: OrvText.body(l)),
                              Text(
                                link['state'] == 'open'
                                    ? 'Open till ${TimeOfDay.fromDateTime(DateTime.parse(link['endsAt'] as String).toLocal()).format(context)}'
                                    : link['endedBy'] == 'tries'
                                    ? 'Closed after 5 wrong passwords'
                                    : link['endedBy'] == 'owner'
                                    ? 'Ended by you'
                                    : 'Ended at its time',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        if (link['state'] == 'open')
                          OrvButton(
                            small: true,
                            label: 'End now',
                            variant: ButtonVariant.ghost,
                            onPressed: () async {
                              await ref.read(apiProvider).post<dynamic>('/vault/links/${link['id']}/end');
                              if (context.mounted) {
                                Toaster.of(context).show('Link ended', body: 'Its sealed details are deleted.');
                              }
                              await _load();
                            },
                          ),
                      ],
                    ),
                    for (final a in [for (final x in link['asks'] as List) x as J])
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                '${a['browser']}${a['place'] != null ? ', ${a['place']}' : ''} asked for '
                                '${a['cards'] == null ? 'all' : (a['cards'] as List).map(nameOf).join(', ')} · '
                                '${_askWord[a['state']] ?? a['state']}',
                                style: OrvText.muted(
                                  l,
                                ).copyWith(fontSize: 12.5, fontWeight: a['state'] == 'asking' ? FontWeight.w600 : null),
                              ),
                            ),
                            if (a['state'] == 'asking')
                              OrvButton(
                                key: Key('ask-review-${a['id']}'),
                                small: true,
                                label: 'Review',
                                variant: ButtonVariant.primary,
                                onPressed: () async {
                                  await showGlassSheet<void>(context, (_) => AskReviewSheet(askId: a['id'] as String));
                                  await _load();
                                },
                              ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }
}

const _fieldLabel = {
  'name': 'Name on card',
  'number': 'Card number',
  'expiry': 'Valid till',
  'cvv': 'CVV',
  'front': 'Front photo',
  'back': 'Back photo',
};

/// Someone with the link and the password asks to see: the fingerprint, then what to show and for how long.
/// Opened from the push (ref `vault.ask:<id>`) or from Shared links.
class AskReviewSheet extends ConsumerStatefulWidget {
  const AskReviewSheet({super.key, required this.askId});
  final String askId;
  @override
  ConsumerState<AskReviewSheet> createState() => _AskReviewSheetState();
}

class _AskReviewSheetState extends ConsumerState<AskReviewSheet> {
  J? _link;
  J? _ask;
  bool _loaded = false;
  bool _confirmed = false;
  bool _busy = false;
  Set<String> _allow = {};
  int _minutes = 2;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final links = await ref.read(apiProvider).get<List<dynamic>>('/vault/links');
      for (final x in links) {
        final l = x as J;
        for (final a in l['asks'] as List) {
          if ((a as J)['id'] == widget.askId) {
            _link = l;
            _ask = a;
          }
        }
      }
    } catch (_) {}
    if (!mounted) return;
    final link = _link;
    final ask = _ask;
    if (link != null && ask != null) {
      _minutes = (link['viewMinutes'] as num).toInt();
      _allow = {
        for (final f in _asked(link, ask))
          if (f.field != 'cvv' && f.field != 'back') '${f.card}|${f.field}',
      };
    }
    setState(() => _loaded = true);
  }

  List<({String card, String field})> _asked(J link, J ask) {
    final cards = (ask['cards'] as List?) ?? (link['cardIds'] as List);
    return [
      for (final f in link['fields'] as List)
        if (cards.contains((f as J)['card'])) (card: f['card'] as String, field: f['field'] as String),
    ];
  }

  Future<void> _confirm() async {
    final auth = ref.read(authenticatorProvider);
    if (await auth.available()) {
      if (await auth.authenticate('Allow card details')) setState(() => _confirmed = true);
    }
  }

  Future<void> _answer(bool yes) async {
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    try {
      await ref.read(apiProvider).post<dynamic>('/vault/links/asks/${widget.askId}/answer', {
        'allow': yes
            ? [
                for (final k in _allow) {'card': k.split('|')[0], 'field': k.split('|')[1]},
              ]
            : <J>[],
        'minutes': _minutes,
      });
      await HapticFeedback.lightImpact();
      toaster.show(yes ? 'Shown for $_minutes minutes' : 'Said no', tone: yes ? ToastTone.success : ToastTone.neutral);
    } catch (e) {
      toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
    }
    if (mounted) Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final link = _link;
    final ask = _ask;
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    String nameOf(Object? id) => accounts.where((a) => a.id == id).firstOrNull?.name ?? 'A card';
    final Widget body;
    if (!_loaded) {
      body = const Padding(
        padding: EdgeInsets.all(24),
        child: Center(child: CircularProgressIndicator()),
      );
    } else if (link == null || ask == null || ask['state'] != 'asking') {
      body = Padding(
        padding: const EdgeInsets.all(16),
        child: Text('This ask is over: it was answered, or its 2 minutes passed.', style: OrvText.muted(l)),
      );
    } else if (!_confirmed) {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: OrvButton(
              key: const Key('ask-finger'),
              label: 'Confirm with fingerprint',
              icon: Icons.fingerprint,
              variant: ButtonVariant.primary,
              onPressed: _confirm,
            ),
          ),
          VaultCheck(why: 'Or with your Vault password.', onOpen: () => setState(() => _confirmed = true)),
        ],
      );
    } else {
      body = Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final f in _asked(link, ask))
              OrvSwitchRow(
                key: Key('allow-${f.card}-${f.field}'),
                label: '${nameOf(f.card)}: ${_fieldLabel[f.field] ?? f.field}',
                value: _allow.contains('${f.card}|${f.field}'),
                onChanged: (v) =>
                    setState(() => v ? _allow.add('${f.card}|${f.field}') : _allow.remove('${f.card}|${f.field}')),
              ),
            const SizedBox(height: 10),
            Text('SHOW FOR', style: OrvText.label(l)),
            const SizedBox(height: 6),
            Segmented<int>(
              value: _minutes,
              expand: true,
              options: const [(2, '2 min', null), (5, '5 min', null), (15, '15 min', null)],
              onChanged: (v) => setState(() => _minutes = v),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OrvButton(
                    key: const Key('ask-no'),
                    label: 'Don’t allow',
                    onPressed: _busy ? null : () => _answer(false),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OrvButton(
                    key: const Key('ask-yes'),
                    label: 'Allow',
                    variant: ButtonVariant.primary,
                    loading: _busy,
                    onPressed: _allow.isEmpty ? null : () => _answer(true),
                  ),
                ),
              ],
            ),
          ],
        ),
      );
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHead(
          title: 'Someone asks to see card details',
          subtitle: ask == null ? null : '${ask['browser']}${ask['place'] != null ? ', ${ask['place']}' : ''}',
        ),
        Flexible(child: SingleChildScrollView(child: body)),
      ],
    );
  }
}
