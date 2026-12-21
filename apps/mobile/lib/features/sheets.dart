import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/notifications.dart';
import '../app/state.dart';
import '../core/models.dart' show NotificationAction;
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'common.dart';
import 'notification_host.dart' show openNotificationUrl;

/// Shown as a button in the list: it does something, or opens a link out (a meeting's Join).
bool _button(NotificationAction a) => a.reply == null && (a.open == null || a.open!.startsWith('http'));

/// A bottom sheet on the current look (spec 0025 rule 2): attached to the bottom edge, radius 26 on top, the
/// big shadow over the scrim. Light: paper (`bg`) so white cards sit on it; dark: `surface` with its highlight.
/// [color]: the sheet's own surface when it isn't paper.
Future<T?> showGlassSheet<T>(BuildContext context, Widget Function(BuildContext) builder, {Color? color}) {
  final look = context.orv;
  return showModalBottomSheet<T>(
    context: context,
    // above the shell's dock, never under it (spec 0012 follow-up)
    useRootNavigator: true,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    barrierColor: look.c.scrim,
    builder: (ctx) => OrvTheme(
      look: look,
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(ctx).bottom),
        child: SheetSurface(
          color: color,
          // list tiles and ripples paint on a transparent Material inside the sheet
          child: Material(
            type: MaterialType.transparency,
            child: SafeArea(top: false, child: builder(ctx)),
          ),
        ),
      ),
    ),
  );
}

/// The sheet's own surface (also used by full-height sheets that are not opened through [showGlassSheet]).
class SheetSurface extends StatelessWidget {
  const SheetSurface({super.key, required this.child, this.color});
  final Widget child;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    const top = BorderRadius.vertical(top: Radius.circular(OrvTokens.radiusXl));
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: color ?? (l.dark ? l.c.surface : l.c.bg),
        shape: RoundedSuperellipseBorder(
          borderRadius: top,
          side: l.dark ? BorderSide(color: l.c.line) : BorderSide.none,
        ),
        shadows: OrvDepth.big(l),
      ),
      child: ClipRSuperellipse(borderRadius: top, child: child),
    );
  }
}

/// The grab handle at the top of a sheet.
class SheetHandle extends StatelessWidget {
  const SheetHandle({super.key});
  @override
  Widget build(BuildContext context) => Center(
    child: Container(
      width: 40,
      height: 5,
      decoration: ShapeDecoration(color: context.orv.c.lineStrong, shape: const StadiumBorder()),
    ),
  );
}

