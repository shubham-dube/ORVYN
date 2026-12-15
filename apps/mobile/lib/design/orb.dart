import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'mark.dart';
import 'theme.dart';

enum OrbState { idle, thinking, needsYou }

/// The one button that is always in thumb reach (the name is from the glass era). In Flood it is an ink
/// square with soft corners: "+" when idle, the turning Notch ring while thinking, and a small square of
/// the alert colour when something needs you. [icon] swaps the "+" (the lock screen shows a key).
class Orb extends StatefulWidget {
  const Orb({
    super.key,
    this.size = 56,
    this.state = OrbState.idle,
    this.onTap,
    this.onLongPress,
    this.label = 'Ask or do anything',
    this.icon,
  });
  final double size;
  final OrbState state;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final String label;
  final IconData? icon;
  @override
  State<Orb> createState() => _OrbState();
}

class _OrbState extends State<Orb> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = widget.size;
    final busy = widget.state == OrbState.thinking;
    return Semantics(
      container: true,
      button: true,
      label: widget.label,
      excludeSemantics: true,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _down = true),
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onLongPress: widget.onLongPress == null
            ? null
            : () {
                HapticFeedback.mediumImpact();
                widget.onLongPress!();
              },
        onTap: widget.onTap == null
            ? null
            : () {
                HapticFeedback.lightImpact();
                widget.onTap!();
              },
        child: AnimatedScale(
          scale: _down ? 0.94 : 1,
          duration: OrvTokens.durationFast,
          curve: springSnappy,
          child: Container(
            width: s,
            height: s,
            decoration: BoxDecoration(
              color: l.c.ink,
              borderRadius: BorderRadius.circular(s * 0.29),
              boxShadow: widget.onTap == null
                  ? null
                  : [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: l.dark ? 0.5 : 0.18),
                        blurRadius: 18,
                        offset: const Offset(0, 6),
                      ),
                    ],
            ),
            child: Stack(
              alignment: Alignment.center,
              children: [
                if (busy)
                  NotchLoader(size: s * 0.5, color: l.c.inkOn, label: null)
                else
                  Icon(widget.icon ?? Icons.add_rounded, color: l.c.inkOn, size: s * 0.46),
                if (widget.state == OrbState.needsYou)
                  Positioned(
                    top: s * 0.16,
                    right: s * 0.16,
                    child: Container(
                      width: s * 0.16,
                      height: s * 0.16,
                      decoration: BoxDecoration(
                        color: OrvTokens.modules['ipo']!.fillLight,
                        borderRadius: BorderRadius.circular(s * 0.04),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
