import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// How far the shell's chrome reaches into a screen: the bell and avatar row at the top.
const double shellTopInset = 56;

/// Lets a child paint (and take taps) past its slot: a flood header reaches the screen's edges and the top
/// while sitting first in a padded list.
class Bleed extends SingleChildRenderObjectWidget {
  const Bleed({super.key, this.left = 0, this.top = 0, this.right = 0, required Widget super.child});
  final double left;
  final double top;
  final double right;

  @override
  RenderBleed createRenderObject(BuildContext context) => RenderBleed(left, top, right);

  @override
  void updateRenderObject(BuildContext context, RenderBleed renderObject) => renderObject
    ..left = left
    ..top = top
    ..right = right;
}

class RenderBleed extends RenderShiftedBox {
  RenderBleed(this._left, this._top, this._right) : super(null);
  double _left, _top, _right;
  set left(double v) {
    if (v == _left) return;
    _left = v;
    markNeedsLayout();
  }

  set top(double v) {
    if (v == _top) return;
    _top = v;
    markNeedsLayout();
  }

  set right(double v) {
    if (v == _right) return;
    _right = v;
    markNeedsLayout();
  }

  @override
  void performLayout() {
    final c = constraints;
    final child = this.child!;
    final w = c.maxWidth + _left + _right;
    child.layout(BoxConstraints(minWidth: w, maxWidth: w), parentUsesSize: true);
    (child.parentData! as BoxParentData).offset = Offset(-_left, -_top);
    size = c.constrain(Size(c.maxWidth, (child.size.height - _top).clamp(0, double.infinity)));
  }

  @override
  bool hitTest(BoxHitTestResult result, {required Offset position}) {
    final rect = Rect.fromLTWH(-_left, -_top, size.width + _left + _right, size.height + _top);
    if (!rect.contains(position)) return false;
    if (hitTestChildren(result, position: position)) {
      result.add(BoxHitTestEntry(this, position));
      return true;
    }
    return false;
  }

  @override
  Rect get paintBounds => Rect.fromLTWH(-_left, -_top, size.width + _left + _right, size.height + _top);
}

/// One fact on the flood: a small label over a number ("Came in · ₹42,000").
class FloodFact {
  const FloodFact(this.label, this.value, {this.onTap, this.semantics});
  final String label;
  final String value;
  final VoidCallback? onTap;
  final String? semantics;
}

/// The top of a place, filled with its colour (ADR-0020 "Flood"): a kicker, the title, optionally one big
/// number with what it means, a row of facts, and the place's own controls. Everything inside is drawn with
/// the flooded look, so existing buttons and menus read right on any colour. Put it first in the screen's list;
/// it bleeds to the edges and up under the shell's bell.
class FloodHeader extends StatelessWidget {
  const FloodHeader({
    super.key,
    required this.title,
    this.kicker,
    this.hero,
    this.heroLabel,
    this.facts = const [],
    this.actions = const [],
    this.bottom,
    this.side = 16,
    this.top = shellTopInset,
  });

  final String title;
  final String? kicker;

  /// The one number that matters here (₹ spent, tasks left, IPOs open).
  final String? hero;
  final String? heroLabel;
  final List<FloodFact> facts;

  /// Controls beside the title (a month switcher, a menu).
  final List<Widget> actions;

  /// Anything else that belongs on the flood (a progress bar, a tab switcher).
  final Widget? bottom;

  /// The list's own side and top padding, which the flood reaches past.
  final double side;
  final double top;

  @override
  Widget build(BuildContext context) {
    final page = context.orv;
    final l = page.onFlood;
    final on = l.c.text;
    final body = Container(
      color: page.fill,
      padding: EdgeInsets.fromLTRB(side + 4, 16, side + 4, 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // the kicker shares its row with the shell's bell and avatar
          SizedBox(
            height: 24,
            child: Padding(
              padding: const EdgeInsets.only(right: 96),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  (kicker ?? '').toUpperCase(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.kicker(l.c.muted),
                ),
              ),
            ),
          ),
          SizedBox(height: top - 16 - 24 + 4),
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontFamily: fontFamily,
                      fontSize: 30,
                      height: 1.05,
                      fontWeight: FontWeight.w800,
                      letterSpacing: -0.9,
                      color: on,
                    ),
                  ),
                ),
              ),
              ...actions,
            ],
          ),
          if (hero != null) ...[
            const SizedBox(height: 14),
            Semantics(
              label: heroLabel == null ? hero : '$heroLabel: $hero',
              excludeSemantics: true,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Flexible(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(hero!, style: OrvText.hero(l).copyWith(color: on, fontSize: 52)),
                    ),
                  ),
                  if (heroLabel != null) ...[
                    const SizedBox(width: 10),
                    Flexible(
                      child: Text(
                        heroLabel!,
                        maxLines: 2,
                        style: OrvText.body(l).copyWith(color: l.c.muted, fontWeight: FontWeight.w600, height: 1.2),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
          if (bottom != null) ...[const SizedBox(height: 14), bottom!],
          if (facts.isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(height: 1, color: l.c.hairline),
            const SizedBox(height: 10),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final (i, f) in facts.take(3).indexed) ...[
                  if (i > 0) const SizedBox(width: 12),
                  Expanded(child: _Fact(f)),
                ],
              ],
            ),
          ],
        ],
      ),
    );
    return Bleed(
      left: side,
      right: side,
      top: top,
      child: OrvTheme(
        look: l,
        child: DefaultTextStyle.merge(
          style: TextStyle(color: on),
          child: body,
        ),
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact(this.f);
  final FloodFact f;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          f.label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: OrvText.muted(l).copyWith(fontSize: 11.5, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 2),
        Text(
          f.value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: OrvText.number(l).copyWith(fontSize: 19, color: l.c.text),
        ),
      ],
    );
    return Semantics(
      button: f.onTap != null,
      label: f.semantics ?? '${f.label}: ${f.value}',
      excludeSemantics: true,
      child: f.onTap == null
          ? content
          : GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                HapticFeedback.selectionClick();
                f.onTap!();
              },
              child: content,
            ),
    );
  }
}

/// A thin bar on the flood: how much of something is used (a budget, the day's tasks).
class FloodBar extends StatelessWidget {
  const FloodBar({super.key, required this.value, this.label, this.trailing});
  final double value;
  final String? label;
  final String? trailing;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = value.clamp(0.0, 1.0);
    return Semantics(
      label: label,
      value: '${(value * 100).round()}%',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (label != null || trailing != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                children: [
                  Expanded(
                    child: Text(label ?? '', style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w600)),
                  ),
                  if (trailing != null)
                    Text(
                      trailing!,
                      style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w700, color: l.c.text),
                    ),
                ],
              ),
            ),
          ClipRRect(
            borderRadius: BorderRadius.circular(2),
            child: SizedBox(
              height: 6,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  ColoredBox(color: l.c.track),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: FractionallySizedBox(
                      widthFactor: v,
                      heightFactor: 1,
                      child: ColoredBox(color: l.c.text),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The status bar's icons, dark or light, for whatever colour is under them.
SystemUiOverlayStyle overlayFor(Color under) => ThemeData.estimateBrightnessForColor(under) == Brightness.dark
    ? SystemUiOverlayStyle.light.copyWith(statusBarColor: Colors.transparent)
    : SystemUiOverlayStyle.dark.copyWith(statusBarColor: Colors.transparent);
