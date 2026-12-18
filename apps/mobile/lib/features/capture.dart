import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/smart_add.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../capture/capture_actions.dart';
import '../capture/route.dart';
import '../capture/upload_queue.dart';
import '../core/api.dart';
import '../core/files.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../drop/drop.dart';
import '../library/library.dart';
import '../money/money.dart';
import '../vault/vault.dart';
import 'capture_preview.dart';
import 'common.dart';
import 'drop_screen.dart' show DropProposalEditor, dropDoneText, suggestionLine;
import 'quick_add.dart' show UnderstoodController;
import 'sheets.dart';

/// Capture v2 (spec 0028 §B–E): the dock's middle button, the widget's +, the app shortcuts and the Quick Settings
/// tile all open this. Type, paste or speak; the router (on the phone, offline) shows exactly what will be made —
/// switch it in one tap — and Add makes it at once with Undo, ready for the next thing. Photos, files and bills are
/// read in place; a question is answered here; a search finds things; "open vault" goes there.
class CaptureSheet extends ConsumerStatefulWidget {
  const CaptureSheet({super.key, this.listen = false, this.start});

  /// opened by holding the Capture button: start listening at once
  final bool listen;

  /// opened by a shortcut: 'bill' scans a bill, 'voice' listens
  final String? start;
  @override
  ConsumerState<CaptureSheet> createState() => _CaptureSheetState();
}

class _Answer {
  _Answer(this.question);
  final String question;
  String? threadId;
  Map<String, dynamic>? message;
  String? error;
}

class _CaptureSheetState extends ConsumerState<CaptureSheet> {
  final _q = UnderstoodController();
  final _focus = FocusNode();
  List<CaptureDraft> _drafts = const [];
  final _removed = <int>{};
  String _lastText = '';
  bool _listening = false;
  bool _adding = false;
  bool _busy = false;

  /// a voice note being recorded
  DateTime? _recording;
  double _level = 0;
  StreamSubscription<double>? _levelSub;
  Timer? _tick;

  /// a photo, file or bill being read in place (its Drop item), or kept for later
  String? _readingId;
  String? _queued;
  String _readingWhat = 'photo';

  _Answer? _answer;
  String? _clip;

