import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/notifications.dart';
import '../app/smart_add.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../core/api.dart';
import '../core/files.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../drop/drop.dart';
import 'common.dart';
import 'quick_add.dart' show UnderstoodController;
import 'sheets.dart';
import 'task_sheet.dart';

class _Command {
  const _Command(this.label, this.icon, this.run, {this.hint});
  final String label;
  final IconData icon;
  final Future<void> Function() run;
  final String? hint;
}

/// Capture (spec 0025 Navigation; the Orb's old jobs): the dock's middle button. Type anything and ORVYN shows what
/// it understood as you type; or take a photo, scan a bill, speak, drop a file, paste; or ask. Typing also finds
/// places and settings ("open drop", "dark").
class CaptureSheet extends ConsumerStatefulWidget {
  const CaptureSheet({super.key, this.listen = false});

  /// opened by holding the Capture button: start listening at once
  final bool listen;
  @override
  ConsumerState<CaptureSheet> createState() => _CaptureSheetState();
}

class _CaptureSheetState extends ConsumerState<CaptureSheet> {
  final _q = UnderstoodController();
  final _focus = FocusNode();
  Timer? _debounce;
  ParsedTask? _parsed;
  String _parsedFor = '';
  bool _listening = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _q.addListener(_onText);
    if (widget.listen) WidgetsBinding.instance.addPostFrameCallback((_) => _speak());
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _q.dispose();
    _focus.dispose();
    super.dispose();
  }

  bool get _canToday => switch (ref.read(sessionProvider)) {
    SignedIn(:final me) => me.can('today'),
    _ => false,
  };

  String _lastText = '';

  void _onText() {
    final text = _q.text;
    if (text == _lastText) return; // a highlight or selection change, not new words
    _lastText = text;
    setState(() {});
    _debounce?.cancel();
    if (text.trim().length < 2 || !_canToday) {
      if (_parsed != null) setState(() => _parsed = null);
      _q.spans = const [];
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 260), () async {
      final p = await parseOnline(ref, text, const []);
      if (!mounted || _q.text != text) return;
      setState(() {
        _parsed = p;
        _parsedFor = text;
      });
      _q.spans = [for (final s in p?.spans ?? const <ParsedSpan>[]) (s.start, s.end)];
    });
  }

  ParsedTask? get _p => _parsedFor == _q.text ? _parsed : null;

  Future<void> _speak() async {
    setState(() => _listening = true);
    unawaited(HapticFeedback.mediumImpact());
    final words = await ref.read(speechProvider).listen();
    if (!mounted) return;
    setState(() => _listening = false);
    if (words != null && words.trim().isNotEmpty) {
      final t = _q.text.isEmpty ? words : '${_q.text} $words';
      _q.value = TextEditingValue(
        text: t,
        selection: TextSelection.collapsed(offset: t.length),
      );
    }
    _focus.requestFocus();
  }

  Future<void> _paste() async {
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final t = data?.text?.trim() ?? '';
    if (t.isEmpty || !mounted) return;
    _q.value = TextEditingValue(
      text: t,
      selection: TextSelection.collapsed(offset: t.length),
    );
    _focus.requestFocus();
  }

  Future<void> _dropFile(Future<PickedFile?> Function() pick, String what) async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final f = await pick();
    if (f == null || !mounted) return;
    setState(() => _busy = true);
    try {
      await ref.read(dropActionsProvider).dropFile(f.bytes, name: f.name, mime: f.mime, caption: _q.text.trim());
      nav.pop();
      toaster.show('Dropped', body: 'ORVYN is reading your $what.', tone: ToastTone.success);
    } on ApiError catch (e) {
      toaster.show(
        e.code == 'offline'
            ? '${what[0].toUpperCase()}${what.substring(1)}s need a connection'
            : 'That couldn’t be dropped',
        tone: ToastTone.danger,
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _addToToday(ParsedTask? p) async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final typed = _q.text.trim();
    final today = dayKey(ref.read(clockProvider)());
    final actions = ref.read(todayActionsProvider);
    final parsed = p ?? await parseOnline(ref, typed, const []);
    final String id;
    if (parsed != null) {
      id = await actions.addParsed(parsed.fields(today), newProject: parsed.projectName, source: 'orb');
    } else {
      id = await actions.add(typed, dueDate: today, source: 'orb'); // offline: as typed
    }
    nav.pop();
    toaster.show(
      'Added to Today',
      body: parsed?.title ?? typed,
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => unawaited(actions.remove(id)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final router = GoRouter.of(context);
    final toaster = Toaster.of(context);
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final canDrop = me?.can('drop') ?? false;
    final canAsk = me?.can('assistant') ?? false;
    final theme = ref.read(themePreferenceProvider.notifier);
    final typed = _q.text.trim();
    final p = _p;

    final commands = <_Command>[
      _Command('Go to Home', LucideIcons.house, () async => router.go('/')),
      _Command('Open Settings', LucideIcons.settings, () async => router.go('/settings')),
      if (canDrop) _Command('Open Drop', LucideIcons.arrowDownToLine, () async => router.go('/drop')),
      if (me?.can('money') ?? false) _Command('Open Money', LucideIcons.wallet, () async => router.go('/money')),
      _Command(
        'Send me a test notification',
        LucideIcons.bell,
        () => ref.read(notificationsProvider.notifier).sendTest(),
      ),
      _Command('Theme: follow the phone', LucideIcons.smartphone, () => theme.set(ThemePreference.system)),
      _Command('Theme: light', LucideIcons.sun, () => theme.set(ThemePreference.light)),
      _Command('Theme: dark', LucideIcons.moon, () => theme.set(ThemePreference.dark)),
      _Command('Theme: follow the clock', LucideIcons.clock, () => theme.set(ThemePreference.clock)),
      _Command('Sign out', LucideIcons.logOut, () => ref.read(sessionProvider.notifier).signOut()),
    ];
    final q = typed.toLowerCase();
    final shown = q.isEmpty ? <_Command>[] : commands.where((x) => x.label.toLowerCase().contains(q)).toList();
    if (typed.length > 1 && canAsk) {
      final ask = _Command('Ask ORVYN “$typed”', LucideIcons.sparkles, () async {
        router.go('/assistant?q=${Uri.encodeComponent(typed)}');
      }, hint: 'Assistant');
      // a question goes first
      if (RegExp(
        r'\?\s*$|^(what|how|when|where|who|which|why|do|did|does|is|are|can|show|find)\b',
        caseSensitive: false,
      ).hasMatch(typed)) {
        shown.insert(0, ask);
      } else {
        shown.add(ask);
      }
    }
    if (typed.length > 1 && canDrop) {
      shown.add(
        _Command('Drop “$typed”', LucideIcons.arrowDownToLine, () async {
          await ref.read(dropActionsProvider).dropText(typed);
          toaster.show('Dropped', body: 'A suggestion is on its way in Drop.', tone: ToastTone.success);
          router.go('/drop');
        }, hint: 'Drop'),
      );
    }
    if (typed.length > 1 && _canToday) {
      shown.add(_Command('Add “$typed” to Today', LucideIcons.circlePlus, () => _addToToday(p), hint: 'Task'));
    }
    Future<void> run(_Command x) async {
      if (x.hint == 'Task') return x.run(); // closes itself, with an Undo
      Navigator.of(context).pop();
      try {
        await x.run();
      } catch (e) {
        toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
      }
    }

    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final chips = [
      if (p != null)
        for (final s in p.spans)
          chipLabel(s, p, (d) => dayWords(dayKey(d), now), (t) => loc.formatTimeOfDay(TimeOfDay.fromDateTime(t))),
    ];
    final recent = canDrop
        ? (ref.watch(dropItemsProvider).value ?? const <DropItemView>[]).take(2).toList()
        : const <DropItemView>[];

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.88),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const SheetHandle(),
            const SizedBox(height: 14),
            FocusRing(
              radius: OrvTokens.radiusMd + 2,
              padding: const EdgeInsets.only(left: 16, right: 8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      key: const Key('capture-field'),
                      controller: _q,
                      focusNode: _focus,
                      autofocus: !widget.listen,
                      textCapitalization: TextCapitalization.sentences,
                      onSubmitted: (_) =>
                          shown.isEmpty ? null : run(shown.last.hint == 'Task' ? shown.last : shown.first),
                      style: OrvText.body(l).copyWith(fontSize: 18, fontWeight: FontWeight.w500),
                      decoration: bareInput(
                        l,
                        hint: _listening ? 'Listening…' : 'Type, paste or speak anything',
                        fontSize: 18,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                      ),
                    ),
                  ),
                  OrvIconButton(
                    icon: _listening ? LucideIcons.audioLines : LucideIcons.mic,
                    label: 'Speak instead',
                    selected: _listening,
                    bare: true,
                    onTap: _listening ? null : _speak,
                  ),
                ],
              ),
            ),
            if (p != null && chips.isNotEmpty && _canToday) ...[
              const SizedBox(height: 12),
              Glass(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        OrvBadge('Task', tone: l.place('today')),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Understood as you typed',
                            style: OrvText.caption(l),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(p.title, style: OrvText.heading(l)),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final ch in chips)
                          Container(
                            height: 30,
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            decoration: ShapeDecoration(
                              color: c.bg,
                              shape: smoothShape(OrvTokens.radiusSm, side: BorderSide(color: c.line)),
                            ),
                            child: Center(
                              widthFactor: 1,
                              child: Text(
                                ch,
                                style: OrvText.small(l).copyWith(color: c.text, fontWeight: FontWeight.w500),
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: OrvButton(
                            label: 'Add to Today',
                            variant: ButtonVariant.ink,
                            medium: true,
                            expand: true,
                            onPressed: () => _addToToday(p),
                          ),
                        ),
                        const SizedBox(width: 8),
                        OrvButton(
                          label: 'Details',
                          medium: true,
                          onPressed: () async {
                            final nav = Navigator.of(context);
                            final f = p.fields(dayKey(now));
                            if (p.projectName != null) f['_newProject'] = p.projectName;
                            nav.pop();
                            await openTaskSheet(nav.context, null, initial: f);
                          },
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
            if (shown.isNotEmpty) ...[
              const SizedBox(height: 12),
              Glass(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(
                  children: [
                    for (final (i, x) in shown.indexed) ...[
                      if (i > 0) Divider(height: 1, indent: 52, color: c.line),
                      InkWell(
                        onTap: () => run(x),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                            child: Row(
                              children: [
                                Icon(x.icon, size: 20, color: c.text2),
                                const SizedBox(width: 18),
                                Expanded(child: Text(x.label, style: OrvText.callout(l))),
                                if (x.hint != null) Text(x.hint!, style: OrvText.caption(l)),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
            if (typed.isEmpty) ...[
              const SizedBox(height: 14),
              Row(
                children: [
                  for (final (i, (icon, name, tap)) in [
                    if (canDrop)
                      (
                        LucideIcons.image,
                        'Photo',
                        () => _dropFile(() => ref.read(photoPickerProvider)(camera: false), 'photo'),
                      ),
                    if (canDrop)
                      (
                        LucideIcons.receiptText,
                        'Scan bill',
                        () => _dropFile(() => ref.read(photoPickerProvider)(camera: true), 'bill'),
                      ),
                    (LucideIcons.mic, 'Voice', _speak),
                    if (canDrop)
                      (LucideIcons.fileText, 'File', () => _dropFile(() => ref.read(anyFilePickerProvider)(), 'file')),
                    (LucideIcons.clipboardPaste, 'Paste', _paste),
                  ].indexed) ...[
                    if (i > 0) const SizedBox(width: 8),
                    Expanded(
                      child: _Mode(icon: icon, label: name, onTap: _busy || _listening ? null : tap),
                    ),
                  ],
                ],
              ),
              if (canAsk) ...[
                const SizedBox(height: 18),
                Row(
                  children: [
                    Icon(LucideIcons.sparkles, size: 14, color: c.accentInk),
                    const SizedBox(width: 6),
                    Text('Or ask ORVYN', style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600)),
                  ],
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final a in const ['What’s on today?', 'How much did I spend this month?', 'What needs me?'])
                      Semantics(
                        button: true,
                        child: GestureDetector(
                          onTap: () {
                            Navigator.of(context).pop();
                            router.go('/assistant?q=${Uri.encodeComponent(a)}');
                          },
                          // a pill as wide as its words (alignment on the box would stretch it across the Wrap)
                          child: Container(
                            height: 34,
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            decoration: ShapeDecoration(color: c.accentSoft, shape: const StadiumBorder()),
                            child: Center(
                              widthFactor: 1,
                              child: Text(
                                a,
                                style: OrvText.small(l).copyWith(color: c.accentInk, fontWeight: FontWeight.w500),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ],
              if (recent.isNotEmpty) ...[
                const SizedBox(height: 18),
                Text('Just dropped', style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                for (final r in recent)
                  SizedBox(
                    height: 36,
                    child: Row(
                      children: [
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(shape: BoxShape.circle, color: l.place('drop')),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            r.summary,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.callout(l),
                          ),
                        ),
                        Text(r.open ? 'waiting for you' : 'filed', style: OrvText.caption(l)),
                      ],
                    ),
                  ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}

class _Mode extends StatelessWidget {
  const _Mode({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: AnimatedOpacity(
          duration: OrvTokens.durationFast,
          opacity: onTap == null ? 0.5 : 1,
          child: Container(
            height: 66,
            decoration: ShapeDecoration(
              color: l.c.surface,
              shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: l.c.line)),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(icon, size: 20, color: l.c.text),
                const SizedBox(height: 5),
                Text(label, maxLines: 1, style: OrvText.caption(l).copyWith(color: l.c.text)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
