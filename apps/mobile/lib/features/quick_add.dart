import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/smart_add.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../drop/drop.dart' show speechProvider;
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'sheets.dart';
import 'task_sheet.dart';

/// A text field controller that highlights the words ORVYN understood (spec 0026 §5): set [spans] to the
/// character ranges the parser read.
class UnderstoodController extends TextEditingController {
  UnderstoodController({super.text});
  List<(int, int)> _spans = const [];
  set spans(List<(int, int)> v) {
    if (v.length == _spans.length && [for (var i = 0; i < v.length; i++) v[i] == _spans[i]].every((x) => x)) return;
    _spans = v;
    notifyListeners();
  }

  @override
  TextSpan buildTextSpan({required BuildContext context, TextStyle? style, required bool withComposing}) {
    final ranges = [
      for (final (a, b) in _spans)
        if (a >= 0 && b <= text.length && a < b) (a, b),
    ]..sort((x, y) => x.$1.compareTo(y.$1));
    if (ranges.isEmpty || (withComposing && value.composing.isValid && !value.composing.isCollapsed)) {
      return super.buildTextSpan(context: context, style: style, withComposing: withComposing);
    }
    final l = context.orv;
    final hi = (style ?? const TextStyle()).copyWith(
      color: l.c.accentInk,
      backgroundColor: l.c.accentSoft,
      fontWeight: FontWeight.w500,
    );
    final out = <TextSpan>[];
    var i = 0;
    for (final (a, b) in ranges) {
      if (a < i) continue;
      if (a > i) out.add(TextSpan(text: text.substring(i, a)));
      out.add(TextSpan(text: text.substring(a, b), style: hi));
      i = b;
    }
    if (i < text.length) out.add(TextSpan(text: text.substring(i)));
    return TextSpan(style: style, children: out);
  }
}

/// Real examples the empty field rotates through (spec 0026 §5).
const quickAddExamples = [
  'dentist fri 11 for 45m',
  'call mom tmr 6pm',
  'pay rent every 1st !',
  'review PR fri 3-4pm @work',
  'water plants tomorrow',
];

/// Quick add (spec 0012 A4/A5, 0026 §5): type it the way you'd say it; the words ORVYN understood are highlighted
/// and appear as chips above the field, which you can tap to change or × to read literally. No date written → the
/// Inbox (shown as a faint chip), or the picked [day] when Today shows another day. ⤢ opens the full form; the mic
/// speaks.
class QuickAdd extends ConsumerStatefulWidget {
  const QuickAdd({super.key, this.focus = false, this.day});
  final bool focus;

  /// the day Today shows, when it isn't today: a task without a date goes there
  final String? day;
  @override
  ConsumerState<QuickAdd> createState() => QuickAddState();
}

class QuickAddState extends ConsumerState<QuickAdd> {
  final _c = UnderstoodController();
  final _focus = FocusNode();
  ParsedTask? _parsed;
  String _parsedFor = '';
  final _literal = <List<int>>[];
  Timer? _debounce;
  Timer? _rotate;
  int _example = 0;
  bool _listening = false;

  /// a day or time picked from a chip; wins over what the words say
  String? _day;
  TimeOfDay? _time;