  @override
  void initState() {
    super.initState();
    _q.addListener(_onText);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (widget.listen || widget.start == 'voice') unawaited(_speak());
      if (widget.start == 'bill') unawaited(_read('bill'));
      unawaited(_peekClipboard());
    });
  }

  @override
  void dispose() {
    _levelSub?.cancel();
    _tick?.cancel();
    if (_recording != null) unawaited(ref.read(voiceRecorderProvider).stop());
    _q.dispose();
    _focus.dispose();
    super.dispose();
  }

  // ------------------------------------------------------------------ reading the words

  List<CaptureDraft> get _active => [
    for (final (i, d) in _drafts.indexed)
      if (!_removed.contains(i)) d,
  ];

  void _onText() {
    final text = _q.text;
    if (text == _lastText) return; // a highlight or selection change, not new words
    _lastText = text;
    _reroute();
  }

  void _reroute() {
    final ctx = ref.read(routeContextProvider)();
    final prev = _drafts;
    final next = [for (final it in routeCapture(_q.text, ctx)) CaptureDraft(it, ctx)];
    // an item whose words didn't change keeps what the person switched it to
    for (var i = 0; i < next.length && i < prev.length; i++) {
      if (prev[i].text == next[i].text) {
        next[i].kind = prev[i].kind;
        next[i].planToday = prev[i].planToday;
      }
    }
    if (next.length != prev.length) _removed.clear();
    if (_answer != null && _answer!.question != _q.text.trim()) _answer = null;
    setState(() => _drafts = next);
    _q.spans = _highlights(next);
  }

  /// The words the rules read, across every item: dates, times, repeats, amounts.
  List<(int, int)> _highlights(List<CaptureDraft> drafts) {
    final text = _q.text;
    final out = <(int, int)>[];
    var from = 0;
    for (final d in drafts) {
      final at = text.indexOf(d.text, from);
      if (at < 0) continue;
      from = at + d.text.length;
      if (d.kind == 'task' || d.kind == 'event') {
        for (final s in d.task?.task.spans ?? const []) {
          out.add((at + (s.start as int), at + (s.end as int)));
        }
      } else if (d.kind == 'payment') {
        final m = RegExp(
          r'(?:₹|rs\.?\s*|inr\s*)?\d[\d,]*(?:\.\d{1,2})?\s*(?:k\b)?',
          caseSensitive: false,
        ).firstMatch(d.text);
        if (m != null) out.add((at + m.start, at + m.end));
      }
    }
    return out;
  }

  void _setText(String t) {
    _q.value = TextEditingValue(text: t, selection: TextSelection.collapsed(offset: t.length));
  }

  void _pick(int index, String kind) {
    setState(() {
      _drafts[index].kind = kind;
      _answer = null;
    });
    _q.spans = _highlights(_drafts);
  }

  // ------------------------------------------------------------------ add, ask, go

  Future<void> _submit() async {
    final active = _active;
    if (active.isEmpty || _adding) return;
    if (active.length == 1) {
      final d = active.single;
      switch (d.kind) {
        case 'ask':
          return _ask(d);
        case 'go':
          return _go(d.go!);
        case 'find':
        case 'none':
          return;
      }
    }
    await _add(active.where((d) => d.makes).toList());
  }

  Future<void> _add(List<CaptureDraft> drafts) async {
    if (drafts.isEmpty) return;
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final actions = ref.read(captureActionsProvider);
    unawaited(HapticFeedback.lightImpact());
    setState(() => _adding = true);
    final made = <Captured>[];
    try {
      for (final d in drafts) {
        ParsedTask? online;
        // the server's reading (and the AI's, when the rules left date-like words) — offline the rules' reading
        if (d.kind == 'task' && d.link == null) {
          online = await parseOnline(
            ref,
            d.text,
            const [],
            ai: d.task!.unread,
          ).timeout(const Duration(seconds: 5), onTimeout: () => null);
        }
        final c = await actions.create(d, online: online);
        if (c != null) made.add(c);
      }
    } catch (e) {
      toaster.show('That couldn’t be added', body: messageFor(e), tone: ToastTone.danger);
    }
    if (!mounted) return;
    setState(() => _adding = false);
    if (made.isEmpty) return;
    ref.read(justCapturedProvider.notifier).add(made);
    toaster.show(
      _doneTitle(made),
      body: made.length == 1 ? made.single.label : made.map((m) => m.label).join(' · '),
      tone: ToastTone.success,
      action: 'Undo',
      onAction: () => unawaited(actions.undo(made)),
    );
    _q.clear();
    _removed.clear();
    if (!ref.read(keepOpenProvider)) {
      nav.pop();
    } else {
      _focus.requestFocus();
    }
  }

  String _doneTitle(List<Captured> made) {
    if (made.length > 1) return 'Added ${made.length} things';
    final m = made.single;
    return switch (m.kind) {
      'task' => m.route.contains('inbox') ? 'In your Inbox' : 'Added to Today',
      'payment' => 'Added to Money',
      'event' => 'Added to your calendar',
      'note' => 'Saved to Library',
      _ => 'Added',
    };
  }

  Future<void> _ask(CaptureDraft d) async {
    final q = d.ask?.question ?? d.text;
    final a = _Answer(q.trim());
    setState(() => _answer = a);
    unawaited(HapticFeedback.lightImpact());
    try {
      final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/assistant/ask', {'text': a.question});
      final messages = [for (final m in r['messages'] as List) Map<String, dynamic>.from(m as Map)];
      a.threadId = r['threadId'] as String?;
      a.message = messages.lastWhere((m) => m['role'] != 'user', orElse: () => messages.last);
    } catch (e) {
      a.error = messageFor(e);
    }
    if (mounted) setState(() {});
  }

  Future<void> _decide(int index, bool confirm) async {
    final a = _answer;
    final m = a?.message;
    if (a == null || m == null) return;
    final toaster = Toaster.of(context);
    try {
      final r = await ref
          .read(apiProvider)
          .post<Map<String, dynamic>>(
            '/assistant/messages/${m['id']}/proposals/$index/${confirm ? 'confirm' : 'dismiss'}',
          );
      setState(() => a.message = r);
      final p = Map<String, dynamic>.from((r['proposals'] as List)[index] as Map);
      if (p['status'] == 'done') toaster.show('Done', body: p['summary'] as String?, tone: ToastTone.success);
      if (p['status'] == 'failed') {
        toaster.show('That didn’t work', body: p['problem'] as String?, tone: ToastTone.danger);
      }
    } catch (e) {
      toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
    }
  }

  void _go(GoCandidate g) {
    final router = GoRouter.of(context);
    Navigator.of(context).pop();
    router.go(g.route == 'inbox' ? '/today' : g.path);
  }

  void _open(String route) {
    final router = GoRouter.of(context);
    Navigator.of(context).pop();
    router.go(route.startsWith('/today') ? '/today' : route);
  }

  // ------------------------------------------------------------------ voice, photos, files

  Future<void> _speak() async {
    if (_listening) return;
    final base = _q.text.trim();
    String join(String w) => base.isEmpty ? w : '$base $w';
    setState(() => _listening = true);
    unawaited(HapticFeedback.mediumImpact());
    final words = await ref
        .read(speechProvider)
        .listen(
          onPartial: (w) {
            if (mounted && w.trim().isNotEmpty) _setText(join(w.trim()));
          },
        );
    if (!mounted) return;
    setState(() => _listening = false);
    if (words != null && words.trim().isNotEmpty) _setText(join(words.trim()));
    _focus.requestFocus();
  }

  Future<void> _peekClipboard() async {
    try {
      if (!(await Clipboard.hasStrings())) return;
      final data = await Clipboard.getData(Clipboard.kTextPlain);
      final offer = clipboardOffer(data?.text);
      if (offer != null && mounted) setState(() => _clip = offer);
    } catch (_) {
      // no clipboard (tests, some phones)
    }
  }

  Future<void> _paste() async {
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final t = data?.text?.trim() ?? '';
    if (t.isEmpty || !mounted) return;
    _setText(t);
    _focus.requestFocus();
  }

  /// Camera, photo, scan bill or file: a Drop item read here (or kept for later when offline).
  Future<void> _read(String what) async {
    final toaster = Toaster.of(context);
    final f = what == 'file'
        ? await ref.read(anyFilePickerProvider)()
        : await ref.read(photoPickerProvider)(camera: what != 'photo');
    if (f == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final id = await dropOrQueue(
        ref.read(dropActionsProvider),
        ref.read(uploadQueueProvider),
        f.bytes,
        name: f.name,
        mime: f.mime,
        caption: _q.text.trim(),
        hint: what == 'bill' ? 'expense' : null,
      );
      if (!mounted) return;
      setState(() {
        _readingWhat = what;
        _readingId = id;
        _queued = id == null ? f.name : null;
      });
      _q.clear();
    } on ApiError catch (e) {
      toaster.show('That couldn’t be sent', body: e.message, tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _voiceNote() async {
    final toaster = Toaster.of(context);
    final rec = ref.read(voiceRecorderProvider);
    if (_recording == null) {
      if (!await rec.start()) {
        toaster.show('Microphone access is off', body: 'Allow it for ORVYN in the phone’s settings.');
        return;
      }
      unawaited(HapticFeedback.mediumImpact());
      _levelSub = rec.level.listen((v) => mounted ? setState(() => _level = v) : null);
      _tick = Timer.periodic(const Duration(seconds: 1), (_) => mounted ? setState(() {}) : null);
      setState(() => _recording = DateTime.now());
      return;
    }
    await _stopVoice(keep: true);
  }

  Future<void> _stopVoice({required bool keep}) async {
    final toaster = Toaster.of(context);
    await _levelSub?.cancel();
    _tick?.cancel();
    final f = await ref.read(voiceRecorderProvider).stop();
    if (!mounted) return;
    setState(() {
      _recording = null;
      _level = 0;
    });
    if (!keep || f == null) return;
    try {
      final id = await dropOrQueue(
        ref.read(dropActionsProvider),
        ref.read(uploadQueueProvider),
        f.bytes,
        name: f.name,
        mime: f.mime,
        caption: _q.text.trim(),
        voice: true,
      );
      if (!mounted) return;
      setState(() {
        _readingWhat = 'voice';
        _readingId = id;
        _queued = id == null ? f.name : null;
      });
    } on ApiError catch (e) {
      toaster.show('That recording couldn’t be kept', body: e.message, tone: ToastTone.danger);
    }
  }

  // ------------------------------------------------------------------ build

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final canDrop = me?.can('drop') ?? false;
    final typed = _q.text.trim().isNotEmpty;
    final active = _active;
    final single = active.length == 1 ? active.single : null;
    final makes = active.where((d) => d.makes).length;
    final keepOpen = ref.watch(keepOpenProvider);

    final String? addLabel = single != null
        ? switch (single.kind) {
            'task' =>
              single.task!.inbox && !single.planToday ? 'Add to Inbox' : 'Add task',
            'payment' => 'Add payment',
            'event' => 'Add event',
            'note' => 'Save note',
            'ask' => _answer == null ? 'Ask' : null,
            'go' => 'Open ${single.go!.label}',
            _ => null,
          }
        : (makes > 0 ? 'Add $makes' : null);

    final body = <Widget>[
      const SheetHandle(),
      const SizedBox(height: 12),
      FocusRing(
        radius: OrvTokens.radiusMd + 2,
        padding: const EdgeInsets.only(left: 16, right: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: TextField(
                key: const Key('capture-field'),
                controller: _q,
                focusNode: _focus,
                autofocus: !widget.listen && widget.start == null,
                minLines: 1,
                maxLines: 5,
                textInputAction: TextInputAction.done,
                textCapitalization: TextCapitalization.sentences,
                onSubmitted: (_) => _submit(),
                style: OrvText.body(l).copyWith(fontSize: 18, fontWeight: FontWeight.w500),
                decoration: bareInput(
                  l,
                  hint: _listening ? 'Listening…' : 'Type, paste or say anything',
                  fontSize: 18,
                  padding: const EdgeInsets.symmetric(vertical: 15),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: OrvIconButton(
                icon: _listening ? LucideIcons.audioLines : LucideIcons.mic,
                label: _listening ? 'Listening' : 'Speak instead',
                selected: _listening,
                bare: true,
                onTap: _listening ? null : _speak,
              ),
            ),
          ],
        ),
      ),
    ];

    if (typed) {
      if (single != null) {
        final idx = _drafts.indexOf(single);
        if (single.makes || single.kind == 'ask') {
          body
            ..add(const SizedBox(height: 12))
            ..add(BecomesRow(draft: single, onPick: (k) => _pick(idx, k)));
        }
        if (single.makes) {
          body
            ..add(const SizedBox(height: 10))
            ..add(
              PreviewCard(
                draft: single,
                onToday: () => setState(() => single.planToday = !single.planToday),
              ),
            );
        } else if (single.kind == 'ask') {
          body
            ..add(const SizedBox(height: 10))
            ..add(
              _AnswerCard(
                question: single.ask?.question ?? single.text,
                answer: _answer,
                onDecide: _decide,
                onOpen: (id) => _open('/assistant?thread=$id'),
              ),
            );
        } else if (single.kind == 'go') {
          body
            ..add(const SizedBox(height: 12))
            ..add(
              _Row(
                icon: LucideIcons.arrowUpRight,
                title: 'Open ${single.go!.label}',
                onTap: () => _go(single.go!),
              ),
            );
        }
        if (single.kind == 'find' || single.find != null && single.kind != 'ask') {
          final q = single.find?.query;
          if (q != null) {
            body
              ..add(const SizedBox(height: 12))
              ..add(_FindResults(query: q, onOpen: _open));
          }
        }
      } else if (active.length > 1) {
        body
          ..add(const SizedBox(height: 14))
          ..add(
            Row(
              children: [
                Text('${active.length} THINGS', style: OrvText.label(l)),
                const Spacer(),
                Text('Tap an icon to change it', style: OrvText.caption(l)),
              ],
            ),
          )
          ..add(const SizedBox(height: 6))
          ..add(
            Glass(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
              child: Column(
                children: [
                  for (final (n, d) in active.indexed) ...[
                    if (n > 0) Divider(height: 1, indent: 44, color: c.line),
                    DraftRow(
                      key: ValueKey('draft-${_drafts.indexOf(d)}-${d.text}'),
                      draft: d,
                      onKind: (k) => _pick(_drafts.indexOf(d), k),
                      onRemove: () => setState(() => _removed.add(_drafts.indexOf(d))),
                    ),
                  ],
                ],
              ),
            ),
          );
      }
    } else {
      body.addAll(_empty(context, canDrop));
    }

    final bar = typed && addLabel != null
        ? Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: Row(
              children: [
                Semantics(
                  toggled: keepOpen,
                  label: 'Keep open after adding',
                  excludeSemantics: true,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => ref.read(keepOpenProvider.notifier).set(!keepOpen),
                    child: SizedBox(
                      height: OrvTokens.sizeTouch,
                      child: Row(
                        children: [
                          OrvCheck(on: keepOpen, size: 18),
                          const SizedBox(width: 8),
                          Text('Keep open', style: OrvText.small(l)),
                        ],
                      ),
                    ),
                  ),
                ),
                const Spacer(),
                OrvButton(
                  key: const Key('capture-add'),
                  label: addLabel,
                  variant: ButtonVariant.primary,
                  medium: true,
                  icon: single?.kind == 'ask'
                      ? LucideIcons.sparkles
                      : (single?.kind == 'go' ? LucideIcons.arrowUpRight : LucideIcons.cornerDownLeft),
                  loading: _adding,
                  onPressed: _submit,
                ),
              ],
            ),
          )
        : null;

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.9),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Flexible(
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(16, 10, 16, bar == null ? 16 : 4),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: body,
              ),
            ),
          ),
          ?bar,
        ],
      ),
    );
  }

  List<Widget> _empty(BuildContext context, bool canDrop) {
    final l = context.orv;
    final c = l.c;
    final ctx = ref.read(routeContextProvider)();
    final suggestions = captureSuggestions(ctx.now, timeZone: ctx.timeZone, features: ctx.features);
    final just = ref.watch(justCapturedProvider);
    final waiting = ref.watch(pendingUploadsProvider).value ?? 0;
    final off = _busy || _listening;
    final tiles = <(IconData, String, VoidCallback?)>[
      if (canDrop) ...[
        (LucideIcons.camera, 'Camera', off ? null : () => _read('camera')),
        (LucideIcons.image, 'Photo', off ? null : () => _read('photo')),
        (LucideIcons.receiptText, 'Scan bill', off ? null : () => _read('bill')),
        (LucideIcons.paperclip, 'File', off ? null : () => _read('file')),
        (
          _recording == null ? LucideIcons.audioLines : LucideIcons.square,
          _recording == null ? 'Voice note' : 'Stop',
          _busy ? null : _voiceNote,
        ),
      ],
      (LucideIcons.clipboardPaste, 'Paste', off ? null : _paste),
    ];
    final rows = <List<(IconData, String, VoidCallback?)>>[
      for (var i = 0; i < tiles.length; i += 3) tiles.sublist(i, (i + 3).clamp(0, tiles.length)),
    ];
    return [
      if (_recording != null) ...[const SizedBox(height: 12), _recordingBar(context)],
      if (_readingId != null || _queued != null) ...[
        const SizedBox(height: 12),
        _ReadingCard(
          id: _readingId,
          queued: _queued,
          what: _readingWhat,
          onClose: () => setState(() {
            _readingId = null;
            _queued = null;
          }),
          onOpenDrop: () => _open('/drop'),
        ),
      ],
      if (_clip != null) ...[
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: PreviewChip(
            icon: LucideIcons.clipboardPaste,
            label: 'Paste ${_short(_clip!)}',
            onTap: () {
              _setText(_clip!);
              setState(() => _clip = null);
              _focus.requestFocus();
            },
          ),
        ),
      ],
      const SizedBox(height: 14),
      for (final (n, row) in rows.indexed) ...[
        if (n > 0) const SizedBox(height: 8),
        Row(
          children: [
            for (var i = 0; i < 3; i++) ...[
              if (i > 0) const SizedBox(width: 8),
              Expanded(
                child: i < row.length
                    ? _Mode(icon: row[i].$1, label: row[i].$2, onTap: row[i].$3)
                    : const SizedBox.shrink(),
              ),
            ],
          ],
        ),
      ],
      if (waiting > 0) ...[
        const SizedBox(height: 10),
        Row(
          children: [
            Icon(LucideIcons.cloudOff, size: 14, color: c.text3),
            const SizedBox(width: 8),
            Text(
              waiting == 1 ? '1 waiting for a connection' : '$waiting waiting for a connection',
              style: OrvText.caption(l),
            ),
          ],
        ),
      ],
      if (suggestions.isNotEmpty) ...[
        const SizedBox(height: 18),
        const SectionLabel('Try'),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final s in suggestions)
              PreviewChip(
                icon: captureIcon(s.kind == 'expense' ? 'payment' : s.kind),
                label: s.text,
                ghost: true,
                onTap: () {
                  _setText(s.text);
                  _focus.requestFocus();
                },
              ),
          ],
        ),
      ],
      if (just.isNotEmpty) ...[
        const SizedBox(height: 18),
        const SectionLabel('Just captured'),
        const SizedBox(height: 4),
        for (final j in just)
          SizedBox(
            height: OrvTokens.sizeRow,
            child: Row(
              children: [
                Icon(captureIcon(j.kind), size: 16, color: captureTone(l, j.kind)),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(j.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: OrvText.callout(l)),
                ),
                TextButton(
                  onPressed: () => ref.read(captureActionsProvider).undo([j]),
                  child: const Text('Undo'),
                ),
                TextButton(onPressed: () => _open(j.route), child: const Text('Open')),
              ],
            ),
          ),
      ],
    ];
  }

  Widget _recordingBar(BuildContext context) {
    final l = context.orv;
    final secs = DateTime.now().difference(_recording!).inSeconds;
    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
      child: Row(
        children: [
          Container(width: 8, height: 8, decoration: BoxDecoration(color: l.c.danger, shape: BoxShape.circle)),
          const SizedBox(width: 10),
          Text(
            'Recording ${secs ~/ 60}:${(secs % 60).toString().padLeft(2, '0')}',
            style: OrvText.body(l).copyWith(color: l.c.danger, fontWeight: FontWeight.w600),
          ),
          const SizedBox(width: 10),
          for (final k in const [0.5, 0.9, 0.7, 1.0, 0.6, 0.8])
            AnimatedContainer(
              duration: OrvTokens.durationFast,
              margin: const EdgeInsets.symmetric(horizontal: 1.5),
              width: 3,
              height: 4 + 16 * _level * k,
              decoration: BoxDecoration(color: l.accent, borderRadius: BorderRadius.circular(OrvTokens.radiusFull)),
            ),
          const Spacer(),
          TextButton(onPressed: () => _stopVoice(keep: false), child: const Text('Discard')),
          OrvButton(label: 'Keep', small: true, variant: ButtonVariant.primary, onPressed: _voiceNote),
        ],
      ),
    );
  }
}

