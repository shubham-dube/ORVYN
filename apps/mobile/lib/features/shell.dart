import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/home_widget.dart';
import '../core/models.dart' show Me;
import '../drop/drop.dart';
import '../app/notifications.dart';
import '../app/state.dart';
import '../design/orb.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../design/controls.dart';
import '../design/flood.dart';
import 'launcher.dart';
import 'sheets.dart';

/// The signed-in frame (ADR-0020): content under a status bar in the place's colour, a bar of four places,
/// the round ink button in thumb reach, and the bell and you up top.
class Shell extends ConsumerStatefulWidget {
  const Shell({super.key, required this.child, required this.location});
  final Widget child;
  final String location;
  @override
  ConsumerState<Shell> createState() => _ShellState();
}

class _ShellState extends ConsumerState<Shell> {
  StreamSubscription<Uri?>? _widget;
  StreamSubscription<void>? _shares;

  @override
  void initState() {
    super.initState();
    // the home-screen widget: the list opens Today, "+" opens it ready to type
    _widget = ref.read(widgetClicksProvider).listen((u) {
      final route = routeForWidgetUri(u);
      if (route != null && mounted) context.go(route);
    });
    // shared to ORVYN from another app: it becomes a Drop item
    Future<void> takeShare() async {
      final s = ref.read(sessionProvider);
      if (s is! SignedIn || !s.me.can('drop')) return;
      final shared = await ref.read(shareChannelProvider).take();
      if (shared == null || !mounted) return;
      final toaster = Toaster.of(context);
      try {
        if (await dropShared(ref.read(dropActionsProvider), shared) && mounted) context.go('/drop');
      } catch (_) {
        toaster.show('That couldn’t be dropped', tone: ToastTone.danger);
      }
    }

    unawaited(takeShare());
    _shares = ref.read(shareChannelProvider).arrived.listen((_) => unawaited(takeShare()));
  }

  @override
  void dispose() {
    _widget?.cancel();
    _shares?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final page = context.orv;
    final unread = ref.watch(notificationsProvider).where((n) => n.readAt == null).length;
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final module = moduleAt(widget.location);
    final l = page.withModule(module);
    // the status bar takes the place's colour when the screen opens on its flood
    final strip = floodRoutes.any((r) => r == '/' ? widget.location == '/' : widget.location.startsWith(r))
        ? l.fill
        : l.c.bg;
    final top = MediaQuery.paddingOf(context).top;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: overlayFor(strip),
      child: OrvTheme(
        look: l,
        child: Scaffold(
          extendBody: true,
          backgroundColor: Colors.transparent,
          body: Stack(
            children: [
              Positioned.fill(
                child: Column(
                  children: [
                    AnimatedContainer(duration: OrvTokens.durationBase, height: top, color: strip),
                    Expanded(
                      child: MediaQuery.removePadding(context: context, removeTop: true, child: widget.child),
                    ),
                  ],
                ),
              ),
              Positioned(
                top: top + 9,
                right: 12,
                child: Row(
                  children: [
                    _Bell(count: unread, onTap: () => showGlassSheet<void>(context, (_) => const NotificationsSheet())),
                    const SizedBox(width: 6),
                    Semantics(
                      container: true,
                      button: true,
                      label: 'Settings',
                      excludeSemantics: true,
                      child: GestureDetector(
                        onTap: () => context.go('/settings'),
                        child: OrvAvatar(
                          name: me == null ? '?' : (me.name.isEmpty ? me.email : me.name),
                          size: 38,
                          quiet: true,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Positioned(
                right: 16,
                bottom: MediaQuery.paddingOf(context).bottom + _barHeight + 14,
                child: Orb(onTap: () => showGlassSheet<void>(context, (_) => const CommandSheet())),
              ),
            ],
          ),
          bottomNavigationBar: _BottomBar(location: widget.location, me: me),
        ),
      ),
    );
  }
}

const _barHeight = 62.0;

/// Screens that open on their flood header (the status bar wears their colour).
const floodRoutes = ['/', '/today', '/money', '/ipo', '/drop', '/library', '/vault', '/split', '/brief'];

/// The place a route belongs to, for its colour.
String moduleAt(String location) {
  if (location == '/') return 'core';
  for (final m in launcherModules) {
    if (location.startsWith(m.route)) {
      return switch (m.key) {
        'people' || 'settings' => 'core',
        _ => m.key,
      };
    }
  }
  return 'core';
}

/// Four places in thumb reach: Home, Today, Money and Spaces — which shows the place you are in when it is
/// one of the others. The selected one sits in a pill of its own colour.
class _BottomBar extends StatelessWidget {
  const _BottomBar({required this.location, required this.me});
  final String location;
  final Me? me;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final current = launcherModules
        .where((m) => moreRoutes.contains(m.route) && location.startsWith(m.route))
        .firstOrNull;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: l.c.card,
        border: Border(top: BorderSide(color: l.c.hairline)),
      ),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: _barHeight,
          child: Row(
            children: [
              _Place(
                icon: LucideIcons.house,
                label: 'Home',
                module: 'core',
                active: location == '/',
                onTap: () => context.go('/'),
              ),
              if (me?.can('today') ?? false)
                _Place(
                  icon: LucideIcons.circleCheck,
                  label: 'Today',
                  module: 'today',
                  active: location.startsWith('/today'),
                  onTap: () => context.go('/today'),
                ),
              if (me?.can('money') ?? false)
                _Place(
                  icon: LucideIcons.wallet,
                  label: 'Money',
                  module: 'money',
                  active: location.startsWith('/money'),
                  onTap: () => context.go('/money'),
                ),
              _Place(
                icon: current?.icon ?? LucideIcons.layoutGrid,
                label: 'Spaces',
                shown: current?.name,
                module: current == null ? 'core' : moduleAt(current.route),
                active: current != null,
                onTap: () => showGlassSheet<void>(context, (_) => ModuleLauncher(location: location)),
              ),
              // room for the round button on the right
              const SizedBox(width: 72),
            ],
          ),
        ),
      ),
    );
  }
}

