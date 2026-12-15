import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// The Notch mark (ADR-0020): an "o" with a gap at the top right where a small square waits. Same geometry as
/// brand/build.mjs and the web's Logo: ring r 0.33, stroke 0.15, gap −70°..−20°, square 1.5 × stroke.
class NotchMark extends StatelessWidget {
  const NotchMark({super.key, this.size = 28, this.tile = false, this.ring, this.dot, this.label});
  final double size;

  /// On an ink tile, like the app icon; otherwise the ring is drawn in [ring] (default: text colour).
  final bool tile;
  final Color? ring;

  /// The square's colour; transparent hides it.
  final Color? dot;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final ringColour = ring ?? (tile ? l.c.inkOn : l.c.text);
    final dotColour = dot ?? (tile ? OrvTokens.modules['money']!.fillLight : OrvTokens.modules['ipo']!.fillLight);
    Widget mark = CustomPaint(size: Size.square(size), painter: NotchPainter(ringColour, dotColour));
    if (tile) {
      mark = Container(
        width: size,
        height: size,
        padding: EdgeInsets.all(size * 0.11),
        decoration: BoxDecoration(color: l.c.ink, borderRadius: BorderRadius.circular(size * 0.24)),
        child: CustomPaint(painter: NotchPainter(ringColour, dotColour)),
      );
    }
    return Semantics(label: label, image: label != null, excludeSemantics: true, child: mark);
  }
}

class NotchPainter extends CustomPainter {
  const NotchPainter(this.ring, this.dot, {this.turn = 0, this.showDot = true});
  final Color ring;
  final Color dot;

  /// 0..1: the ring's rotation (the loader turns it; the square stays put).
  final double turn;
  final bool showDot;

  static const _rad = math.pi / 180;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.shortestSide;
    final c = size.center(Offset.zero);
    final sw = s * 0.15;
    final r = s * 0.33;
    final ringPaint = Paint()
      ..color = ring
      ..style = PaintingStyle.stroke
      ..strokeWidth = sw
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(
      Rect.fromCircle(center: c, radius: r),
      (-20 * _rad) + turn * 2 * math.pi,
      310 * _rad,
      false,
      ringPaint,
    );
    if (showDot && dot.a > 0) {
      final d = Offset(math.cos(-45 * _rad), math.sin(-45 * _rad)) * (r + sw * 0.35) + c;
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromCenter(center: d, width: sw * 1.5, height: sw * 1.5),
          Radius.circular(sw * 0.35),
        ),
        Paint()..color = dot,
      );
    }
  }

  @override
  bool shouldRepaint(NotchPainter old) =>
      old.ring != ring || old.dot != dot || old.turn != turn || old.showDot != showDot;
}

/// The wordmark: the mark and "orvyn", for sign-in and the lock screen.
class Wordmark extends StatelessWidget {
  const Wordmark({super.key, this.size = 28});
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      label: 'ORVYN',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          NotchMark(size: size),
          SizedBox(width: size * 0.3),
          Text(
            'orvyn',
            style: TextStyle(
              fontFamily: fontFamily,
              fontSize: size * 0.86,
              fontWeight: FontWeight.w800,
              letterSpacing: -size * 0.035,
              height: 1,
              color: l.c.text,
            ),
          ),
        ],
      ),
    );
  }
}

/// Waiting: the Notch ring turning. For waits longer than a moment — skeletons come first.
class NotchLoader extends StatefulWidget {
  const NotchLoader({super.key, this.size = 22, this.color, this.label = 'Loading'});
  final double size;
  final Color? color;
  final String? label;
  @override
  State<NotchLoader> createState() => _NotchLoaderState();
}

class _NotchLoaderState extends State<NotchLoader> with SingleTickerProviderStateMixin {
  late final AnimationController _spin = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (context.reduceMotion) {
      _spin.stop();
    } else if (!_spin.isAnimating) {
      _spin.repeat();
    }
  }

  @override
  void dispose() {
    _spin.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.color ?? context.orv.c.muted;
    return Semantics(
      label: widget.label,
      liveRegion: widget.label != null,
      excludeSemantics: true,
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _spin,
          builder: (_, _) => CustomPaint(
            size: Size.square(widget.size),
            painter: NotchPainter(c, Colors.transparent, turn: _spin.value, showDot: false),
          ),
        ),
      ),
    );
  }
}