String _short(String s) {
  final t = s.replaceFirst(RegExp(r'^https?://(www\.)?', caseSensitive: false), '');
  return t.length > 28 ? '${t.substring(0, 27)}…' : t;
}

class _Row extends StatelessWidget {
  const _Row({required this.icon, required this.title, required this.onTap, this.detail});
  final IconData icon;
  final String title;
  final String? detail;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          child: Row(
            children: [
              Icon(icon, size: 18, color: l.c.text2),
              const SizedBox(width: 14),
              Expanded(
                child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: OrvText.callout(l)),
              ),
              if (detail != null) Text(detail!, style: OrvText.caption(l)),
            ],
          ),
        ),
      ),
    );
  }
}

/// A question answered in the sheet (spec 0028 §E): the answer, what it proposes (confirm here), and the thread.
class _AnswerCard extends StatelessWidget {
  const _AnswerCard({required this.question, required this.answer, required this.onDecide, required this.onOpen});
  final String question;
  final _Answer? answer;
  final void Function(int index, bool confirm) onDecide;
  final ValueChanged<String> onOpen;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final a = answer;
    final m = a?.message;
    final proposals = [for (final p in (m?['proposals'] as List? ?? const [])) Map<String, dynamic>.from(p as Map)];
    return Glass(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              IconTile(icon: LucideIcons.sparkles, colour: l.place('assistant'), size: 28),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  question,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (a == null)
            Text(
              'Press Ask: ORVYN answers from your own Today, Money, Library and Drop.',
              style: OrvText.muted(l),
            )
          else if (a.error != null)
            Text(a.error!, style: OrvText.muted(l).copyWith(color: c.danger))
          else if (m == null)
            Row(
              children: [
                const Thinking(),
                const SizedBox(width: 10),
                Text('Looking through your things…', style: OrvText.muted(l)),
              ],
            )
          else ...[
            SelectableText(
              m['text'] as String? ?? '',
              key: const Key('capture-answer'),
              style: OrvText.body(l).copyWith(height: 1.45),
            ),
            for (final p in proposals)
              Container(
                margin: const EdgeInsets.only(top: 8),
                padding: const EdgeInsets.fromLTRB(10, 6, 4, 6),
                decoration: ShapeDecoration(
                  color: c.bg,
                  shape: smoothShape(OrvTokens.radiusSm, side: BorderSide(color: c.line)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(p['summary'] as String? ?? '', style: OrvText.callout(l)),
                    ),
                    if (p['status'] == 'open') ...[
                      TextButton(onPressed: () => onDecide(p['index'] as int, false), child: const Text('Not now')),
                      OrvButton(
                        label: 'Confirm',
                        small: true,
                        variant: ButtonVariant.primary,
                        onPressed: () => onDecide(p['index'] as int, true),
                      ),
                    ] else
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Text(
                          '${p['status']}',
                          style: OrvText.caption(l).copyWith(color: p['status'] == 'done' ? c.success : c.text3),
                        ),
                      ),
                  ],
                ),
              ),
            if (a.threadId != null)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: () => onOpen(a.threadId!),
                  icon: const Icon(LucideIcons.messageCircle, size: 15),
                  label: const Text('Open in Assistant'),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

/// What the words find (spec 0028 §B6): Vault titles (when unlocked), tasks, Library and payments.
class _FindResults extends ConsumerWidget {
  const _FindResults({required this.query, required this.onOpen});
  final String query;
  final ValueChanged<String> onOpen;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final q = query.toLowerCase();
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    bool hit(String s) => s.toLowerCase().contains(q);
    final vault = (me?.can('vault') ?? false) ? ref.watch(vaultProvider) : null;
    final tasks = (me?.can('today') ?? false)
        ? (ref.watch(tasksProvider).value ?? const <TaskItem>[]).where((t) => hit(t.title)).take(3).toList()
        : const <TaskItem>[];
    final docs = (me?.can('library') ?? false)
        ? (ref.watch(docsProvider).value ?? const <DocItem>[])
              .where((d) => hit(d.title) || hit(d.fileName))
              .take(3)
              .toList()
        : const <DocItem>[];
    final pays = (me?.can('money') ?? false)
        ? (ref.watch(transactionsProvider).value ?? const <TxItem>[])
              .where((t) => hit(t.merchant) || hit(t.note))
              .take(3)
              .toList()
        : const <TxItem>[];
    final unlocked = vault?.status == VaultStatus.unlocked;
    final secrets = unlocked ? vault!.items.where((i) => hit(i.title)).take(3).toList() : const <OpenItem>[];
    final rows = <Widget>[
      for (final s in secrets)
        _Row(icon: LucideIcons.keyRound, title: s.title, detail: 'Vault', onTap: () => onOpen('/vault?do=find')),
      if (vault != null && !unlocked && vault.status != VaultStatus.none)
        _Row(
          icon: LucideIcons.lock,
          title: 'Unlock the Vault to search it',
          detail: 'Vault',
          onTap: () => onOpen('/vault?do=find'),
        ),
      for (final t in tasks) _Row(icon: LucideIcons.circleCheck, title: t.title, detail: 'Task', onTap: () => onOpen('/today')),
      for (final d in docs)
        _Row(
          icon: LucideIcons.fileText,
          title: d.title.isEmpty ? d.fileName : d.title,
          detail: 'Library',
          onTap: () => onOpen('/library'),
        ),
      for (final p in pays)
        _Row(
          icon: LucideIcons.wallet,
          title: '${p.merchant.isEmpty ? p.note : p.merchant} · ${formatMoney(p.amountMinor)}',
          detail: 'Money',
          onTap: () => onOpen('/money'),
        ),
    ];
    return Glass(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      child: rows.isEmpty
          ? Padding(
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
              child: Text('Nothing called “$query” yet.', style: OrvText.muted(l)),
            )
          : Column(children: rows),
    );
  }
}