class NotificationsSheet extends ConsumerWidget {
  const NotificationsSheet({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final items = ref.watch(notificationsProvider);
    final ctl = ref.read(notificationsProvider.notifier);
    final now = ref.watch(clockProvider)();
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.75),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 12, 8),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(header: true, child: Text('Notifications', style: OrvText.heading(l))),
                ),
                if (items.isNotEmpty)
                  OrvButton(label: 'Clear all', small: true, variant: ButtonVariant.ghost, onPressed: ctl.dismissAll),
              ],
            ),
          ),
          if (items.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 24, 20, 36),
              child: Column(
                children: [
                  Icon(LucideIcons.bellOff, color: l.c.text2),
                  const SizedBox(height: 8),
                  Text('All quiet', style: OrvText.heading(l)),
                  Text('Nothing needs you right now.', style: OrvText.muted(l)),
                ],
              ),
            )
          else
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                itemCount: items.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (context, i) {
                  final n = items[i];
                  return Dismissible(
                    key: ValueKey(n.id),
                    direction: DismissDirection.endToStart,
                    onDismissed: (_) => ctl.dismiss(n.id).catchError((Object _) {}),
                    child: OrvModule(
                      module: n.module,
                      child: Glass(
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Padding(
                              padding: const EdgeInsets.only(top: 6, right: 10),
                              child: Container(
                                width: 8,
                                height: 8,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: n.readAt == null ? context.orv.c.accentFill : Colors.transparent,
                                ),
                              ),
                            ),
                            Expanded(
                              child: GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                onTap: () {
                                  unawaited(ctl.markRead(n.id).catchError((Object _) {}));
                                  if (n.url != null) {
                                    Navigator.of(context).pop();
                                    unawaited(openNotificationUrl(ref, n.url!));
                                  }
                                },
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(n.title, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                                    if (n.body.isNotEmpty) Text(n.body, style: OrvText.muted(l)),
                                    const SizedBox(height: 2),
                                    Text(
                                      timeAgo(n.createdAt, now),
                                      style: OrvText.caption(l).copyWith(color: l.c.text3),
                                    ),
                                    if (n.actions.any(_button))
                                      Padding(
                                        padding: const EdgeInsets.only(top: 6),
                                        child: Wrap(
                                          spacing: 6,
                                          runSpacing: 6,
                                          children: [
                                            for (final a in n.actions.where(_button))
                                              OrvButton(
                                                label: a.label,
                                                small: true,
                                                variant: a.id == 'done' || a.id == 'join'
                                                    ? ButtonVariant.primary
                                                    : ButtonVariant.secondary,
                                                onPressed: () async {
                                                  if (a.open != null) {
                                                    unawaited(ctl.markRead(n.id).catchError((Object _) {}));
                                                    return openNotificationUrl(ref, a.open!);
                                                  }
                                                  final toaster = Toaster.of(context);
                                                  final ok = await ctl.act(n.id, a.id);
                                                  if (!ok) toaster.show('That didn’t work', tone: ToastTone.danger);
                                                },
                                              ),
                                          ],
                                        ),
                                      ),
                                    for (final a in n.actions.where((a) => a.reply != null))
                                      ReplyField(
                                        label: '${a.label} to ${n.title}',
                                        hint: a.reply!,
                                        onSend: (text) => ctl.act(n.id, a.id, text: text),
                                      ),
                                  ],
                                ),
                              ),
                            ),
                            Semantics(
                              container: true,
                              button: true,
                              label: 'Dismiss ${n.title}',
                              child: GestureDetector(
                                onTap: () => ctl.dismiss(n.id).catchError((Object _) {}),
                                child: Padding(
                                  padding: const EdgeInsets.all(6),
                                  child: Icon(LucideIcons.x, size: 18, color: l.c.text2),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    );
  }
}

/// A form in a sheet with its actions pinned at the bottom (spec 0007 B): the fields scroll, Save never does.
/// Capped at 90% of the screen so the sheet never covers everything.
class StickySheet extends StatelessWidget {
  const StickySheet({super.key, required this.title, required this.children, required this.footer, this.trailing});
  final String title;
  final List<Widget> children;
  final Widget footer;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final max = MediaQuery.sizeOf(context).height * 0.9 - MediaQuery.viewInsetsOf(context).bottom;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: max.clamp(240, double.infinity)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 10, 12, 4),
            child: Column(
              children: [
                const SheetHandle(),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(child: Text(title, style: OrvText.heading(l))),
                    ?trailing,
                  ],
                ),
              ],
            ),
          ),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ),
          DecoratedBox(
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 10), child: footer),
          ),
        ],
      ),
    );
  }
}

/// A short typed answer to a notification ("food", "split 3", "not mine"); the keyboard's send button sends.
class ReplyField extends StatefulWidget {
  const ReplyField({super.key, required this.label, required this.hint, required this.onSend});
  final String label;
  final String hint;
  final Future<bool> Function(String text) onSend;
  @override
  State<ReplyField> createState() => _ReplyFieldState();
}

class _ReplyFieldState extends State<ReplyField> {
  final _c = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final t = _c.text.trim();
    if (t.isEmpty || _busy) return;
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    final ok = await widget.onSend(t);
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _c.clear();
    } else {
      toaster.show('That didn’t work', tone: ToastTone.danger);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        children: [
          Expanded(
            child: FocusRing(
              radius: OrvTokens.radiusMd,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: TextField(
                key: Key('reply-${widget.label}'),
                controller: _c,
                maxLength: 200,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => _send(),
                style: OrvText.body(l).copyWith(fontSize: 14),
                decoration: bareInput(
                  l,
                  hint: widget.hint,
                  fontSize: 15,
                  padding: const EdgeInsets.symmetric(vertical: 11),
                ).copyWith(counterText: ''),
              ),
            ),
          ),
          const SizedBox(width: 6),
          IconButton.filled(
            tooltip: 'Send reply',
            onPressed: _busy ? null : _send,
            style: IconButton.styleFrom(backgroundColor: l.c.accentFill, shape: smoothShape(OrvTokens.radiusMd)),
            icon: _busy
                ? SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: l.c.onAccent))
                : Icon(LucideIcons.send, size: 16, color: l.c.onAccent),
          ),
        ],
      ),
    );
  }
}
