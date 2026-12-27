import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/home_widget.dart';
import '../capture/capture_actions.dart';
import '../capture/upload_queue.dart';
import '../drop/drop.dart';
import '../app/notifications.dart';
import '../app/state.dart';
import '../design/theme.dart';
import '../design/controls.dart';
import 'capture.dart';
import 'launcher.dart';
import 'share_sheet.dart';
import 'sheets.dart';
import 'today_header.dart';

/// The signed-in frame: content, the floating dock in thumb reach with Capture in the middle, a bell up top.
class Shell extends ConsumerStatefulWidget {
  const Shell({super.key, required this.child, required this.location});
  final Widget child;
  final String location;
  @override
  ConsumerState<Shell> createState() => _ShellState();
}

class _ShellState extends ConsumerState<Shell> with WidgetsBindingObserver {
  StreamSubscription<Uri?>? _widget;
  StreamSubscription<void>? _shares;
  bool _scrolled = false;

  /// every screen's scroll view starts 56 down, clear of this band
  static const _topBand = 56.0;

  @override
  void initState() {
    super.initState();
    // the home-screen widget: the list opens Today, "+" opens it ready to type
    _widget = ref.read(widgetClicksProvider).listen((u) {
      final route = routeForWidgetUri(u);
      if (route != null && mounted) context.go(route);
    });
    // shared to ORVYN from another app: the Share to ORVYN sheet (spec 0028 §F), no forced jump to Drop
    Future<void> takeShare() async {
      final s = ref.read(sessionProvider);
      if (s is! SignedIn) return;
      final shared = await ref.read(shareChannelProvider).take();
      if (shared == null || shared.isEmpty || !mounted) return;
      await openShareSheet(context, shared);
    }

    unawaited(takeShare());
    _shares = ref.read(shareChannelProvider).arrived.listen((_) => unawaited(takeShare()));
    // photos and files kept while offline go up when there is a connection (on open, on return, every few minutes)
    WidgetsBinding.instance.addObserver(this);
    unawaited(_flushUploads());
    _flush = Timer.periodic(const Duration(minutes: 3), (_) => unawaited(_flushUploads()));
  }

  Timer? _flush;

  Future<void> _flushUploads() async {
    final s = ref.read(sessionProvider);
    if (s is! SignedIn || !s.me.can('drop')) return;
    try {
      await ref.read(uploadQueueProvider).flush(ref.read(dropActionsProvider));
    } catch (_) {
      // tried again later
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_flushUploads());
  }

  void _openCapture({bool listen = false, String? start}) =>
      showGlassSheet<void>(context, (_) => CaptureSheet(listen: listen, start: start));

