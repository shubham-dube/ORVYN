import 'package:material_ui/material_ui.dart';

import 'theme.dart';

enum GlassLevel { pane, float, halo }

/// A surface, by elevation. The name is historical: Flood (ADR-0020) has no blur or translucency — a pane is
/// a flat card with a hairline edge, and only things that float over content (sheets, menus, toasts) get a
/// shadow. Everything comes from the tokens, so a later theme can bring depth back in one place.
class Glass extends StatelessWidget {
  const Glass({super.key, this.level = GlassLevel.pane, this.padding, this.child, this.radius, this.blur = true});
  final GlassLevel level;
  final EdgeInsetsGeometry? padding;
  final Widget? child;
  final double? radius;

  /// Kept for call sites from the glass era; it no longer changes anything.
  final bool blur;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final r =
        radius ??
        switch (level) {
          GlassLevel.pane => OrvTokens.radiusMd,
          GlassLevel.float => OrvTokens.radiusLg,
          GlassLevel.halo => OrvTokens.radiusXl,
        };
    return DecoratedBox(
      decoration: BoxDecoration(
        color: level == GlassLevel.pane ? l.c.card : l.c.glassStrong,
        borderRadius: BorderRadius.circular(r),
        border: Border.all(color: l.c.edge),
        boxShadow: level == GlassLevel.pane ? null : floatShadow(l),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(r - 1),
        child: Padding(padding: padding ?? EdgeInsets.zero, child: child),
      ),
    );
  }
}

/// The one shadow: for things that float over content.
List<BoxShadow> floatShadow(OrvLook l) => [
  BoxShadow(
    color: Colors.black.withValues(alpha: l.dark ? 0.5 : 0.10),
    blurRadius: 24,
    offset: const Offset(0, 8),
  ),
  BoxShadow(
    color: Colors.black.withValues(alpha: l.dark ? 0.3 : 0.06),
    blurRadius: 2,
    offset: const Offset(0, 1),
  ),
];
