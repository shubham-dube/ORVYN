import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// The three raised surfaces of Ink & Paper (ADR-0020). The names stay from Aurora Glass so every screen moved at
/// once: [GlassLevel.pane] is a card, [GlassLevel.float] a menu/toast/bar that floats over content, and
/// [GlassLevel.halo] a sheet or dialog.
enum GlassLevel { pane, float, halo }

/// A solid surface with a fixed recipe per level (never ad hoc): fill, 1 px hairline, smooth corners, depth.
/// Light: white over paper with soft shadows. Dark: lighter surfaces as they rise, with a 1 px top highlight.
/// No blur anywhere.
class Glass extends StatelessWidget {
  const Glass({super.key, this.level = GlassLevel.pane, this.padding, this.child, this.radius, this.color});
  final GlassLevel level;
  final EdgeInsetsGeometry? padding;
  final Widget? child;
  final double? radius;

  /// overrides the level's fill (a selected row, a soft state)
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final r =
        radius ??
        switch (level) {
          GlassLevel.pane => OrvTokens.radiusLg,
          GlassLevel.float => OrvTokens.radiusLg,
          GlassLevel.halo => OrvTokens.radiusXl,
        };
    final fill =
        color ??
        switch (level) {
          GlassLevel.pane => l.c.surface,
          GlassLevel.float => l.dark ? l.c.raised : l.c.surface,
          GlassLevel.halo => l.dark ? l.c.surface : l.c.bg,
        };
    final shadow = switch (level) {
      GlassLevel.pane => OrvDepth.card(l),
      GlassLevel.float => OrvDepth.float(l),
      GlassLevel.halo => OrvDepth.big(l),
    };
    final edge = level == GlassLevel.float && l.dark ? l.c.lineStrong : l.c.line;
    Widget body = Padding(padding: padding ?? EdgeInsets.zero, child: child);
    if (l.dark) {
      final glow = switch (level) {
        GlassLevel.pane => 0.04,
        GlassLevel.float => 0.06,
        GlassLevel.halo => 0.08,
      };
      body = Stack(
        children: [
          body,
          Positioned(
            left: r * 0.6,
            right: r * 0.6,
            top: 0,
            height: 1,
            child: IgnorePointer(child: ColoredBox(color: OrvDepth.highlight(glow))),
          ),
        ],
      );
    }
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: fill,
        shape: smoothShape(r, side: BorderSide(color: edge)),
        shadows: shadow,
      ),
      child: ClipRSuperellipse(borderRadius: BorderRadius.circular(r), child: body),
    );
  }
}

/// The page behind everything: plain paper (`bg`), crossfading when light and dark swap. No ambient motion.
class Paper extends StatelessWidget {
  const Paper({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => AnimatedContainer(
    duration: context.reduceMotion ? Duration.zero : OrvTokens.durationTheme,
    curve: Curves.easeInOut,
    color: context.orv.c.bg,
    child: child,
  );
}