class _Place extends StatelessWidget {
  const _Place({
    required this.icon,
    required this.label,
    required this.module,
    required this.active,
    required this.onTap,
    this.shown,
  });
  final IconData icon;
  final String label;

  /// The words under the icon when they differ from the button's name (Spaces shows where you are).
  final String? shown;
  final String module;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l = context.orv.withModule(module);
    return Expanded(
      child: Semantics(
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
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AnimatedContainer(
                duration: OrvTokens.durationBase,
                curve: springSnappy,
                width: active ? 52 : 40,
                height: 30,
                decoration: BoxDecoration(
                  color: active ? l.fill : Colors.transparent,
                  borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
                ),
                child: Icon(icon, size: 19, color: active ? l.onFill : l.c.muted),
              ),
              const SizedBox(height: 3),
              Text(
                shown ?? label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: fontFamily,
                  fontSize: 11,
                  fontWeight: active ? FontWeight.w700 : FontWeight.w600,
                  color: active ? l.c.text : l.c.muted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Bell extends StatelessWidget {
  const _Bell({required this.count, required this.onTap});
  final int count;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final alert = OrvTokens.modules['ipo']!;
    return Semantics(
      container: true,
      button: true,
      label: count > 0 ? 'Notifications, $count unread' : 'Notifications',
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                color: l.c.card,
                borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
                border: Border.all(color: l.c.edge),
              ),
              child: Icon(LucideIcons.bell, size: 18, color: l.c.text),
            ),
            if (count > 0)
              Positioned(
                right: -4,
                top: -4,
                child: TweenAnimationBuilder<double>(
                  key: ValueKey(count),
                  tween: Tween(begin: 0.6, end: 1),
                  duration: OrvTokens.durationSlow,
                  curve: springSnappy,
                  builder: (_, s, child) => Transform.scale(scale: s, child: child),
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 17),
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    height: 17,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: alert.fill(l.dark),
                      borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                    ),
                    child: Text(
                      count > 9 ? '9+' : '$count',
                      style: TextStyle(
                        fontFamily: numFamily,
                        color: alert.on(l.dark),
                        fontSize: 10.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
