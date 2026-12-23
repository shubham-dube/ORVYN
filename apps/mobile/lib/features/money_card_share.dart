import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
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
import 'money_import.dart' show SubTop;
import 'money_kit.dart';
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
                        await openShare(context, _chosen.toList());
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

const _networkName = {'visa': 'Visa', 'mastercard': 'Mastercard', 'rupay': 'RuPay', 'amex': 'Amex', 'diners': 'Diners'};

/// The network from the number's first digits, when the account doesn't say.
String? networkOf(String? number) {
  final d = (number ?? '').replaceAll(RegExp(r'\D'), '');
  if (d.isEmpty) return null;
  if (d.startsWith('4')) return 'visa';
  if (RegExp(r'^(5[1-5]|2[2-7])').hasMatch(d)) return 'mastercard';
  if (RegExp(r'^3[47]').hasMatch(d)) return 'amex';
  if (RegExp(r'^(60|65|81|82|508)').hasMatch(d)) return 'rupay';
  if (RegExp(r'^3[068]').hasMatch(d)) return 'diners';
  return null;
}

Color cardColour(AccountItem a) => faceColour(a.institution, 0, borrowed: a.holder != null);

String _clock(BuildContext context, String iso) {
  final t = DateTime.parse(iso).toLocal();
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '$h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
}

/// The small card in a row: the bank's colour in credit-card proportions.
class MiniCard extends StatelessWidget {
  const MiniCard({super.key, required this.colour, this.width = 76});
  final Color colour;
  final double width;
  @override
  Widget build(BuildContext context) => Container(
    width: width,
    height: width / 1.55,
    decoration: BoxDecoration(
      color: colour,
      borderRadius: BorderRadius.circular(width * 0.12),
      boxShadow: const [BoxShadow(color: Color(0x2417171A), blurRadius: 10, offset: Offset(0, 4))],
    ),
  );
}

/// A boxed text field with its label over it, as the boards draw them.
class _BoxField extends StatelessWidget {
  const _BoxField({
    required this.label,
    required this.controller,
    this.fieldKey,
    this.hint,
    this.type,
    this.secret = false,
    this.onChanged,
    this.error,
    this.trailing,
    this.formatters,
  });
  final List<TextInputFormatter>? formatters;
  final String label;
  final TextEditingController controller;
  final Key? fieldKey;
  final String? hint;
  final TextInputType? type;
  final bool secret;
  final ValueChanged<String>? onChanged;
  final String? error;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final field = Semantics(
      label: label,
      textField: true,
      child: TextField(
        key: fieldKey,
        controller: controller,
        keyboardType: type,
        obscureText: secret,
        autocorrect: false,
        enableSuggestions: false,
        onChanged: onChanged,
        inputFormatters: formatters,
        style: OrvText.body(l).copyWith(fontSize: 17, fontWeight: FontWeight.w500),
        decoration: mField(l, hint: hint, error: error),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        mLabel(l, label),
        if (trailing == null)
          field
        else
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: field),
              const SizedBox(width: 10),
              trailing!,
            ],
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ unlock (board PUnlock)

/// The Vault's fingerprint or its password, every time: an open Vault isn't enough to show card details.
class VaultCheck extends ConsumerStatefulWidget {
  const VaultCheck({super.key, required this.why, required this.onOpen, this.title = 'Unlock card details'});