  @override
  void initState() {
    super.initState();
    _c.addListener(_onText);
    _focus.addListener(() => setState(() {}));
    _rotate = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && _empty && !_focus.hasFocus) setState(() => _example = (_example + 1) % quickAddExamples.length);
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _rotate?.cancel();
    _focus.dispose();
    _c.dispose();
    super.dispose();
  }

  /// Starts a task with [words] already written (a free gap's + gives `at 3pm `), ready to type the rest.
  void prefill(String words) {
    final t = words.endsWith(' ') ? words : '$words ';
    _c.value = TextEditingValue(text: t, selection: const TextSelection.collapsed(offset: 0));
    _focus.requestFocus();
  }

  bool get _empty => _c.text.trim().isEmpty;
  String _lastText = '';

  void _onText() {
    final text = _c.text;
    if (text == _lastText) return; // a highlight or selection change, not new words
    _lastText = text;
    setState(() {});
    _literal.removeWhere((r) => r[1] > text.length);
    _debounce?.cancel();
    if (text.trim().length < 2) {
      if (_parsed != null) setState(() => _parsed = null);
      _c.spans = const [];
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 220), _parse);
  }

  Future<void> _parse() async {
    final text = _c.text;
    final p = await parseOnline(ref, text, [..._literal]);
    if (!mounted || _c.text != text) return;
    setState(() {
      _parsed = p;
      _parsedFor = text;
    });
    _c.spans = [for (final s in p?.spans ?? const <ParsedSpan>[]) (s.start, s.end)];
  }

  ParsedTask? get _p => _parsedFor == _c.text ? _parsed : null;

  /// The fields to save: the parse, then the chips the person changed, then the picked day for an undated task.
  Map<String, dynamic> _fields(ParsedTask? p) {
    final f = p?.fields() ?? {'title': _c.text.trim()};
    final pickedDay = widget.day;
    // on another day, words without a date (or only a time: "at 3pm") belong to that day
    final wordsDated = p?.spans.any((s) => s.kind == 'date') ?? false;
    final day0 = _day ?? (pickedDay != null && !wordsDated && p?.dueDate == null ? pickedDay : null);
    if (day0 != null || _time != null) {
      final cur = p?.dueAt != null ? DateTime.parse(p!.dueAt!).toLocal() : null;
      final day = day0 ?? (cur != null ? dayKey(cur) : p?.dueDate) ?? dayKey(ref.read(clockProvider)());
      final time = _time ?? (cur != null ? TimeOfDay.fromDateTime(cur) : null);
      final d = DateTime.parse(day);
      if (time != null) {
        f['dueAt'] = DateTime(d.year, d.month, d.day, time.hour, time.minute).toUtc().toIso8601String();
        f['dueDate'] = null;
      } else {
        f['dueAt'] = null;
        f['dueDate'] = day;
      }
    }
    return f;
  }

  void _reset() {
    _c.clear();
    _c.spans = const [];
    _literal.clear();
    setState(() {
      _parsed = null;
      _day = null;
      _time = null;
    });
  }

  bool _reading = false;

  Future<void> _add() async {
    if (_empty || _reading) return;
    unawaited(HapticFeedback.lightImpact());
    var p = _p;
    // sent before the words were read (a fast tap, a slow network): read them now rather than save them raw
    if (p == null) {
      _debounce?.cancel();
      setState(() => _reading = true);
      p = await parseOnline(ref, _c.text, [..._literal]).timeout(const Duration(seconds: 6), onTimeout: () => null);
      if (!mounted) return;
      setState(() => _reading = false);
    }
    // still nothing (offline): the words as typed, in the Inbox
    if (p != null && looksUnread(p)) p = await parseOnline(ref, _c.text, [..._literal], ai: true) ?? p;
    final f = _fields(p);
    final title = f['title'] as String;
    await ref.read(todayActionsProvider).addParsed(f, newProject: p?.projectName);
    if (!mounted) return;
    final now = ref.read(clockProvider)();
    final day = f['dueAt'] != null ? dayKey(DateTime.parse(f['dueAt'] as String).toLocal()) : f['dueDate'] as String?;
    Toaster.of(context).show(
      day == null ? 'In your Inbox' : 'Added for ${dayWords(day, now).toLowerCase()}',
      body: title,
      tone: ToastTone.success,
    );
    _reset();
  }

  Future<void> _expand() async {
    final p = _p;
    final f = _empty ? <String, dynamic>{if (widget.day != null) 'dueDate': widget.day} : _fields(p);
    if (p?.projectName != null) f['_newProject'] = p!.projectName;
    _focus.unfocus();
    await openTaskSheet(context, null, initial: f);
    if (mounted && !_empty) _reset();
  }

  Future<void> _speak() async {
    setState(() => _listening = true);
    unawaited(HapticFeedback.mediumImpact());
    final words = await ref.read(speechProvider).listen();
    if (!mounted) return;
    setState(() => _listening = false);
    if (words != null && words.trim().isNotEmpty) {
      final t = _c.text.trim().isEmpty ? words.trim() : '${_c.text.trimRight()} ${words.trim()}';
      _c.value = TextEditingValue(
        text: t,
        selection: TextSelection.collapsed(offset: t.length),
      );
      _focus.requestFocus();
    }
  }

  Future<void> _pickDay() async {
    final now = ref.read(clockProvider)();
    final d = await showDatePicker(
      context: context,
      initialDate: widget.day != null ? DateTime.parse(widget.day!) : now,
      firstDate: now.subtract(const Duration(days: 30)),
      lastDate: now.add(const Duration(days: 365 * 5)),
    );
    if (d != null) setState(() => _day = dayKey(d));
  }

  Future<void> _pickTime() async {
    final t = await showTimePicker(context: context, initialTime: _time ?? const TimeOfDay(hour: 10, minute: 0));
    if (t != null) setState(() => _time = t);
  }

  void _tips() => showGlassSheet<void>(
    context,
    (_) => QuickAddTips(
      onUse: (s) {
        _c.text = s;
        _c.selection = TextSelection.collapsed(offset: s.length);
        _focus.requestFocus();
      },
    ),
  );

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final loc = MaterialLocalizations.of(context);
    final now = ref.watch(clockProvider)();
    final p = _p;
    final focused = _focus.hasFocus;
    final hasDay = _day != null || widget.day != null || (p != null && (p.dueAt != null || p.dueDate != null));

    IconData iconOf(String kind) => switch (kind) {
      'date' => LucideIcons.calendar,
      'time' => LucideIcons.clock,
      'duration' => LucideIcons.timer,
      'repeat' => LucideIcons.repeat,
      'priority' => LucideIcons.flag,
      'project' => LucideIcons.folder,
      'tag' => LucideIcons.hash,
      'deadline' => LucideIcons.flagTriangleRight,
      'notes' => LucideIcons.stickyNote,
      _ => LucideIcons.sparkle,
    };

    final chips = <Widget>[
      if (p != null)
        for (final s in p.spans)
          if (!(s.kind == 'date' && _day != null) && !(s.kind == 'time' && _time != null))
            _Understood(
              icon: iconOf(s.kind),
              label: chipLabel(
                s,
                p,
                (d) => dayWords(dayKey(d), now),
                (t) => loc.formatTimeOfDay(TimeOfDay.fromDateTime(t)),
              ),
              tone: s.kind == 'priority'
                  ? [c.text2, c.text2, c.warning, c.danger][p.priority.clamp(0, 3)]
                  : (s.kind == 'deadline' ? c.warning : null),
              onTap: switch (s.kind) {
                'date' => _pickDay,
                'time' => _pickTime,
                _ => _expand,
              },
              onRemove: () {
                _literal.add([s.start, s.end]);
                _parse();
              },
              removeLabel: 'Not a ${s.kind}: “${s.text}”',
            ),
      if (_day != null)
        _Understood(
          icon: LucideIcons.calendar,
          label: dayWords(_day!, now),
          onTap: _pickDay,
          onRemove: () => setState(() => _day = null),
          removeLabel: 'Clear the day',
        ),
      if (_time != null)
        _Understood(
          icon: LucideIcons.clock,
          label: loc.formatTimeOfDay(_time!),
          onTap: _pickTime,
          onRemove: () => setState(() => _time = null),
          removeLabel: 'Clear the time',
        ),
      if (!_empty && !hasDay) _GhostChip(icon: LucideIcons.inbox, label: 'Inbox · pick a day', onTap: _pickDay),
      if (!_empty && widget.day != null && _day == null && !(p != null && (p.dueAt != null || p.dueDate != null)))
        _GhostChip(icon: LucideIcons.calendar, label: dayWords(widget.day!, now), onTap: _pickDay),
    ];

    // the chips ride in a row above the field (it sits at the bottom of the screen)
    final above = chips.isNotEmpty
        ? Semantics(
            container: true,
            label: 'Understood',
            explicitChildNodes: true,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 2),
              child: Row(
                children: [
                  if (p != null && p.spans.isNotEmpty && p.title != _c.text.trim())
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 180),
                        child: Text(
                          p.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: c.text),
                        ),
                      ),
                    ),
                  for (final w in chips) Padding(padding: const EdgeInsets.only(right: 6), child: w),
                ],
              ),
            ),
          )
        : (focused && _empty
              ? Align(
                  alignment: Alignment.centerLeft,
                  child: Semantics(
                    button: true,
                    label: 'How to write it',
                    excludeSemantics: true,
                    child: GestureDetector(
                      onTap: _tips,
                      child: Container(
                        height: 30,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: ShapeDecoration(
                          color: c.surface,
                          shape: smoothShape(OrvTokens.radiusSm, side: BorderSide(color: c.line)),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(LucideIcons.info, size: 13, color: c.text3),
                            const SizedBox(width: 6),
                            Text(
                              'when · time · for 30m · !! · @project · #tag · by fri',
                              style: OrvText.caption(l).copyWith(color: c.text2),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                )
              : null);

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AnimatedSize(
          duration: OrvTokens.durationBase,
          curve: springSmooth,
          alignment: Alignment.bottomCenter,
          child: above == null
              ? const SizedBox(width: double.infinity)
              : Padding(padding: const EdgeInsets.only(bottom: 8), child: above),
        ),
        AnimatedContainer(
          duration: OrvTokens.durationFast,
          height: OrvTokens.sizeLg,
          padding: const EdgeInsets.only(left: 14, right: 5),
          decoration: ShapeDecoration(
            color: l.dark ? c.raised : c.surface,
            shape: smoothShape(
              OrvTokens.radiusMd,
              side: BorderSide(
                color: focused ? c.accentFill : (l.dark ? c.lineStrong : c.line),
                width: focused ? 1.5 : 1,
              ),
            ),
            shadows: [
              ...OrvDepth.float(l),
              if (focused) BoxShadow(color: c.ring, spreadRadius: 3),
            ],
          ),
          child: Row(
            children: [
              Icon(_empty ? LucideIcons.plus : LucideIcons.sparkles, color: _empty ? c.text2 : c.accentInk, size: 18),
              const SizedBox(width: 10),
              Expanded(
                child: TextField(
                  key: const Key('quick-add'),
                  controller: _c,
                  focusNode: _focus,
                  autofocus: widget.focus,
                  textInputAction: TextInputAction.done,
                  textCapitalization: TextCapitalization.sentences,
                  onSubmitted: (_) => _add(),
                  style: OrvText.body(l).copyWith(fontSize: 15),
                  decoration: bareInput(
                    l,
                    hint: _listening ? 'Listening…' : quickAddExamples[_example],
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
              Tooltip(
                message: _empty ? 'New task with all the details' : 'Open the full form',
                child: OrvIconButton(
                  key: const Key('quick-add-expand'),
                  icon: LucideIcons.maximize2,
                  label: _empty ? 'New task with all the details' : 'Open the full form',
                  size: OrvTokens.sizeSm,
                  bare: true,
                  color: c.text3,
                  onTap: _expand,
                ),
              ),
              AnimatedSwitcher(
                duration: OrvTokens.durationFast,
                transitionBuilder: (w, a) => ScaleTransition(scale: a, child: w),
                child: _empty
                    ? Padding(
                        key: const ValueKey('mic'),
                        padding: const EdgeInsets.only(left: 2),
                        child: _SquareButton(
                          label: _listening ? 'Listening' : 'Speak a task',
                          fill: _listening ? c.accentFill : c.sunken,
                          onTap: _listening ? null : _speak,
                          child: Icon(LucideIcons.mic, size: 17, color: _listening ? c.onAccent : c.text2),
                        ),
                      )
                    : Padding(
                        key: const ValueKey('add'),
                        padding: const EdgeInsets.only(left: 2),
                        child: _SquareButton(
                          label: 'Add task',
                          fill: c.accentFill,
                          onTap: _add,
                          child: _reading
                              ? SizedBox.square(
                                  dimension: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2, color: c.onAccent),
                                )
                              : Icon(LucideIcons.arrowUp, size: 18, color: c.onAccent),
                        ),
                      ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// A 38 square button inside the quick-add bar (a 44 touch target with the bar's own padding).
class _SquareButton extends StatelessWidget {
  const _SquareButton({required this.label, required this.fill, required this.onTap, required this.child});
  final String label;
  final Color fill;
  final VoidCallback? onTap;
  final Widget child;
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    button: true,
    label: label,
    excludeSemantics: true,
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: SizedBox(
        width: OrvTokens.sizeTouch,
        height: OrvTokens.sizeTouch,
        child: Center(
          child: Container(
            width: 38,
            height: 38,
            alignment: Alignment.center,
            decoration: ShapeDecoration(color: fill, shape: smoothShape(OrvTokens.radiusSm)),
            child: child,
          ),
        ),
      ),
    ),
  );
}

class _Understood extends StatelessWidget {
  const _Understood({
    required this.icon,
    required this.label,
    required this.onTap,
    required this.onRemove,
    required this.removeLabel,
    this.tone,
  });
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final VoidCallback onRemove;
  final String removeLabel;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final fg = tone ?? l.c.accentInk;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0.85, end: 1),
      duration: context.reduceMotion ? Duration.zero : OrvTokens.durationBase,
      curve: springSnappy,
      builder: (_, s, child) => Transform.scale(scale: s, child: child),
      child: Container(
        height: 30,
        padding: const EdgeInsets.only(left: 9),
        decoration: ShapeDecoration(
          color: tone == null ? l.c.accentSoft : l.tint(tone!),
          shape: smoothShape(OrvTokens.radiusSm),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            GestureDetector(
              onTap: onTap,
              child: Row(
                children: [
                  Icon(icon, size: 13, color: fg),
                  const SizedBox(width: 5),
                  Text(
                    label,
                    style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: fg),
                  ),
                ],
              ),
            ),
            Semantics(
              container: true,
              button: true,
              label: removeLabel,
              excludeSemantics: true,
              child: GestureDetector(
                onTap: onRemove,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(4, 4, 7, 4),
                  child: Icon(LucideIcons.x, size: 12, color: fg.withValues(alpha: 0.7)),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _GhostChip extends StatelessWidget {
  const _GhostChip({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: ShapeDecoration(
            color: l.c.surface,
            shape: smoothShape(OrvTokens.radiusSm, side: BorderSide(color: l.c.line)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 13, color: l.c.text3),
              const SizedBox(width: 5),
              Text(label, style: OrvText.muted(l).copyWith(fontSize: 12.5, color: l.c.text3)),
            ],
          ),
        ),
      ),
    );
  }
}

/// The short way to write a task, with examples to try (spec 0012 A4).
class QuickAddTips extends StatelessWidget {
  const QuickAddTips({super.key, required this.onUse});
  final ValueChanged<String> onUse;
  static const _rows = [
    (LucideIcons.calendar, 'When', 'today · tmr · fri · next mon · 22 nov · in 3 days · kal · parso'),
    (LucideIcons.clock, 'Time', '3pm · 3 PM · 3:30pm · 15:00 · at 6 · shaam 6 baje'),
    (LucideIcons.timer, 'Duration', 'for 45m · 1h · 1h30 · 1.5h — or a range: 3-4pm'),
    (LucideIcons.flag, 'Priority', '! low · !! medium · !!! high · p1 · urgent'),
    (LucideIcons.folder, 'Project', '@work (a new name offers to make it)'),
    (LucideIcons.hash, 'Tags', '#design #frontend'),
    (LucideIcons.flagTriangleRight, 'Deadline', 'by fri · due 30 nov · deadline mon'),
    (LucideIcons.repeat, 'Repeat', 'every day · weekdays · every mon · every 1st'),
    (LucideIcons.stickyNote, 'Notes', 'everything after //'),
  ];
  static const _examples = [
    'call mom tmr 6pm for 15m !! @home // ask about the trip',
    'review PR fri 3-4pm @work #frontend by mon',
    'pay rent every 1st !',
  ];

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return StickySheet(
      title: 'Write it the way you say it',
      footer: Text(
        'No day written → it waits in your Inbox. Tap a chip to change it; × reads those words literally.',
        style: OrvText.muted(l).copyWith(fontSize: 12),
      ),
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: l.c.raised, borderRadius: BorderRadius.circular(OrvTokens.radiusMd)),
          child: Text(
            'what  when  time  [for 30m]  [!!]  [@project]  [#tag]  [by fri]  [// notes]',
            style: OrvText.body(l).copyWith(fontFamily: monoFamily, fontSize: 12.5),
          ),
        ),
        const SizedBox(height: 12),
        for (final (icon, name, how) in _rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(icon, size: 16, color: l.accent),
                const SizedBox(width: 10),
                SizedBox(
                  width: 72,
                  child: Text(name, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                ),
                Expanded(child: Text(how, style: OrvText.muted(l))),
              ],
            ),
          ),
        const SizedBox(height: 10),
        const SectionLabel('Try one'),
        const SizedBox(height: 6),
        for (final e in _examples)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: InkWell(
              borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
              onTap: () {
                Navigator.of(context).pop();
                onUse(e);
              },
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
                  border: Border.all(color: l.c.line),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(e, style: OrvText.body(l).copyWith(fontFamily: monoFamily, fontSize: 12.5)),
                    ),
                    Icon(LucideIcons.cornerDownLeft, size: 15, color: l.c.text3),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }
}
