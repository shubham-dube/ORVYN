import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// The page behind everything. Flood keeps it flat — the paper colour of the current light, cross-fading
/// when light and dark swap. (The name stays so the app's frame does not change shape.)
class Aurora extends StatelessWidget {
  const Aurora({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return TweenAnimationBuilder<Color?>(
      tween: ColorTween(end: l.c.bg),
      duration: context.reduceMotion ? Duration.zero : OrvTokens.durationSlow,
      curve: Curves.easeInOut,
      builder: (context, bg, child) => ColoredBox(color: bg ?? l.c.bg, child: child),
      child: child,
    );
  }
}