  /// what opens and for how long ("ORVYN opens only ICICI Coral, for 30 seconds.")
  final String why;
  final String title;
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
    if (_pass.text.isEmpty || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(vaultProvider.notifier).unlockWith(_pass.text);
      unawaited(HapticFeedback.lightImpact());
      widget.onOpen();
    } catch (_) {
      unawaited(HapticFeedback.heavyImpact());
      if (mounted) setState(() => _error = 'That isn’t your Vault password.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _finger() async {
    if (await ref.read(vaultProvider.notifier).unlockWithFingerprint()) {
      unawaited(HapticFeedback.lightImpact());
      widget.onOpen();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = ref.watch(vaultProvider);
    if (v.status == VaultStatus.none) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(22, 8, 22, 22),
        child: Column(
          children: [
            const Tile(soft: 'neutral', icon: LucideIcons.lock, size: 64),
            const SizedBox(height: 14),
            Text(
              'Set up your Vault first',
              style: OrvText.title(l).copyWith(fontSize: 21, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 6),
            Text(
              'Card details are kept there, encrypted on this phone.',
              textAlign: TextAlign.center,
              style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(22, 8, 22, 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Center(
            child: Semantics(
              button: v.fingerprint,
              label: v.fingerprint ? 'Use fingerprint' : null,
              child: Press(
                key: v.fingerprint ? const Key('vault-check-finger') : null,
                radius: 22,
                onTap: v.fingerprint ? _finger : () {},
                child: Container(
                  width: 84,
                  height: 84,
                  decoration: BoxDecoration(color: l.c.accentSoft, borderRadius: BorderRadius.circular(22)),
                  child: Icon(
                    v.fingerprint ? LucideIcons.fingerprint : LucideIcons.lockKeyhole,
                    size: 44,
                    color: l.c.accentInk,
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            widget.title,
            textAlign: TextAlign.center,
            style: OrvText.title(l).copyWith(fontSize: 23, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Text(
            '${v.fingerprint ? 'Touch the sensor. ' : ''}${widget.why}',
            textAlign: TextAlign.center,
            style: OrvText.small(l).copyWith(fontSize: 15.5, height: 1.45),
          ),
          if (v.fingerprint) ...[
            const SizedBox(height: 22),
            Row(
              children: [
                Expanded(child: Divider(color: l.c.line, height: 1)),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Text('or', style: OrvText.small(l).copyWith(fontSize: 15)),
                ),
                Expanded(child: Divider(color: l.c.line, height: 1)),
              ],
            ),
          ],
          const SizedBox(height: 6),
          _BoxField(
            label: 'Vault password',
            fieldKey: const Key('vault-check-pass'),
            controller: _pass,
            hint: 'Your Vault password',
            secret: true,
            error: _error,
            onChanged: (_) {
              if (_error != null) setState(() => _error = null);
            },
            trailing: SizedBox(
              width: 96,
              child: MButton('Open', tone: 'primary', height: 56, busy: _busy, onTap: _password),
            ),
          ),
          const SizedBox(height: 14),
          Text(
            'Screenshots are blocked while details show. A copied number is cleared in 30 seconds.',
            textAlign: TextAlign.center,
            style: OrvText.small(l).copyWith(fontSize: 14, height: 1.45),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ one card's details

/// One card's details: unlocked each time, no screenshots, hidden again after 30 seconds.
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

    Widget row(String key, String label, bool secret, bool first) {
      final v = f[key] ?? '';
      if (v.isEmpty) return const SizedBox.shrink();
      final hidden = secret && !_shown.contains(key);
      return Container(
        constraints: const BoxConstraints(minHeight: 56),
        decoration: BoxDecoration(
          border: first ? null : Border(top: BorderSide(color: l.c.line)),
        ),
        child: Row(
          children: [
            SizedBox(width: 92, child: Text(label, style: OrvText.small(l).copyWith(fontSize: 15))),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 140),
                child: Text(
                  hidden ? '•' * (v.length < 12 ? v.length : 12) : (key == 'number' ? groupNumber(v) : v),
                  key: ValueKey(hidden),
                  style: OrvText.body(l).copyWith(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
            if (secret)
              TextButton(
                onPressed: () {
                  HapticFeedback.selectionClick();
                  setState(() => _shown.contains(key) ? _shown.remove(key) : _shown.add(key));
                },
                child: Text(hidden ? 'Show' : 'Hide'),
              ),
            Semantics(
              button: true,
              label: 'Copy $label',
              excludeSemantics: true,
              child: Press(
                radius: 12,
                onTap: () async {
                  await ref.read(vaultProvider.notifier).copySecret(v);
                  unawaited(HapticFeedback.lightImpact());
                  if (context.mounted) Toaster.of(context).show('$label copied', body: 'The clipboard clears itself.');
                },
                child: Container(
                  width: 44,
                  height: 40,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: l.c.lineStrong),
                  ),
                  child: Icon(LucideIcons.copy, size: 17, color: l.c.text),
                ),
              ),
            ),
          ],
        ),
      );
    }

    final Widget body;
    if (!_open) {
      body = VaultCheck(
        why: 'ORVYN opens only ${a.name}, for $openSeconds seconds.',
        onOpen: () {
          setState(() => _open = true);
          if (item != null) _count();
        },
      );
    } else if (_editing || item == null) {
      body = CardDetailsForm(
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
      );
    } else {
      body = Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(child: Text('Hides in', style: OrvText.small(l).copyWith(fontSize: 15))),
                Text(
                  '0:${_left.toString().padLeft(2, '0')}',
                  style: OrvText.body(
                    l,
                  ).copyWith(fontWeight: FontWeight.w600, fontFeatures: const [FontFeature.tabularFigures()]),
                ),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: TweenAnimationBuilder<double>(
                tween: Tween(end: _left / openSeconds),
                duration: const Duration(milliseconds: 950),
                builder: (_, v, _) => LinearProgressIndicator(
                  value: v.clamp(0, 1),
                  minHeight: 5,
                  backgroundColor: l.c.sunken,
                  color: l.c.accentFill,
                ),
              ),
            ),
            const SizedBox(height: 14),
            row('holder', 'Name', false, true),
            row('number', 'Number', true, false),
            row('expiry', 'Valid till', false, false),
            row('cvv', 'CVV', true, false),
            row('pin', 'PIN', true, false),
            const SizedBox(height: 10),
            Row(
              children: [
                for (final (i, side) in ['front', 'back'].indexed) ...[
                  if (i > 0) const SizedBox(width: 10),
                  Expanded(
                    child: AspectRatio(
                      aspectRatio: 1.586,
                      child: switch (photoOf(item, side)) {
                        final p? => ClipRRect(
                          borderRadius: BorderRadius.circular(12),
                          child: Image.memory(
                            base64Decode(p['data'] as String),
                            fit: BoxFit.cover,
                            semanticLabel: '${side == 'front' ? 'Front' : 'Back'} of ${a.name}',
                            errorBuilder: (_, _, _) => Center(child: Text('Can’t be shown', style: OrvText.small(l))),
                          ),
                        ),
                        null => Container(
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(12)),
                          child: Text(
                            'No ${side == 'front' ? 'front' : 'back'} photo',
                            style: OrvText.small(l).copyWith(fontSize: 13.5),
                          ),
                        ),
                      },
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 14),
            MButton(
              'Change details',
              icon: LucideIcons.pencil,
              height: 50,
              onTap: () {
                _tick?.cancel();
                setState(() => _editing = true);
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
        if (_open)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
            child: Text(
              _editing || item == null ? (item == null ? 'Add card details' : 'Change details') : a.name,
              style: OrvText.title(l).copyWith(fontSize: 21, fontWeight: FontWeight.w600),
            ),
          ),
        Flexible(child: SingleChildScrollView(child: body)),
      ],
    );
  }
}

// ------------------------------------------------------------------ the card's details (board PAddCard)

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
    unawaited(HapticFeedback.lightImpact());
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
    final digits = _c['number']!.text.replaceAll(RegExp(r'\D'), '');
    final net = networkOf(digits) ?? widget.account.data['network'] as String?;
    Widget small(String k, String label, {String? hint, bool secret = false}) => Expanded(
      child: _BoxField(
        label: label,
        fieldKey: Key('card-$k'),
        controller: _c[k]!,
        hint: hint,
        type: k == 'expiry' ? TextInputType.datetime : TextInputType.number,
        secret: secret,
      ),
    );
    Widget photo(String side) {
      final p = _photos.where((x) => x['side'] == side).firstOrNull;
      final name = side == 'front' ? 'Front' : 'Back';
      return Expanded(
        child: Column(
          children: [
            Semantics(
              button: true,
              label: 'Take the $side photo',
              excludeSemantics: true,
              child: Press(
                radius: 14,
                onTap: () => _pick(side, true),
                child: Dashed(
                  child: SizedBox(
                    height: 104,
                    child: p != null
                        ? Stack(
                            fit: StackFit.expand,
                            children: [
                              Padding(
                                padding: const EdgeInsets.all(4),
                                child: ClipRRect(
                                  borderRadius: BorderRadius.circular(11),
                                  child: Image.memory(
                                    base64Decode(p['data'] as String),
                                    fit: BoxFit.cover,
                                    errorBuilder: (_, _, _) => const SizedBox.shrink(),
                                  ),
                                ),
                              ),
                            ],
                          )
                        : Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Icon(LucideIcons.camera, size: 22, color: l.c.text2),
                              const SizedBox(height: 8),
                              Text('$name photo', style: OrvText.body(l).copyWith(fontSize: 15, color: l.c.text2)),
                            ],
                          ),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 4),
            Semantics(
              button: true,
              label: 'Choose the $side photo',
              excludeSemantics: true,
              child: TextButton(
                onPressed: () => _pick(side, false),
                child: Text(
                  p != null ? '$name photo ✓' : 'Or choose one',
                  style: OrvText.small(l).copyWith(color: p != null ? l.c.success : l.accent),
                ),
              ),
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('The card', style: OrvText.body(l).copyWith(fontSize: 17, fontWeight: FontWeight.w600)),
          _BoxField(
            label: 'Card number',
            fieldKey: const Key('card-number'),
            controller: _c['number']!,
            type: TextInputType.number,
            formatters: const [_GroupFours()],
            hint: '0000 0000 0000 0000',
            onChanged: (_) => setState(() {}),
          ),
          if (digits.length >= 12)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                '${net != null ? '${_networkName[net] ?? net} card. ' : ''}Only ··${_last4(digits)} leaves the Vault.',
                style: OrvText.small(l).copyWith(color: l.c.success, fontSize: 14.5),
              ),
            ),
          _BoxField(
            label: 'Name on card',
            fieldKey: const Key('card-holder'),
            controller: _c['holder']!,
            hint: 'As printed',
            type: TextInputType.name,
          ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              small('expiry', 'Valid till', hint: 'MM/YY'),
              const SizedBox(width: 10),
              small('cvv', 'CVV', hint: '•••', secret: true),
              const SizedBox(width: 10),
              small('pin', 'PIN', hint: 'optional', secret: true),
            ],
          ),
          const SizedBox(height: 14),
          Row(children: [photo('front'), const SizedBox(width: 10), photo('back')]),
          const SizedBox(height: 10),
          MButton(
            'Save card',
            key: const Key('card-save'),
            tone: 'primary',
            height: 56,
            busy: _busy,
            onTap: () async {
              setState(() => _busy = true);
              try {
                await widget.onSaved({
                  'kind': 'card',
                  'title': widget.item?.title.isNotEmpty == true ? widget.item!.title : widget.account.name,
                  'fields': {
                    for (final e in _c.entries)
                      if (e.value.text.trim().isNotEmpty)
                        e.key: e.key == 'number' ? e.value.text.replaceAll(' ', '') : e.value.text.trim(),
                  },
                  'notes': widget.item?.notes ?? '',
                  'attachments': _photos,
                });
              } finally {
                if (mounted) setState(() => _busy = false);
              }
            },
          ),
          const SizedBox(height: 10),
          Text(
            'Number, CVV, PIN and photos go to your Vault. The PIN is never shared.',
            textAlign: TextAlign.center,
            style: OrvText.small(l).copyWith(fontSize: 14, height: 1.45),
          ),
          TextButton(onPressed: widget.onCancel, child: const Text('Cancel')),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ share (board PShare)

/// Share one card or several: pick what goes, then a secure link or a WhatsApp message.
Future<void> openShare(BuildContext context, List<String> ids) =>
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ShareScreen(ids: ids)));

const _shareIcon = {
  'name': LucideIcons.user,
  'number': LucideIcons.hash,
  'expiry': LucideIcons.calendar,
  'cvv': LucideIcons.shieldAlert,
  'front': LucideIcons.image,
  'back': LucideIcons.image,
};
const _shareSub = {'cvv': 'Only if they must pay online', 'back': 'Shows the CVV too'};
const _shareShort = {
  'name': 'Name on card',
  'number': 'Number',
  'expiry': 'Valid till',
  'cvv': 'CVV',
  'front': 'Front photo',
  'back': 'Back photo',
};

class ShareScreen extends ConsumerStatefulWidget {
  const ShareScreen({super.key, required this.ids});
  final List<String> ids;
  @override
  ConsumerState<ShareScreen> createState() => _ShareScreenState();
}

class _ShareScreenState extends ConsumerState<ShareScreen> {
  bool _open = false;
  bool _link = true;
  final _pick = Map<String, bool>.of(shareDefault);
  late final CardNative _native = ref.read(cardNativeProvider);

  @override
  void initState() {
    super.initState();
    unawaited(_native.secure(true));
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

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cards = _cards();
    final title = cards.length == 1 ? 'Share ${cards.first.$1.name}' : 'Share ${cards.length} cards';
    final risky = shareRisky.where((k) => _pick[k] == true).toList();
    final missing = cards.where((c) => c.$2 == null).map((c) => c.$1.name).toList();
    final on = shareParts.where((k) => _pick[k] == true).length;
    final names = cards.map((c) => c.$1.name).toList();
    final listed = names.length <= 1
        ? names.join()
        : '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}';
    final bottom = MediaQuery.paddingOf(context).bottom;

    Widget howOption(bool link) {
      final chosen = _link == link;
      return Semantics(
        button: true,
        selected: chosen,
        label: link ? 'Secure link' : 'WhatsApp message',
        excludeSemantics: true,
        child: Press(
          radius: 16,
          onTap: () {
            HapticFeedback.selectionClick();
            setState(() => _link = link);
          },
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            margin: const EdgeInsets.only(top: 10),
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            decoration: BoxDecoration(
              color: chosen ? l.c.accentSoft : l.c.surface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: chosen ? l.c.accentFill : l.c.line, width: chosen ? 1.5 : 1),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Icon(
                    link ? LucideIcons.link : LucideIcons.messageCircle,
                    size: 20,
                    color: chosen ? l.c.accentInk : l.c.text2,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(
                            link ? 'Secure link' : 'WhatsApp message',
                            style: OrvText.body(l).copyWith(fontSize: 16.5, fontWeight: FontWeight.w600),
                          ),
                          if (link) ...[const SizedBox(width: 8), const MPill('Safer', tone: 'success')],
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        link
                            ? 'Opens only with a password and your OK on your phone. Ends by itself. Nothing stays in '
                                  'their chat.'
                            : 'Photos and text in the chat, ready to send. It stays there and in its backups.',
                        style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(title),
          Expanded(
            child: !_open
                ? ListView(
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
                    children: [
                      Panel(
                        padding: const EdgeInsets.only(top: 22),
                        child: VaultCheck(
                          why:
                              'ORVYN opens ${cards.length == 1 ? 'only ${cards.first.$1.name}' : 'these ${cards.length} cards'} to share them.',
                          onOpen: () => setState(() => _open = true),
                        ),
                      ),
                    ],
                  )
                : ListView(
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
                    children: [
                      Panel(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Wrap(
                                    spacing: 10,
                                    runSpacing: 10,
                                    children: [for (final (a, _) in cards.take(4)) MiniCard(colour: cardColour(a))],
                                  ),
                                ),
                                SizedBox(
                                  width: 96,
                                  child: MButton('Change', height: 42, onTap: () => Navigator.of(context).maybePop()),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Text(listed, style: OrvText.small(l).copyWith(fontSize: 14.5)),
                            if (missing.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Text(
                                'No details kept for ${missing.join(', ')}: add them on the card first.',
                                style: OrvText.small(l).copyWith(color: l.c.warning, fontSize: 14.5),
                              ),
                            ],
                          ],
                        ),
                      ),
                      Panel(
                        title: 'What they get',
                        aside: Text(
                          '$on detail${on == 1 ? '' : 's'}${cards.length > 1 ? ' of each card' : ''}',
                          style: OrvText.small(l).copyWith(fontSize: 14.5),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            for (final k in ['name', 'number', 'expiry', 'cvv', 'front', 'back'])
                              Container(
                                key: Key('share-$k'),
                                padding: const EdgeInsets.symmetric(vertical: 8),
                                decoration: BoxDecoration(
                                  border: Border(top: BorderSide(color: l.c.line)),
                                ),
                                child: Row(
                                  children: [
                                    Tile(soft: 'neutral', icon: _shareIcon[k], size: 38),
                                    const SizedBox(width: 14),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(_shareShort[k]!, style: OrvText.body(l).copyWith(fontSize: 16.5)),
                                          if (_shareSub[k] case final sub?)
                                            Text(sub, style: OrvText.small(l).copyWith(fontSize: 13.5)),
                                        ],
                                      ),
                                    ),
                                    Switch(
                                      value: _pick[k] == true,
                                      onChanged: (v) {
                                        HapticFeedback.selectionClick();
                                        setState(() => _pick[k] = v);
                                      },
                                    ),
                                  ],
                                ),
                              ),
                            Container(
                              padding: const EdgeInsets.symmetric(vertical: 12),
                              decoration: BoxDecoration(
                                border: Border(top: BorderSide(color: l.c.line)),
                              ),
                              child: Row(
                                children: [
                                  const Tile(soft: 'neutral', icon: LucideIcons.lock, size: 38),
                                  const SizedBox(width: 14),
                                  Expanded(
                                    child: Text(
                                      'PIN is never shared. Not even by link.',
                                      style: OrvText.small(l).copyWith(fontSize: 14.5),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            AnimatedSize(
                              duration: const Duration(milliseconds: 180),
                              child: risky.isEmpty
                                  ? const SizedBox(width: double.infinity)
                                  : Semantics(
                                      liveRegion: true,
                                      child: Container(
                                        margin: const EdgeInsets.only(top: 4),
                                        padding: const EdgeInsets.all(14),
                                        decoration: BoxDecoration(
                                          color: l.c.warningSoft,
                                          borderRadius: BorderRadius.circular(14),
                                        ),
                                        child: Row(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Icon(LucideIcons.triangleAlert, size: 18, color: l.c.warning),
                                            const SizedBox(width: 10),
                                            Expanded(
                                              child: Text(
                                                'With the ${risky.map((k) => shareLabel[k]).join(' and ')}, anyone who sees '
                                                'it can pay online with the card. Share it only with someone you trust.',
                                                style: OrvText.small(
                                                  l,
                                                ).copyWith(color: l.c.warning, fontSize: 14.5, height: 1.45),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                            ),
                          ],
                        ),
                      ),
                      Panel(
                        title: 'How',
                        child: Column(children: [howOption(true), howOption(false)]),
                      ),
                    ],
                  ),
          ),
          if (_open)
            Container(
              padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 14),
              decoration: BoxDecoration(
                color: l.c.surface,
                border: Border(top: BorderSide(color: l.c.line)),
              ),
              child: MButton(
                _link ? 'Make a secure link' : 'Write the WhatsApp message',
                key: const Key('share-next'),
                icon: _link ? LucideIcons.link : LucideIcons.messageCircle,
                tone: 'primary',
                height: 56,
                onTap: cards.every((c) => c.$2 == null) || on == 0
                    ? null
                    : () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => _link
                              ? SecureLinkScreen(cards: cards, pick: Map.of(_pick))
                              : WhatsAppScreen(cards: cards, pick: Map.of(_pick)),
                        ),
                      ),
              ),
            ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ the WhatsApp message (board PWhatsApp)

class WhatsAppScreen extends ConsumerStatefulWidget {
  const WhatsAppScreen({super.key, required this.cards, required this.pick});
  final List<(AccountItem, OpenItem?)> cards;
  final Map<String, bool> pick;
  @override
  ConsumerState<WhatsAppScreen> createState() => _WhatsAppScreenState();
}

class _WhatsAppScreenState extends ConsumerState<WhatsAppScreen> {
  bool _whatsApp = true;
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

  List<SharePhoto> get _photos => [
    for (final (a, item) in widget.cards)
      for (final side in ['front', 'back'])
        if (widget.pick[side] == true)
          if (photoOf(item, side) case final p?)
            (
              name: '${a.name}-$side.${(p['mime'] as String).split('/').last}',
              bytes: base64Decode(p['data'] as String),
            ),
  ];

  String get _text => cardMessage([
    for (final (a, item) in widget.cards)
      ShareCard(
        title: a.name,
        network: a.data['network'] as String? ?? networkOf(item?.fields['number']),
        holder: item?.fields['holder'],
        number: item?.fields['number'],
        expiry: item?.fields['expiry'],
        cvv: item?.fields['cvv'],
      ),
  ], widget.pick);

  Future<void> _send(bool whatsapp) async {
    unawaited(HapticFeedback.mediumImpact());
    final ok = await _native.share(text: _text, photos: _photos, whatsapp: whatsapp);
    if (!mounted) return;
    if (!ok) {
      Toaster.of(context).show('It couldn’t be shared', tone: ToastTone.danger);
      return;
    }
    Toaster.of(context).show(
      whatsapp ? 'Opened in WhatsApp' : 'Shared',
      body: 'The photo copies are deleted from this phone after 10 minutes.',
      tone: ToastTone.success,
    );
    final nav = Navigator.of(context);
    nav.pop();
    if (nav.canPop()) nav.pop();
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: _text));
    Timer(const Duration(seconds: 60), () => Clipboard.setData(const ClipboardData(text: '')));
    unawaited(HapticFeedback.lightImpact());
    if (mounted) Toaster.of(context).show('Copied', body: 'The clipboard clears itself in a minute.');
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final photos = _photos;
    final text = _text;
    final now = ref.read(clockProvider)();
    final bottom = MediaQuery.paddingOf(context).bottom;
    final fronts = photos.where((p) => p.name.contains('-front.')).length;
    final what = [
      if (photos.isNotEmpty)
        '${photos.length} ${fronts == photos.length ? 'front ' : ''}photo${photos.length == 1 ? '' : 's'}',
      'the text',
    ].join(' and ');
    Widget where(String key, IconData icon, String title, String sub, VoidCallback onTap, {bool first = false}) => MRow(
      key: Key(key),
      first: first,
      tile: Tile(soft: key == 'share-whatsapp-row' ? 'success' : 'neutral', icon: icon, size: 38),
      title: title,
      sub: sub,
      trailing: Icon(LucideIcons.chevronRight, size: 18, color: l.c.text3),
      onTap: onTap,
    );
    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(
            'WhatsApp message',
            aside: TextButton(
              onPressed: () => Navigator.of(context).maybePop(),
              child: Text('Edit', style: OrvText.body(l).copyWith(color: l.c.text2, fontSize: 16)),
            ),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
              children: [
                Panel(
                  title: 'What they will see',
                  sub: '${what[0].toUpperCase()}${what.substring(1)}, in one message',
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(18)),
                    child: Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: l.dark ? const Color(0xFF1F3A2A) : const Color(0xFFD9F2D0),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (photos.isNotEmpty) ...[
                            Row(
                              children: [
                                for (final (i, p) in photos.take(3).indexed) ...[
                                  if (i > 0) const SizedBox(width: 4),
                                  Expanded(
                                    child: AspectRatio(
                                      aspectRatio: 1.6,
                                      child: ClipRRect(
                                        borderRadius: BorderRadius.circular(8),
                                        child: Image.memory(
                                          p.bytes,
                                          fit: BoxFit.cover,
                                          semanticLabel: p.name,
                                          errorBuilder: (_, _, _) => Container(color: l.c.line),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                                for (var k = photos.length; k < 3; k++) ...[
                                  const SizedBox(width: 4),
                                  const Expanded(child: SizedBox()),
                                ],
                              ],
                            ),
                            const SizedBox(height: 10),
                          ],
                          Text(
                            text,
                            key: const Key('share-text'),
                            style: OrvText.body(
                              l,
                            ).copyWith(fontSize: 15.5, height: 1.4, color: const Color(0xFF17171A)),
                          ),
                          Align(
                            alignment: Alignment.centerRight,
                            child: Text(
                              '${now.hour % 12 == 0 ? 12 : now.hour % 12}:${now.minute.toString().padLeft(2, '0')} ${now.hour < 12 ? 'am' : 'pm'}',
                              style: OrvText.small(l).copyWith(fontSize: 12, color: const Color(0xFF5F5E5A)),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                Container(
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: l.c.warningSoft, borderRadius: BorderRadius.circular(16)),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(LucideIcons.triangleAlert, size: 18, color: l.c.warning),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'This stays in the chat and its backups. For a one-time need, a secure link is safer.',
                          style: OrvText.small(l).copyWith(color: l.c.warning, fontSize: 14.5, height: 1.45),
                        ),
                      ),
                    ],
                  ),
                ),
                Panel(
                  title: 'Where it goes',
                  child: Column(
                    children: [
                      if (_whatsApp)
                        where(
                          'share-whatsapp-row',
                          LucideIcons.messageCircle,
                          'WhatsApp',
                          'Opens with the photos and text ready. You pick the chat.',
                          () => _send(true),
                          first: true,
                        ),
                      where(
                        'share-app',
                        LucideIcons.share2,
                        'Another app',
                        'Signal, Telegram, Messages',
                        () => _send(false),
                        first: !_whatsApp,
                      ),
                      where(
                        'share-copy',
                        LucideIcons.copy,
                        'Copy the text only',
                        'Cleared from the clipboard in 60 seconds',
                        _copy,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Container(
            padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 10),
            decoration: BoxDecoration(
              color: l.c.surface,
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                MButton(
                  _whatsApp ? 'Open WhatsApp' : 'Share',
                  key: const Key('share-whatsapp'),
                  icon: LucideIcons.send,
                  tone: 'primary',
                  height: 56,
                  onTap: () => _send(_whatsApp),
                ),
                const SizedBox(height: 8),
                Text(
                  'The photo copies are deleted from this phone after 10 minutes.',
                  textAlign: TextAlign.center,
                  style: OrvText.small(l).copyWith(fontSize: 13.5),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ the secure link (board PLink)

const _ends = {'15m': '15 min', '1h': '1 hour', '1d': '1 day'};

/// The secure link: sealed on the phone with a password; the key stays in the link's # part.
class SecureLinkScreen extends ConsumerStatefulWidget {
  const SecureLinkScreen({super.key, required this.cards, required this.pick});
  final List<(AccountItem, OpenItem?)> cards;
  final Map<String, bool> pick;
  @override
  ConsumerState<SecureLinkScreen> createState() => _SecureLinkScreenState();
}

class _SecureLinkScreenState extends ConsumerState<SecureLinkScreen> {
  String _endsAfter = '1h';
  int _view = 2;
  final _who = TextEditingController();
  late final _words = TextEditingController(text: linkWords());
  bool _busy = false;
  ({String url, String password, String who, String endsAt})? _made;

  @override
  void dispose() {
    _who.dispose();
    _words.dispose();
    super.dispose();
  }

  Future<void> _make() async {
    final words = _words.text.trim();
    final cards = widget.cards.where((c) => c.$2 != null).toList();
    if (cards.isEmpty || words.isEmpty || _busy) return;
    setState(() => _busy = true);
    unawaited(HapticFeedback.mediumImpact());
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
      final r = await api.post<dynamic>('/vault/links', {
        'id': id,
        'salt': sealed.salt,
        'kdf': {'ops': sealed.kdf.ops, 'memKiB': sealed.kdf.memKiB},
        'check': sealed.check,
        'ends': _endsAfter,
        'viewMinutes': _view,
        'cardIds': [for (final c in cards) c.$1.id],
        'label': _who.text.trim(),
        'parts': [for (final p in sealed.parts.where((p) => !photos.contains(p))) part(p)],
      });
      for (final p in photos) {
        await api.post<dynamic>('/vault/links/$id/parts', {
          'parts': [part(p)],
        });
      }
      final ends = r is Map && r['endsAt'] is String
          ? r['endsAt'] as String
          : ref
                .read(clockProvider)()
                .add(switch (_endsAfter) {
                  '15m' => const Duration(minutes: 15),
                  '1d' => const Duration(days: 1),
                  _ => const Duration(hours: 1),
                })
                .toUtc()
                .toIso8601String();
      unawaited(HapticFeedback.lightImpact());
      if (mounted) {
        setState(
          () => _made = (
            url: '${Config.webUrl}/l/$id#${sealed.linkKey}',
            password: words,
            who: _who.text.trim(),
            endsAt: ends,
          ),
        );
      }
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
    final n = widget.cards.length;
    final who = _who.text.trim().isEmpty ? 'They' : _who.text.trim();
    final whoLow = _who.text.trim().isEmpty ? 'they' : _who.text.trim();
    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          const SubTop('Secure link'),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(context).bottom + 30),
              children: [
                if (made == null) ...[
                  Panel(
                    title: 'Secure link',
                    sub:
                        '${n == 1 ? widget.cards.first.$1.name : '$n cards'}. $who need${who == 'They' ? '' : 's'} the link, '
                        'the password and your OK.',
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _BoxField(
                          label: 'Who is it for',
                          controller: _who,
                          hint: 'A name, for you',
                          type: TextInputType.name,
                          onChanged: (_) => setState(() {}),
                        ),
                        mLabel(l, 'Link ends after'),
                        MSegment<String>(
                          value: _endsAfter,
                          options: [for (final e in _ends.entries) (e.key, e.value)],
                          onChanged: (v) => setState(() => _endsAfter = v),
                        ),
                        mLabel(l, 'Each time you allow, it shows for'),
                        MSegment<int>(
                          value: _view,
                          options: const [(2, '2 min'), (5, '5 min'), (15, '15 min')],
                          onChanged: (v) => setState(() => _view = v),
                        ),
                        _BoxField(
                          label: 'Password',
                          fieldKey: const Key('link-words'),
                          controller: _words,
                          trailing: Semantics(
                            button: true,
                            label: 'Make another password',
                            excludeSemantics: true,
                            child: Press(
                              radius: 16,
                              onTap: () {
                                HapticFeedback.selectionClick();
                                setState(() => _words.text = linkWords());
                              },
                              child: Container(
                                width: 58,
                                height: 58,
                                decoration: BoxDecoration(
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(color: l.c.lineStrong),
                                ),
                                child: Icon(LucideIcons.refreshCw, size: 20, color: l.c.text),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text('Made for you. You can type your own.', style: OrvText.small(l).copyWith(fontSize: 14.5)),
                      ],
                    ),
                  ),
                  Panel(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Tile(soft: 'accent', icon: LucideIcons.smartphone, size: 46),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'You approve every view',
                                style: OrvText.body(l).copyWith(fontSize: 16.5, fontWeight: FontWeight.w600),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                'When $whoLow ask${whoLow == 'they' ? '' : 's'}, this phone asks you, with your fingerprint. '
                                'You see what is asked for and can say no to any part.',
                                style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  MButton(
                    'Make the link',
                    key: const Key('link-make'),
                    icon: LucideIcons.link,
                    tone: 'primary',
                    height: 58,
                    busy: _busy,
                    onTap: _make,
                  ),
                ] else
                  Panel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const SizedBox(height: 6),
                        const Center(
                          child: Tile(soft: 'success', icon: LucideIcons.link, size: 60),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          made.who.isEmpty ? 'Link ready' : 'Link ready for ${made.who}',
                          textAlign: TextAlign.center,
                          style: OrvText.title(l).copyWith(fontSize: 24, fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Ends ${_clock(context, made.endsAt)}. Each view lasts $_view minutes.',
                          textAlign: TextAlign.center,
                          style: OrvText.small(l).copyWith(fontSize: 15),
                        ),
                        mLabel(l, 'Link'),
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(14)),
                          child: SelectableText(
                            made.url,
                            key: const Key('link-url'),
                            style: OrvText.small(l).copyWith(fontSize: 13.5, color: l.c.text),
                          ),
                        ),
                        mLabel(l, 'Password'),
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(14)),
                          child: SelectableText(
                            made.password,
                            key: const Key('link-password'),
                            style: OrvText.body(l).copyWith(fontSize: 17, fontWeight: FontWeight.w600),
                          ),
                        ),
                        const SizedBox(height: 10),
                        Text(
                          'Send the link and the password apart: say the password, or use another app. Each time '
                          '${made.who.isEmpty ? 'they ask' : '${made.who} asks'}, your phone asks you.',
                          style: OrvText.small(l).copyWith(fontSize: 14.5, height: 1.45),
                        ),
                        const SizedBox(height: 14),
                        MButton(
                          'Share the link',
                          icon: LucideIcons.share2,
                          tone: 'primary',
                          height: 54,
                          onTap: () => ref.read(cardNativeProvider).share(text: made.url),
                        ),
                        const SizedBox(height: 10),
                        MButton(
                          'Copy the password',
                          icon: LucideIcons.copy,
                          height: 50,
                          onTap: () async {
                            await Clipboard.setData(ClipboardData(text: made.password));
                            Timer(const Duration(seconds: 60), () => Clipboard.setData(const ClipboardData(text: '')));
                            unawaited(HapticFeedback.lightImpact());
                            if (context.mounted) {
                              Toaster.of(
                                context,
                              ).show('Password copied', body: 'The clipboard clears itself in a minute.');
                            }
                          },
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ shared links (board PLinks)

const _fieldWord = {
  'name': 'name',
  'number': 'number',
  'expiry': 'valid till',
  'cvv': 'CVV',
  'front': 'front photo',
  'back': 'back photo',
};

String _fields(Iterable<String> fs) {
  final w = [for (final f in fs) _fieldWord[f] ?? f];
  if (w.isEmpty) return '';
  final s = w.join(', ');
  return '${s[0].toUpperCase()}${s.substring(1)}';
}

Future<void> openSharedLinks(BuildContext context) => Navigator.of(context).push(
  MaterialPageRoute<void>(
    builder: (ctx) => Scaffold(
      backgroundColor: ctx.orv.c.bg,
      body: Column(
        children: [
          const SubTop('Shared links'),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, MediaQuery.paddingOf(ctx).bottom + 40),
              children: const [SharedLinks()],
            ),
          ),
        ],
      ),
    ),
  ),
);

/// Links shared so far: the live ones with what happened, then the ended ones.
class SharedLinks extends ConsumerStatefulWidget {
  const SharedLinks({super.key});
  @override
  ConsumerState<SharedLinks> createState() => _SharedLinksState();
}

class _SharedLinksState extends ConsumerState<SharedLinks> {
  List<J>? _links;
  Timer? _poll;
  final _busy = <String>{};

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

  Future<void> _do(String id, String what) async {
    if (_busy.contains(id)) return;
    setState(() => _busy.add(id));
    unawaited(HapticFeedback.mediumImpact());
    final toaster = Toaster.of(context);
    try {
      await ref.read(apiProvider).post<dynamic>('/vault/links/$id/$what');
      toaster.show(
        what == 'end' ? 'Link ended' : 'An hour longer',
        body: what == 'end' ? 'Its sealed details are deleted.' : null,
        tone: ToastTone.success,
      );
    } catch (e) {
      toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
    }
    if (mounted) setState(() => _busy.remove(id));
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final links = _links;
    if (links == null) {
      return const Padding(
        padding: EdgeInsets.all(30),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    if (links.isEmpty) {
      return Panel(
        child: Text(
          'No links yet. Share a card and choose a secure link: it shows here while it is open.',
          style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
        ),
      );
    }
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final now = ref.read(clockProvider)();
    String nameOf(Object? id) => accounts.where((a) => a.id == id).firstOrNull?.name ?? 'A card';
    String forWho(J link) => (link['label'] as String? ?? '').isEmpty ? 'Them' : link['label'] as String;
    final open = links.where((x) => x['state'] == 'open').toList();
    final ended = links.where((x) => x['state'] != 'open').toList();

    Widget event(IconData icon, String title, String sub, String at, {String tone = 'neutral', Widget? action}) =>
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Tile(soft: tone, icon: icon, size: 40),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Text(
                            title,
                            style: OrvText.body(l).copyWith(fontSize: 16, fontWeight: FontWeight.w600),
                          ),
                        ),
                        Text(at, style: OrvText.small(l).copyWith(fontSize: 14)),
                      ],
                    ),
                    if (sub.isNotEmpty) Text(sub, style: OrvText.small(l).copyWith(fontSize: 14.5)),
                    if (action != null) Padding(padding: const EdgeInsets.only(top: 8), child: action),
                  ],
                ),
              ),
            ],
          ),
        );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final link in open) ...[
          () {
            final made = DateTime.parse(link['createdAt'] as String);
            final ends = DateTime.parse(link['endsAt'] as String);
            final total = ends.difference(made).inSeconds.clamp(1, 1 << 30);
            final left = ends.difference(now).inSeconds.clamp(0, total);
            final mins = (left / 60).ceil();
            final id = link['id'] as String;
            return Panel(
              title: 'For ${forWho(link)}',
              sub: (link['cardIds'] as List).map(nameOf).join(', '),
              aside: const MPill('Live', tone: 'success'),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Ends at ${_clock(context, link['endsAt'] as String)}',
                          style: OrvText.small(l).copyWith(fontSize: 15),
                        ),
                      ),
                      Text(
                        mins >= 60 ? '${mins ~/ 60} h ${mins % 60} min left' : '$mins min left',
                        style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(3),
                    child: LinearProgressIndicator(
                      value: left / total,
                      minHeight: 6,
                      backgroundColor: l.c.sunken,
                      color: l.c.accentFill,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: MButton(
                          'End now',
                          key: Key('link-end-$id'),
                          icon: LucideIcons.circleStop,
                          height: 50,
                          busy: _busy.contains(id),
                          onTap: () => _do(id, 'end'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: MButton(
                          'An hour longer',
                          icon: LucideIcons.clockPlus,
                          height: 50,
                          onTap: () => _do(id, 'longer'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            );
          }(),
          Panel(
            title: 'What happened',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                event(
                  LucideIcons.link,
                  'You made the link',
                  '${(link['cardIds'] as List).length == 1 ? nameOf((link['cardIds'] as List).first) : '${(link['cardIds'] as List).length} cards'}, ends ${_clock(context, link['endsAt'] as String)}',
                  _clock(context, link['createdAt'] as String),
                ),
                for (final a in [for (final x in link['asks'] as List) x as J].reversed) ...[
                  event(
                    LucideIcons.eye,
                    '${forWho(link)} asked for ${a['cards'] == null ? 'all' : (a['cards'] as List).map(nameOf).join(', ')}',
                    '${a['browser']}${a['place'] != null ? ', near ${a['place']}' : ''}',
                    _clock(context, a['createdAt'] as String),
                    tone: a['state'] == 'asking' ? 'accent' : 'neutral',
                    action: a['state'] == 'asking'
                        ? SizedBox(
                            width: 150,
                            child: MButton(
                              'Review',
                              key: Key('ask-review-${a['id']}'),
                              tone: 'primary',
                              height: 42,
                              onTap: () async {
                                await openAsk(context, a['id'] as String);
                                await _load();
                              },
                            ),
                          )
                        : null,
                  ),
                  if (a['state'] == 'allowed' || a['state'] == 'over')
                    event(
                      LucideIcons.check,
                      'You allowed it',
                      _fields({for (final f in (a['allowed'] as List? ?? const [])) (f as J)['field'] as String}),
                      a['shownUntil'] != null ? _clock(context, a['shownUntil'] as String) : '',
                      tone: 'success',
                    ),
                  if (a['state'] == 'refused') event(LucideIcons.x, 'You said no', 'Nothing was shown', ''),
                  if (a['state'] == 'lapsed') event(LucideIcons.clock, 'Not answered', 'It lapsed after 2 minutes', ''),
                ],
              ],
            ),
          ),
        ],
        if (ended.isNotEmpty)
          Panel(
            title: 'Ended',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (i, link) in ended.indexed)
                  MRow(
                    first: i == 0,
                    tile: const Tile(soft: 'neutral', icon: LucideIcons.unlink, size: 40),
                    title: 'For ${forWho(link)}, ${(link['cardIds'] as List).map(nameOf).join(', ')}',
                    sub: [
                      link['endedBy'] == 'tries'
                          ? 'Closed after 5 wrong passwords'
                          : link['endedBy'] == 'owner'
                          ? 'Ended by you'
                          : 'Ended at its time',
                      () {
                        final seen = (link['asks'] as List)
                            .where((a) => (a as J)['state'] == 'allowed' || a['state'] == 'over')
                            .length;
                        return seen == 0 ? 'Never shown' : (seen == 1 ? 'Seen once' : 'Seen $seen times');
                      }(),
                    ].join('. '),
                  ),
                const SizedBox(height: 10),
                Text(
                  'A link’s encrypted copy is deleted the moment it ends. This list is kept 90 days.',
                  style: OrvText.small(l).copyWith(fontSize: 14, height: 1.45),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ allow (board PApprove)

const _fieldLabel = {
  'name': 'Name on card',
  'number': 'Number',
  'expiry': 'Valid till',
  'cvv': 'CVV',
  'front': 'Front photo',
  'back': 'Back photo',
};

/// Opened from the push (ref `vault.ask:<id>`) or from Shared links.
Future<void> openAsk(BuildContext context, String askId) =>
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => AskReviewScreen(askId: askId)));

/// Someone with the link and the password asks to see: what they asked for, where they are, for how long; Allow
/// asks for the fingerprint (or the Vault password) first.
class AskReviewScreen extends ConsumerStatefulWidget {
  const AskReviewScreen({super.key, required this.askId});
  final String askId;
  @override
  ConsumerState<AskReviewScreen> createState() => _AskReviewScreenState();
}

class _AskReviewScreenState extends ConsumerState<AskReviewScreen> {
  J? _link;
  J? _ask;
  bool _loaded = false;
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

  /// The fingerprint; without one, the Vault password in a sheet.
  Future<bool> _confirm() async {
    final auth = ref.read(authenticatorProvider);
    if (await auth.available()) return auth.authenticate('Allow card details');
    if (!mounted) return false;
    var ok = false;
    await showGlassSheet<void>(
      context,
      (ctx) => VaultCheck(
        title: 'Allow with your Vault password',
        why: 'No fingerprint on this phone.',
        onOpen: () {
          ok = true;
          Navigator.of(ctx).pop();
        },
      ),
    );
    return ok;
  }

  Future<void> _answer(bool yes) async {
    if (_busy) return;
    if (yes && !await _confirm()) return;
    if (!mounted) return;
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
      unawaited(HapticFeedback.lightImpact());
      toaster.show(
        yes ? 'Shown for $_minutes minutes' : 'Said no',
        body: yes ? 'It hides on their screen by itself.' : 'Nothing was shown.',
        tone: yes ? ToastTone.success : ToastTone.neutral,
      );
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
    final now = ref.read(clockProvider)();
    AccountItem? acc(Object? id) => accounts.where((a) => a.id == id).firstOrNull;
    String nameOf(Object? id) => acc(id)?.name ?? 'A card';
    final who = link == null || (link['label'] as String? ?? '').isEmpty ? null : link['label'] as String;
    final bottom = MediaQuery.paddingOf(context).bottom;

    if (!_loaded || link == null || ask == null || ask['state'] != 'asking') {
      return Scaffold(
        backgroundColor: l.c.bg,
        body: Column(
          children: [
            const SubTop('Someone asks to see card details'),
            Padding(
              padding: const EdgeInsets.all(14),
              child: !_loaded
                  ? const Center(child: CircularProgressIndicator())
                  : Panel(
                      child: Text(
                        'This ask is over: it was answered, or its 2 minutes passed.',
                        style: OrvText.small(l).copyWith(fontSize: 15),
                      ),
                    ),
            ),
          ],
        ),
      );
    }
    final asked = _asked(link, ask);
    final byCard = <String, List<String>>{};
    for (final f in asked) {
      (byCard[f.card] ??= []).add(f.field);
    }
    final hides = now.add(Duration(minutes: _minutes));

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(who == null ? 'Allow them?' : 'Allow $who?'),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
              children: [
                Panel(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          who == null
                              ? const Tile(soft: 'neutral', icon: LucideIcons.user, size: 52)
                              : Tile(colour: l.c.text2, letter: who.characters.first.toUpperCase(), size: 52),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${who ?? 'Someone'} asks to see',
                                  style: OrvText.body(l).copyWith(fontSize: 18, fontWeight: FontWeight.w600),
                                ),
                                Text(
                                  '${who == null ? 'Your link' : 'Link for $who'}, made at ${_clock(context, link['createdAt'] as String)}',
                                  style: OrvText.small(l).copyWith(fontSize: 14.5),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      for (final e in byCard.entries) ...[
                        const SizedBox(height: 14),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: l.c.sunken.withValues(alpha: 0.6),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Row(
                            children: [
                              MiniCard(colour: acc(e.key) == null ? l.c.text2 : cardColour(acc(e.key)!), width: 70),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      nameOf(e.key),
                                      style: OrvText.body(l).copyWith(fontSize: 16.5, fontWeight: FontWeight.w600),
                                    ),
                                    Text(
                                      '${acc(e.key)?.last4 != null ? '··${acc(e.key)!.last4}, ' : ''}'
                                      '${e.value.where((f) => _allow.contains('${e.key}|$f')).length} of ${e.value.length} allowed',
                                      style: OrvText.small(l).copyWith(fontSize: 14.5),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        for (final f in e.value)
                          Semantics(
                            label: '${nameOf(e.key)}: ${_fieldLabel[f] ?? f}',
                            checked: _allow.contains('${e.key}|$f'),
                            excludeSemantics: true,
                            child: InkWell(
                              key: Key('allow-${e.key}-$f'),
                              onTap: () {
                                HapticFeedback.selectionClick();
                                setState(() {
                                  final k = '${e.key}|$f';
                                  _allow.contains(k) ? _allow.remove(k) : _allow.add(k);
                                });
                              },
                              child: Container(
                                constraints: const BoxConstraints(minHeight: 56),
                                decoration: BoxDecoration(
                                  border: Border(top: BorderSide(color: l.c.line)),
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Text(_fieldLabel[f] ?? f, style: OrvText.body(l).copyWith(fontSize: 16.5)),
                                          if (f == 'cvv' || f == 'back')
                                            Text(
                                              f == 'cvv' ? 'Lets anyone pay online' : 'Shows the CVV too',
                                              style: OrvText.small(l).copyWith(fontSize: 13.5, color: l.c.warning),
                                            ),
                                        ],
                                      ),
                                    ),
                                    _Tick(on: _allow.contains('${e.key}|$f')),
                                  ],
                                ),
                              ),
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
                Panel(
                  title: 'Where they are',
                  child: Column(
                    children: [
                      MRow(
                        first: true,
                        tile: const Tile(soft: 'neutral', icon: LucideIcons.monitor, size: 40),
                        title: ask['browser'] as String? ?? 'A browser',
                        sub: 'Asked at ${_clock(context, ask['createdAt'] as String)}',
                      ),
                      if (ask['place'] != null)
                        MRow(
                          tile: const Tile(soft: 'neutral', icon: LucideIcons.mapPin, size: 40),
                          title: 'Near ${ask['place']}',
                          sub: 'From the internet address, so roughly',
                        ),
                      MRow(
                        tile: const Tile(soft: 'success', icon: LucideIcons.keyRound, size: 40),
                        title: 'Password right',
                        sub: (link['tries'] as num? ?? 0) == 0
                            ? 'First try'
                            : 'After ${link['tries']} wrong ${link['tries'] == 1 ? 'one' : 'ones'}',
                      ),
                    ],
                  ),
                ),
                Panel(
                  title: 'Show it for',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      MSegment<int>(
                        value: _minutes,
                        options: const [(2, '2 min'), (5, '5 min'), (15, '15 min')],
                        onChanged: (v) => setState(() => _minutes = v),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        'Hides on their screen at ${_clock(context, hides.toUtc().toIso8601String())}. They can ask again.',
                        style: OrvText.small(l).copyWith(fontSize: 14.5),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Container(
            padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 14),
            decoration: BoxDecoration(
              color: l.c.surface,
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                MButton(
                  'Allow for $_minutes min',
                  key: const Key('ask-yes'),
                  icon: LucideIcons.fingerprint,
                  tone: 'primary',
                  height: 56,
                  busy: _busy,
                  onTap: _allow.isEmpty ? null : () => _answer(true),
                ),
                const SizedBox(height: 10),
                MButton('Don’t show', key: const Key('ask-no'), height: 52, onTap: _busy ? null : () => _answer(false)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The board's tick box: accent filled with a white tick when on, an outline when off.
class _Tick extends StatelessWidget {
  const _Tick({required this.on});
  final bool on;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 140),
      width: 30,
      height: 30,
      decoration: BoxDecoration(
        color: on ? l.c.accentFill : l.c.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: on ? l.c.accentFill : l.c.lineStrong, width: 1.5),
      ),
      child: on ? const Icon(LucideIcons.check, size: 18, color: Colors.white) : null,
    );
  }
}

/// 4111 1111 1111 1111 while typing; the digits alone are kept.
class _GroupFours extends TextInputFormatter {
  const _GroupFours();
  @override
  TextEditingValue formatEditUpdate(TextEditingValue old, TextEditingValue next) {
    final digits = next.text.replaceAll(RegExp(r'\D'), '');
    final capped = digits.length > 19 ? digits.substring(0, 19) : digits;
    final out = StringBuffer();
    for (var i = 0; i < capped.length; i++) {
      if (i > 0 && i % 4 == 0) out.write(' ');
      out.write(capped[i]);
    }
    final text = out.toString();
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}