/// A photo, file, bill or voice note being read in place (spec 0028 §C): Reading…, then the proposal to confirm.
class _ReadingCard extends ConsumerWidget {
  const _ReadingCard({
    required this.id,
    required this.queued,
    required this.what,
    required this.onClose,
    required this.onOpenDrop,
  });
  final String? id;
  final String? queued;
  final String what;
  final VoidCallback onClose;
  final VoidCallback onOpenDrop;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final c = l.c;
    final noun = switch (what) {
      'bill' => 'bill',
      'file' => 'file',
      'voice' => 'voice note',
      _ => 'photo',
    };
    Widget head(IconData icon, String title, String sub, {Widget? trailing}) => Row(
      children: [
        IconTile(icon: icon, colour: l.place('drop'), size: 34),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
              Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: OrvText.caption(l)),
            ],
          ),
        ),
        trailing ?? OrvIconButton(icon: LucideIcons.x, label: 'Close', bare: true, color: c.text3, onTap: onClose),
      ],
    );
    if (queued != null) {
      return Glass(
        key: const Key('capture-queued'),
        padding: const EdgeInsets.all(12),
        child: head(LucideIcons.cloudOff, 'Saved, will read when online', queued!),
      );
    }
    final items = ref.watch(dropItemsProvider).value ?? const <DropItemView>[];
    final item = items.where((i) => i.id == id).firstOrNull;
    final status = item?.status ?? 'new';
    final Widget child;
    if (item != null && status == 'proposed' && item.proposal != null) {
      child = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          head(LucideIcons.sparkles, 'Read your $noun', suggestionLine(item.proposal!, MaterialLocalizations.of(context))),
          const SizedBox(height: 10),
          DropProposalEditor(
            item: item,
            onDone: () {
              ref.read(justCapturedProvider.notifier).add([
                Captured(
                  entity: dropItem,
                  id: item.id,
                  kind: 'drop',
                  label: dropDoneText(item.proposal!),
                  route: '/drop',
                ),
              ]);
              onClose();
            },
          ),
        ],
      );
    } else if (item != null && !item.open) {
      child = head(LucideIcons.circleCheck, 'Done', item.summary);
    } else if (item != null && (status == 'failed' || status == 'waiting')) {
      child = head(
        LucideIcons.triangleAlert,
        'Couldn’t read it yet',
        item.problem ?? 'It waits in Drop.',
        trailing: TextButton(onPressed: onOpenDrop, child: const Text('Open Drop')),
      );
    } else {
      child = head(
        LucideIcons.scanLine,
        'Reading your $noun…',
        'You can close this: it waits in Drop and ORVYN tells you when it’s read.',
        trailing: Padding(
          padding: const EdgeInsets.all(10),
          child: SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2, color: l.accent)),
        ),
      );
    }
    return Glass(key: const Key('capture-reading'), padding: const EdgeInsets.all(12), child: child);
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
            height: 64,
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
