import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import '../ipo/kit.dart' show ipoShape, ipoText;
import '../ipo/look.dart' show companyLetters, personColour;

/// The parts of the dashboard (spec 0038), sizes from its canvas's phone board.
const bold = FontWeight.w600;
const mid = FontWeight.w500;

/// 12 px, quiet
TextStyle k(OrvLook l, {Color? c, FontWeight w = FontWeight.w400, double size = 12}) =>
    ipoText(l, size, c: c ?? l.c.text3, w: w, h: 1.25);

/// a card's title
TextStyle h(OrvLook l) => ipoText(l, 14, w: bold, h: 1.25);

Color toneInk(OrvLook l, Object? tone, {Color? plain}) => switch (tone) {
  'good' => l.c.success,
  'warn' => l.c.warning,
  'bad' => l.c.danger,
  _ => plain ?? l.c.text3,
};

class DashCard extends StatelessWidget {
  const DashCard({
    super.key,
    required this.child,
    this.label,
    this.padding = const EdgeInsets.fromLTRB(14, 12, 14, 12),
    this.onTap,
    this.radius = 20,
    this.strong = false,
  });
  final Widget child;
  final String? label;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final double radius;
  final bool strong;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final box = Container(
      width: double.infinity,
      padding: padding,
      decoration: ShapeDecoration(
        color: l.c.surface,
        shape: ipoShape(radius, side: BorderSide(color: strong ? l.c.lineStrong : l.c.line)),
        shadows: OrvDepth.card(l),
      ),
      child: child,
    );
    return Semantics(
      container: true,
      explicitChildNodes: onTap == null,
      button: onTap != null,
      label: label,
      child: onTap == null
          ? box
          : GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                unawaited(HapticFeedback.selectionClick());
                onTap!();
              },
              child: box,
            ),
    );
  }
}

/// 34 px button: `p` the accent, `i` ink, else outlined.
class Pill extends StatefulWidget {
  const Pill(this.text, {super.key, required this.onTap, this.look = '', this.height = 34, this.label, this.bg});
  final String text;
  final VoidCallback? onTap;
  final String look;
  final double height;
  final String? label;
  final Color? bg;
  @override
  State<Pill> createState() => _PillState();
}

class _PillState extends State<Pill> {
  bool _down = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (bg, fg, edge) = switch (widget.look) {
      'p' => (l.c.accentFill, l.c.onAccent, l.c.accentFill),
      'i' => (l.c.inverse, l.c.onInverse, l.c.inverse),
      _ => (widget.bg ?? l.c.surface, l.c.text, l.c.lineStrong),
    };
    return Semantics(
      container: true,
      button: true,
      enabled: widget.onTap != null,
      label: widget.label ?? widget.text,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: (_) => setState(() => _down = true),
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onTap: widget.onTap,
        // the finger gets 44 even where the eye gets 34
        child: Padding(
          padding: EdgeInsets.symmetric(vertical: math.max(0, (42 - widget.height) / 2)),
          child: AnimatedScale(
            scale: _down ? 0.96 : 1,
            duration: OrvTokens.durationFast,
            child: Container(
              height: widget.height,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              alignment: Alignment.center,
              decoration: ShapeDecoration(
                color: bg,
                shape: ipoShape(widget.height > 40 ? 12 : 10, side: BorderSide(color: edge)),
              ),
              child: Text(
                widget.text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: ipoText(l, widget.height > 40 ? 14 : 13, w: mid, c: fg, h: 1.1),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class DashTile extends StatelessWidget {
  const DashTile(this.icon, this.tint, {super.key, this.size = 34});
  final IconData icon;
  final Color tint;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: ShapeDecoration(color: tint.withValues(alpha: 0.13), shape: ipoShape(10)),
    child: Icon(icon, size: size < 32 ? 15 : 16, color: tint),
  );
}

class Face extends StatelessWidget {
  const Face(this.name, {super.key, this.size = 34, this.me = false});
  final String name;
  final double size;
  final bool me;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(shape: BoxShape.circle, color: me ? l.c.accentFill : personColour(name)),
        child: Text(
          me ? 'ME' : companyLetters(name),
          style: ipoText(l, size * 0.35, w: bold, c: l.c.onAccent, h: 1),
        ),
      ),
    );
  }
}

class Bar extends StatelessWidget {
  const Bar(this.part, this.colour, {super.key, this.height = 5});
  final double part;
  final Color colour;
  final double height;
  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(99),
    child: Container(
      height: height,
      color: context.orv.c.sunken,
      alignment: Alignment.centerLeft,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: context.reduceMotion ? part : 0, end: part),
        duration: context.reduceMotion ? Duration.zero : const Duration(milliseconds: 500),
        curve: Curves.easeOutCubic,
        builder: (_, v, _) => FractionallySizedBox(
          widthFactor: v.clamp(0, 1),
          child: Container(
            decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(99)),
          ),
        ),
      ),
    ),
  );
}

