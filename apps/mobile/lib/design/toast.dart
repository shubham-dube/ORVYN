import 'dart:async';

import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'theme.dart';

enum ToastTone { neutral, success, danger }

/// Quiet notes (spec 0025 Feedback): an ink card (`inverse`) at the top, with an Undo when there is one to take.
/// Never a banner over content; it goes by itself.
class Toaster extends StatefulWidget {
  const Toaster({super.key, required this.child});
  final Widget child;

  static ToasterState of(BuildContext context) => context.findAncestorStateOfType<ToasterState>()!;

  @override
  State<Toaster> createState() => ToasterState();
}

class _Toast {
  _Toast(this.id, this.title, this.body, this.tone, this.action, this.onAction, this.low);
  final int id;
  final String title;
  final String? body;
  final ToastTone tone;
  final String? action;
  final VoidCallback? onAction;
  final bool low;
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

  /// [action] (e.g. "Undo") shows a button that runs [onAction] and closes the note.
  /// [low]: just above the pinned quick add, in reach of the thumb that caused it (Today, spec 0033); a new one takes
  /// the place of the one before.
  void show(
    String title, {
    String? body,
    ToastTone tone = ToastTone.neutral,
    String? action,
    VoidCallback? onAction,
    bool low = false,
  }) {
    final t = _Toast(_next++, title, body, tone, action, onAction, low);
    setState(() {
      if (low) _items.removeWhere((x) => x.low);
      _items.add(t);
      if (_items.length > 3) _items.removeAt(0);
    });
    late final Timer timer;
    timer = Timer(Duration(seconds: action == null ? 5 : 6), () {
      _timers.remove(timer);
      if (mounted) setState(() => _items.remove(t));
    });
    _timers.add(timer);
  }

  void _close(_Toast t) => setState(() => _items.remove(t));

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    return Stack(
      children: [
        widget.child,
        // toasts never block what is under them (the bell sits up there too); only an Undo takes a tap
        Positioned(top: mq.padding.top + 8, left: 12, right: 12, child: _list(context, low: false)),
        Positioned(
          bottom: mq.viewInsets.bottom > 0 ? mq.viewInsets.bottom + 72 : mq.padding.bottom + 146,
          left: 16,
          right: 16,
          child: _list(context, low: true),
        ),
      ],
    );
  }

  Widget _list(BuildContext context, {required bool low}) {
    final l = context.orv;
    final c = l.c;
    // marks on the ink card use the other mode's colours (they are made for that surface)
    final other = l.dark ? OrvTokens.light : OrvTokens.dark;
    // the overlay sits above every page's Material, and text without one is underlined in yellow
    return Material(
      type: MaterialType.transparency,
      child: Column(
        children: [
          for (final t in _items.where((t) => t.low == low))
            TweenAnimationBuilder<double>(
              key: ValueKey(t.id),
              tween: Tween(begin: 0, end: 1),
              duration: context.reduceMotion ? OrvTokens.durationFast : OrvTokens.durationSlow,
              curve: springSmooth,
              builder: (context, v, child) => Opacity(
                opacity: v.clamp(0, 1),
                child: Transform.translate(
                  offset: Offset(0, context.reduceMotion ? 0 : (low ? 12 : -12) * (1 - v)),
                  child: child,
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: IgnorePointer(
                  ignoring: t.action == null,
                  child: Semantics(
                    liveRegion: true,
                    child: Container(
                      width: double.infinity,
                      constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
                      padding: EdgeInsets.fromLTRB(14, 10, t.action == null ? 14 : 8, 10),
                      decoration: ShapeDecoration(
                        color: c.inverse,
                        shape: smoothShape(OrvTokens.radiusMd),
                        shadows: OrvDepth.float(l),
                      ),
                      child: Row(
                        children: [
                          if (t.tone != ToastTone.neutral) ...[
                            Icon(
                              t.tone == ToastTone.success ? LucideIcons.circleCheck : LucideIcons.circleAlert,
                              size: 18,
                              color: t.tone == ToastTone.success ? other.success : other.danger,
                            ),
                            const SizedBox(width: 10),
                          ],
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  t.title,
                                  style: OrvText.callout(l).copyWith(color: c.onInverse, fontWeight: FontWeight.w500),
                                ),
                                if (t.body != null)
                                  Text(
                                    t.body!,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: OrvText.small(l).copyWith(color: other.text2),
                                  ),
                              ],
                            ),
                          ),
                          if (t.action != null)
                            Semantics(
                              container: true, // its own thing to press, not part of the message
                              button: true,
                              label: t.action,
                              excludeSemantics: true,
                              child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  _close(t);
                                  t.onAction?.call();
                                },
                                child: Container(
                                  height: OrvTokens.sizeSm,
                                  margin: const EdgeInsets.only(left: 8),
                                  padding: const EdgeInsets.symmetric(horizontal: 12),
                                  alignment: Alignment.center,
                                  decoration: ShapeDecoration(
                                    color: c.onInverse.withValues(alpha: 0.12),
                                    shape: smoothShape(OrvTokens.radiusSm),
                                  ),
                                  child: Text(
                                    t.action!,
                                    style: OrvText.small(l).copyWith(color: c.onInverse, fontWeight: FontWeight.w600),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