  @override
  void dispose() {
    _widget?.cancel();
    _shares?.cancel();
    _flush?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // a shortcut, the Quick Settings tile or the widget's + asked for Capture
    ref.listen(captureRequestProvider, (_, r) {
      if (r == null) return;
      _openCapture(listen: r.mode == 'voice', start: r.mode.isEmpty ? null : r.mode);
    });
    final unread = ref.watch(notificationsProvider).where((n) => n.readAt == null).length;
    final session = ref.watch(sessionProvider);
    final canToday = session is SignedIn && session.me.can('today');
    final canMoney = session is SignedIn && session.me.can('money');
    final loc = widget.location;
    return Scaffold(
      extendBody: true,
      body: SafeArea(
        bottom: false,
        child: Stack(
          children: [
            Positioned.fill(
              child: NotificationListener<ScrollUpdateNotification>(
                onNotification: (n) {
                  if (n.depth == 0 && n.metrics.axis == Axis.vertical) {
                    final under = n.metrics.pixels > 8;
                    if (under != _scrolled) setState(() => _scrolled = under);
                  }
                  return false;
                },
                child: widget.child,
              ),
            ),
            // the top band: paper behind the bell and the avatar, so scrolled content passes under it cleanly.
            // Money and IPO draw their own headers, so they have none.
            if (!loc.startsWith('/money') && !loc.startsWith('/ipo'))
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                height: _topBand,
                child: IgnorePointer(
                  child: AnimatedContainer(
                    duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
                    decoration: BoxDecoration(
                      color: context.orv.c.bg,
                      border: Border(bottom: BorderSide(color: _scrolled ? context.orv.c.line : Colors.transparent)),
                    ),
                  ),
                ),
              ),
            if (loc.startsWith('/today'))
              const Positioned(
                top: 0,
                left: 18,
                right: 10 + 2 * OrvTokens.sizeTouch,
                height: _topBand,
                child: Align(alignment: Alignment.centerLeft, child: TodayTitle()),
              ),
            // the bell and the avatar are Home's alone (spec 0025 Navigation)
            if (loc == '/')
              Positioned(
                top: (_topBand - OrvTokens.sizeTouch) / 2,
                right: 10,
                child: Row(
                  children: [
                    OrvIconButton(
                      icon: LucideIcons.bell,
                      label: unread > 0 ? 'Notifications, $unread unread' : 'Notifications',
                      badge: unread,
                      onTap: () => showGlassSheet<void>(context, (_) => const NotificationsSheet()),
                    ),
                    Semantics(
                      container: true,
                      button: true,
                      label: 'Settings',
                      excludeSemantics: true,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => context.go('/settings'),
                        child: SizedBox.square(
                          dimension: OrvTokens.sizeTouch,
                          child: Center(
                            child: OrvAvatar(
                              name: session is SignedIn
                                  ? (session.me.name.isEmpty ? session.me.email : session.me.name)
                                  : '?',
                              size: 36,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(OrvTokens.space4, 0, OrvTokens.space4, OrvTokens.space4),
        child: Dock(
          children: [
            DockItem(icon: LucideIcons.house, label: 'Home', active: loc == '/', onTap: () => context.go('/')),
            if (canToday)
              DockItem(
                icon: LucideIcons.calendarCheck,
                label: 'Today',
                active: loc.startsWith('/today'),
                onTap: () => context.go('/today'),
              ),
            CaptureButton(onTap: _openCapture, onHold: () => _openCapture(listen: true)),
            if (canMoney)
              DockItem(
                icon: LucideIcons.wallet,
                label: 'Money',
                active: loc.startsWith('/money'),
                onTap: () => context.go('/money'),
              ),
            DockItem(
              icon: _spacesIcon(loc),
              label: 'Spaces',
              active: moreRoutes.any(loc.startsWith),
              onTap: () => showGlassSheet<void>(context, (_) => SpacesSheet(location: loc)),
            ),
          ],
        ),
      ),
    );
  }
}

/// A section other than Home (spec 0025 Navigation): Back first closes what is open on top of it, then goes Home,
/// never out of the app. Sections are reached with go(), which leaves nothing under them to go back to.
class BackToHome extends StatelessWidget {
  const BackToHome({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) context.go('/');
    },
    child: child,
  );
}

/// The Spaces slot shows the place you are in, so you always know where you are.
IconData _spacesIcon(String location) {
  for (final m in launcherModules) {
    if (moreRoutes.contains(m.route) && location.startsWith(m.route)) return m.icon;
  }
  return LucideIcons.layoutGrid;
}

/// The floating dock (spec 0025 Navigation): 64 high, radius 26, 16 from the edges. Light: ink; dark: raised with
/// a strong hairline.
class Dock extends StatelessWidget {
  const Dock({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Container(
      height: OrvTokens.sizeDock,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: ShapeDecoration(
        color: l.dark ? l.c.raised : l.c.inverse,
        shape: smoothShape(OrvTokens.radiusXl, side: l.dark ? BorderSide(color: l.c.lineStrong) : BorderSide.none),
        shadows: OrvDepth.float(l),
      ),
      child: Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: children),
    );
  }
}

class DockItem extends StatelessWidget {
  const DockItem({super.key, required this.icon, required this.label, required this.active, required this.onTap});
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final ink = l.dark ? l.c.text : l.c.onInverse;
    final c = active ? ink : ink.withValues(alpha: 0.62);
    return Semantics(
      container: true,
      button: true,
      selected: active,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        child: SizedBox(
          width: 58,
          height: OrvTokens.sizeDock,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, color: c, size: 22),
              const SizedBox(height: 3),
              Text(
                label,
                maxLines: 1,
                style: OrvTokens.label.copyWith(
                  fontFamily: fontFamily,
                  letterSpacing: 0,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                  color: c,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The middle of the dock: tap to capture by typing, hold to speak (the Orb's jobs, ADR-0020).
class CaptureButton extends StatefulWidget {
  const CaptureButton({super.key, required this.onTap, required this.onHold});
  final VoidCallback onTap;
  final VoidCallback onHold;
  @override
  State<CaptureButton> createState() => _CaptureButtonState();
}

class _CaptureButtonState extends State<CaptureButton> {
  bool _down = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      label: 'Capture',
      hint: 'Tap to type, hold to speak',
      excludeSemantics: true,
      onLongPress: widget.onHold,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _down = true),
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onTap: () {
          HapticFeedback.lightImpact();
          widget.onTap();
        },
        onLongPress: () {
          setState(() => _down = false);
          HapticFeedback.heavyImpact();
          widget.onHold();
        },
        child: AnimatedScale(
          scale: _down ? 0.92 : 1,
          duration: OrvTokens.durationFast,
          curve: springSnappy,
          child: Container(
            width: 52,
            height: 52,
            decoration: ShapeDecoration(color: l.c.accentFill, shape: smoothShape(OrvTokens.radiusLg)),
            child: Icon(LucideIcons.plus, color: l.c.onAccent, size: 26),
          ),
        ),
      ),
    );
  }
}