class Ring extends StatelessWidget {
  const Ring({super.key, required this.done, required this.total, this.size = 52});
  final int done;
  final int total;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      label: '$done of $total tasks done',
      excludeSemantics: true,
      child: SizedBox.square(
        dimension: size,
        child: CustomPaint(
          painter: _RingPaint(total == 0 ? 0 : done / total, l.place('today'), l.c.sunken),
          child: Center(
            child: Text(total == 0 ? '0' : '$done/$total', style: ipoText(l, size * 0.265, w: bold, h: 1)),
          ),
        ),
      ),
    );
  }
}

class _RingPaint extends CustomPainter {
  _RingPaint(this.part, this.colour, this.track);
  final double part;
  final Color colour;
  final Color track;
  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 64;
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 8 * s;
    final r = Rect.fromCircle(center: size.center(Offset.zero), radius: 26 * s);
    canvas.drawArc(r, 0, math.pi * 2, false, p..color = track);
    if (part > 0) canvas.drawArc(r, -math.pi / 2, math.pi * 2 * part.clamp(0, 1), false, p..color = colour);
  }

  @override
  bool shouldRepaint(_RingPaint o) => o.part != part || o.colour != colour || o.track != track;
}

/// Rows with a hairline between them.
class DashRows extends StatelessWidget {
  const DashRows(this.children, {super.key, required this.min});
  final List<Widget> children;
  final double min;
  @override
  Widget build(BuildContext context) => Column(
    children: [
      for (final (i, c) in children.indexed)
        Container(
          constraints: BoxConstraints(minHeight: min),
          alignment: Alignment.centerLeft,
          decoration: i == 0
              ? null
              : BoxDecoration(
                  border: Border(top: BorderSide(color: context.orv.c.line)),
                ),
          child: c,
        ),
    ],
  );
}

class DashCheck extends StatelessWidget {
  const DashCheck({super.key, required this.done, required this.label, required this.onTap});
  final bool done;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final sky = l.place('today');
    return Semantics(
      container: true,
      checked: done,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: SizedBox(
          width: 34,
          height: 46,
          child: Align(
            alignment: Alignment.centerLeft,
            child: AnimatedContainer(
              duration: context.reduceMotion ? Duration.zero : OrvTokens.durationFast,
              width: 22,
              height: 22,
              decoration: ShapeDecoration(
                color: done ? sky : Colors.transparent,
                shape: ipoShape(7, side: BorderSide(color: done ? sky : l.c.lineStrong, width: 1.5)),
              ),
              child: done ? Icon(LucideIcons.check, size: 14, color: l.c.surface) : null,
            ),
          ),
        ),
      ),
    );
  }
}

/// Diagonal lines over the part of the day that has gone.
class Hatch extends CustomPainter {
  Hatch(this.colour);
  final Color colour;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.clipRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(8)));
    final p = Paint()
      ..color = colour
      ..strokeWidth = 6;
    const step = 12 * math.sqrt2;
    for (var x = -size.height; x < size.width + size.height; x += step) {
      canvas.drawLine(Offset(x, size.height + 4), Offset(x + size.height + 8, -4), p);
    }
  }

  @override
  bool shouldRepaint(Hatch o) => o.colour != colour;
}

/// A rounded dashed outline, for time kept free to work.
class Dashed extends CustomPainter {
  Dashed(this.colour, {this.radius = 7});
  final Color colour;
  final double radius;
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()..addRRect(RRect.fromRectAndRadius((Offset.zero & size).deflate(0.75), Radius.circular(radius)));
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..color = colour;
    for (final m in path.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 6) {
        canvas.drawPath(m.extractPath(d, d + 3.5), p);
      }
    }
  }

  @override
  bool shouldRepaint(Dashed o) => o.colour != colour;
}

/// The month against the usual one.
class MonthPaint extends CustomPainter {
  MonthPaint({required this.curve, required this.usual, required this.days, required this.colour, required this.dash});
  final List<num> curve;
  final List<num> usual;
  final int days;
  final Color colour;
  final Color dash;
  @override
  void paint(Canvas canvas, Size size) {
    final top = [...curve, ...usual, 1].reduce(math.max) * 1.02;
    Offset at(int i, num v) => Offset(i / days * size.width, size.height - 2 - v / top * (size.height - 4));
    Path line(List<num> xs) {
      final p = Path()..moveTo(0, at(0, 0).dy);
      for (final (i, v) in xs.indexed) {
        final o = at(i + 1, v);
        p.lineTo(o.dx, o.dy);
      }
      return p;
    }

    if (usual.isNotEmpty) {
      final p = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..color = dash;
      for (final m in line(usual).computeMetrics()) {
        for (var d = 0.0; d < m.length; d += 8) {
          canvas.drawPath(m.extractPath(d, d + 4), p);
        }
      }
    }
    final spent = line(curve);
    canvas.drawPath(
      Path.from(spent)
        ..lineTo(curve.length / days * size.width, size.height)
        ..lineTo(0, size.height)
        ..close(),
      Paint()..color = colour.withValues(alpha: 0.14),
    );
    canvas.drawPath(
      spent,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.25
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round
        ..color = colour,
    );
  }

  @override
  bool shouldRepaint(MonthPaint o) => o.curve != curve || o.usual != usual || o.colour != colour || o.dash != dash;
}
