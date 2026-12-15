import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'glass.dart';
import 'theme.dart';

enum ToastTone { neutral, success, danger, offline }

/// Quiet notifications: a small ink card above the bottom bar, gone in a few seconds — never a banner over
/// what you are reading. Danger uses the alert flood and stays longer; one with an action (Undo) is short.
class Toaster extends StatefulWidget {
  const Toaster({super.key, required this.child});
  final Widget child;

  static ToasterState of(BuildContext context) => context.findAncestorStateOfType<ToasterState>()!;

  /// How far above the bottom edge toasts sit: just over the shell's bar, left of its round button.
  static const double lift = 72;
  static const double clearRight = 84;

  @override
  State<Toaster> createState() => ToasterState();
}

class _Toast {
  _Toast(this.id, this.title, this.body, this.tone, this.action, this.onAction);
  final int id;
  final String title;
  final String? body;
  final ToastTone tone;
  final String? action;
  final VoidCallback? onAction;
}

class ToasterState extends State<Toaster> {
  final _items = <_Toast>[];
  final _timers = <Timer>{};
  var _next = 0;

  @override
  void dispose() {
    for (final t in _timers) {
      t.cancel();
    }
    super.dispose();
  }

  void show(
    String title, {
    String? body,
    ToastTone tone = ToastTone.neutral,
    String? action,
    VoidCallback? onAction,
    Duration? duration,
  }) {
    final t = _Toast(_next++, title, body, tone, action, onAction);
    setState(() {
      _items.add(t);
      if (_items.length > 3) _items.removeAt(0);
    });
    final d =
        duration ??
        (tone == ToastTone.danger
            ? const Duration(seconds: 7)
            : action != null
            ? const Duration(seconds: 4)
            : const Duration(seconds: 3, milliseconds: 200));
    late final Timer timer;
    timer = Timer(d, () {
      _timers.remove(timer);
      if (mounted) setState(() => _items.remove(t));
    });
    _timers.add(timer);
  }

  void _dismiss(_Toast t) => setState(() => _items.remove(t));

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final bottom = MediaQuery.paddingOf(context).bottom + Toaster.lift;
    return Stack(
      children: [
        widget.child,
        Positioned(
          bottom: bottom,
          left: 12,
          right: Toaster.clearRight,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final t in _items)
                TweenAnimationBuilder<double>(
                  key: ValueKey(t.id),
                  tween: Tween(begin: 0, end: 1),
                  duration: context.reduceMotion ? Duration.zero : OrvTokens.durationSlow,
                  curve: springSmooth,
                  builder: (context, v, child) => Opacity(
                    opacity: v.clamp(0, 1),
                    child: Transform.translate(offset: Offset(0, 14 * (1 - v)), child: child),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: IgnorePointer(ignoring: t.action == null, child: _card(l, t)),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _card(OrvLook l, _Toast t) {
    final (bg, fg) = switch (t.tone) {
      ToastTone.danger => (OrvTokens.modules['ipo']!.fill(l.dark), OrvTokens.modules['ipo']!.on(l.dark)),
      ToastTone.offline => (OrvTokens.modules['drop']!.fill(l.dark), OrvTokens.modules['drop']!.on(l.dark)),
      _ => (l.c.ink, l.c.inkOn),
    };
    return Semantics(
      liveRegion: true,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: Container(
          width: double.infinity,
          padding: EdgeInsets.fromLTRB(14, 10, t.action == null ? 14 : 6, 10),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
            boxShadow: floatShadow(l),
          ),
          child: Row(
            children: [
              if (t.tone == ToastTone.success) ...[
                Icon(Icons.check_rounded, size: 18, color: fg),
                const SizedBox(width: 8),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      t.title,
                      style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, color: fg, height: 1.3),
                    ),
                    if (t.body != null)
                      Text(t.body!, style: OrvText.muted(l).copyWith(color: fg.withValues(alpha: 0.78))),
                  ],
                ),
              ),
              if (t.action != null)
                TextButton(
                  onPressed: () {
                    _dismiss(t);
                    t.onAction?.call();
                  },
                  style: TextButton.styleFrom(
                    foregroundColor: fg,
                    textStyle: const TextStyle(fontFamily: fontFamily, fontWeight: FontWeight.w700, fontSize: 13.5),
                    minimumSize: const Size(48, 36),
                  ),
                  child: Text(t.action!),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
