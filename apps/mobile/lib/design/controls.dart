import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// primary: the one main action on a screen (`accentFill`). ink: a strong secondary (`inverse`). secondary: an
/// outline on `surface`. ghost: text only. danger: `dangerSoft` with `danger` text.
enum ButtonVariant { primary, ink, secondary, ghost, danger }

/// The one button. Springy press, haptic tick, a spinner while busy, never a Material ripple.
/// Heights: 48 (default), 40 ([medium]), 34 ([small]).
class OrvButton extends StatefulWidget {
  const OrvButton({
    super.key,
    required this.label,
    this.onPressed,
    this.variant = ButtonVariant.secondary,
    this.icon,
    this.loading = false,
    this.expand = false,
    this.small = false,
    this.medium = false,
    this.semanticLabel,
  });
  final String label;
  final VoidCallback? onPressed;
  final ButtonVariant variant;
  final IconData? icon;
  final bool loading;
  final bool expand;
  final bool small;
  final bool medium;
  final String? semanticLabel;
  @override
  State<OrvButton> createState() => _OrvButtonState();
}

class _OrvButtonState extends State<OrvButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final enabled = widget.onPressed != null && !widget.loading;
    final (bg, fg, border) = switch (widget.variant) {
      ButtonVariant.primary => (c.accentFill, c.onAccent, null),
      ButtonVariant.ink => (c.inverse, c.onInverse, null),
      ButtonVariant.secondary => (c.surface, c.text, c.lineStrong),
      ButtonVariant.ghost => (Colors.transparent, c.text, null),
      ButtonVariant.danger => (c.dangerSoft, c.danger, null),
    };
    final h = widget.small ? OrvTokens.sizeSm : (widget.medium ? OrvTokens.sizeMd : OrvTokens.sizeLg);
    final radius = widget.small ? OrvTokens.radiusSm : OrvTokens.radiusMd;
    final strong = widget.variant != ButtonVariant.secondary && widget.variant != ButtonVariant.ghost;
    final content = Row(
      mainAxisSize: widget.expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (widget.loading)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2, color: fg)),
          )
        else if (widget.icon != null)
          Padding(
            padding: const EdgeInsets.only(right: 7),
            child: Icon(widget.icon, size: widget.small ? 16 : 18, color: fg),
          ),
        Flexible(
          child: Text(
            widget.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: (widget.small ? OrvText.small(l) : (widget.medium ? OrvText.callout(l) : OrvText.body(l))).copyWith(
              fontWeight: strong ? FontWeight.w600 : FontWeight.w500,
              color: fg,
              height: 1.2,
            ),
          ),
        ),
      ],
    );
    return Semantics(
      container: true,
      button: true,
      enabled: enabled,
      label: widget.semanticLabel,
      excludeSemantics: widget.semanticLabel != null,
      child: GestureDetector(
        onTapDown: enabled ? (_) => setState(() => _down = true) : null,
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onTap: enabled
            ? () {
                HapticFeedback.selectionClick();
                widget.onPressed!();
              }
            : null,
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: OrvTokens.durationFast,
          curve: springSnappy,
          child: AnimatedOpacity(
            opacity: enabled || widget.loading ? 1 : 0.45,
            duration: OrvTokens.durationFast,
            child: Container(
              height: h,
              padding: EdgeInsets.symmetric(horizontal: widget.small ? 12 : 16),
              decoration: ShapeDecoration(
                color: bg,
                shape: smoothShape(radius, side: border == null ? BorderSide.none : BorderSide(color: border)),
              ),
              child: content,
            ),
          ),
        ),
      ),
    );
  }
}

/// A square icon button for headers and toolbars: 40 high, `surface` with a hairline (or bare with [bare]).
class OrvIconButton extends StatelessWidget {
  const OrvIconButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.size = OrvTokens.sizeMd,
    this.bare = false,
    this.selected = false,
    this.badge = 0,
    this.dot = false,
    this.color,
  });
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final double size;
  final bool bare;
  final bool selected;
  final int badge;
  final bool dot;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final box = Container(
      width: size,
      height: size,
      decoration: ShapeDecoration(
        color: selected ? c.accentSoft : (bare ? Colors.transparent : c.surface),
        shape: smoothShape(
          size >= OrvTokens.sizeMd ? OrvTokens.radiusSm + 2 : OrvTokens.radiusSm,
          side: bare || selected ? BorderSide.none : BorderSide(color: c.line),
        ),
      ),
      child: Icon(icon, size: size >= OrvTokens.sizeMd ? 18 : 17, color: color ?? (selected ? c.accentInk : c.text)),
    );
    return Semantics(
      container: true,
      button: true,
      selected: selected,
      enabled: onTap != null,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minWidth: OrvTokens.sizeTouch, minHeight: OrvTokens.sizeTouch),
          child: Center(
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                box,
                if (dot)
                  Positioned(
                    top: size * 0.22,
                    right: size * 0.24,
                    child: Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(color: c.accentFill, shape: BoxShape.circle),
                    ),
                  ),
                if (badge > 0)
                  Positioned(
                    right: -3,
                    top: -3,
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 17),
                      height: 17,
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      alignment: Alignment.center,
                      decoration: ShapeDecoration(color: c.accentFill, shape: const StadiumBorder()),
                      child: Text(
                        badge > 9 ? '9+' : '$badge',
                        style: OrvText.label(l).copyWith(color: c.onAccent, letterSpacing: 0, height: 1.1),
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

/// A text input with no border of its own: the box around it ([FocusRing]) draws the only one (spec 0012 U).
InputDecoration bareInput(OrvLook l, {String? hint, double fontSize = 15, EdgeInsetsGeometry? padding}) =>
    InputDecoration(
      isDense: true,
      hintText: hint,
      hintStyle: OrvText.body(l).copyWith(color: l.c.text3, fontSize: fontSize),
      border: InputBorder.none,
      enabledBorder: InputBorder.none,
      focusedBorder: InputBorder.none,
      errorBorder: InputBorder.none,
      focusedErrorBorder: InputBorder.none,
      disabledBorder: InputBorder.none,
      contentPadding: padding ?? const EdgeInsets.symmetric(vertical: 12),
    );

/// One field look everywhere (spec 0025 rule 7): `raised` fill and one `lineStrong` border; when anything inside
/// has focus that **same** border turns `accentFill` and a 4 px `ring` halo grows outside it. Never a box in a
/// box. The size never changes, so nothing shifts while typing.
class FocusRing extends StatefulWidget {
  const FocusRing({
    super.key,
    required this.child,
    this.radius = OrvTokens.radiusMd,
    this.padding = const EdgeInsets.symmetric(horizontal: 14),
    this.error = false,
    this.fill = true,
    this.focused,
  });
  final Widget child;
  final double radius;
  final EdgeInsetsGeometry padding;
  final bool error;
  final bool fill;

  /// set to drive the look from outside (e.g. a card that is itself the field)
  final bool? focused;
  @override
  State<FocusRing> createState() => _FocusRingState();
}

class _FocusRingState extends State<FocusRing> {
  bool _on = false;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final on = widget.focused ?? _on;
    final edge = widget.error ? l.c.danger : (on ? l.c.accentFill : l.c.lineStrong);
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      includeSemantics: false,
      onFocusChange: (v) => setState(() => _on = v),
      child: AnimatedContainer(
        duration: OrvTokens.durationFast,
        curve: Curves.easeOut,
        padding: widget.padding,
        decoration: BoxDecoration(
          color: widget.fill ? (on ? l.c.surface : l.c.raised) : null,
          borderRadius: BorderRadius.circular(widget.radius),
          border: Border.all(color: edge, width: on || widget.error ? 1.5 : 1),
          boxShadow: on || widget.error
              ? [BoxShadow(color: widget.error ? l.c.danger.withValues(alpha: 0.18) : l.c.ring, spreadRadius: 4)]
              : const [],
        ),
        child: widget.child,
      ),
    );
  }
}

class OrvField extends StatelessWidget {
  const OrvField({
    super.key,
    required this.label,
    required this.controller,
    this.hint,
    this.error,
    this.keyboardType,
    this.autofillHints,
    this.onSubmitted,
    this.autofocus = false,
    this.obscure = false,
    this.maxLines = 1,
    this.focusNode,
    this.prefix,
  });
  final bool obscure;
  final int maxLines;
  final String label;
  final TextEditingController controller;
  final String? hint;
  final String? error;
  final TextInputType? keyboardType;
  final Iterable<String>? autofillHints;
  final ValueChanged<String>? onSubmitted;
  final bool autofocus;
  final FocusNode? focusNode;
  final IconData? prefix;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (label.isNotEmpty) ...[
          Text(
            label,
            style: OrvText.small(l).copyWith(color: l.c.text, fontWeight: FontWeight.w500),
          ),
          const SizedBox(height: 6),
        ],
        FocusRing(
          error: error != null,
          child: Row(
            children: [
              if (prefix != null) ...[Icon(prefix, size: 17, color: l.c.text3), const SizedBox(width: 10)],
              Expanded(
                child: TextField(
                  controller: controller,
                  focusNode: focusNode,
                  autofocus: autofocus,
                  obscureText: obscure,
                  enableSuggestions: !obscure,
                  autocorrect: !obscure,
                  maxLines: obscure ? 1 : maxLines,
                  minLines: 1,
                  keyboardType: keyboardType ?? (maxLines > 1 ? TextInputType.multiline : null),
                  autofillHints: autofillHints,
                  onSubmitted: onSubmitted,
                  style: OrvText.body(l),
                  decoration: bareInput(l, hint: hint, padding: const EdgeInsets.symmetric(vertical: 13)),
                ),
              ),
            ],
          ),
        ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.only(top: 6, left: 4),
            child: Text(error!, style: OrvText.small(l).copyWith(color: l.c.danger)),
          ),
      ],
    );
  }
}

/// Six boxes, one hidden field: paste, SMS autofill and the keyboard all just work.
class CodeInput extends StatefulWidget {
  const CodeInput({super.key, required this.onCompleted, this.enabled = true, this.controller});
  final ValueChanged<String> onCompleted;
  final bool enabled;
  final TextEditingController? controller;
  @override
  State<CodeInput> createState() => _CodeInputState();
}

class _CodeInputState extends State<CodeInput> {
  late final TextEditingController _c = widget.controller ?? TextEditingController();
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _c.addListener(() {
      setState(() {});
      if (_c.text.length == 6) widget.onCompleted(_c.text);
    });
  }

  @override
  void dispose() {
    if (widget.controller == null) _c.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final text = _c.text;
    return Semantics(
      label: '6-digit code',
      textField: true,
      child: GestureDetector(
        onTap: () => _focus.requestFocus(),
        child: Stack(
          children: [
            Opacity(
              opacity: 0,
              child: TextField(
                key: const Key('code-field'),
                controller: _c,
                focusNode: _focus,
                autofocus: true,
                enabled: widget.enabled,
                keyboardType: TextInputType.number,
                autofillHints: const [AutofillHints.oneTimeCode],
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
              ),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                for (var i = 0; i < 6; i++)
                  AnimatedContainer(
                    duration: OrvTokens.durationBase,
                    curve: springSmooth,
                    width: 46,
                    height: OrvTokens.sizeXl,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: i == text.length && _focus.hasFocus ? l.c.surface : l.c.raised,
                      borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
                      border: Border.all(
                        color: i == text.length && _focus.hasFocus ? l.c.accentFill : l.c.lineStrong,
                        width: i == text.length && _focus.hasFocus ? 1.5 : 1,
                      ),
                      boxShadow: i == text.length && _focus.hasFocus
                          ? [BoxShadow(color: l.c.ring, spreadRadius: 4)]
                          : const [],
                    ),
                    child: Text(i < text.length ? text[i] : '', style: OrvText.title2(l)),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// A small pill: a count, a state. Toned: the colour on its soft fill; untoned: `text2` on `sunken`.
class OrvBadge extends StatelessWidget {
  const OrvBadge(this.text, {super.key, this.tone});
  final String text;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = tone ?? l.c.text2;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: ShapeDecoration(color: tone == null ? l.c.sunken : l.tint(c), shape: const StadiumBorder()),
      child: Text(
        text,
        style: OrvText.caption(l).copyWith(color: c, fontWeight: FontWeight.w600),
      ),
    );
  }
}

class OrvAvatar extends StatelessWidget {
  const OrvAvatar({super.key, required this.name, this.size = 40});
  final String name;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final initial = name.trim().isEmpty ? '?' : name.trim()[0].toUpperCase();
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, color: l.c.accentSoft),
      child: Text(
        initial,
        style: TextStyle(
          fontFamily: fontFamily,
          color: l.c.accentInk,
          fontWeight: FontWeight.w600,
          fontSize: size * 0.42,
        ),
      ),
    );
  }
}

class OrvSwitchRow extends StatelessWidget {
  const OrvSwitchRow({super.key, required this.label, required this.value, required this.onChanged, this.subtitle});
  final String label;
  final String? subtitle;
  final bool value;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return MergeSemantics(
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: OrvTokens.sizeRow),
        child: Row(
          children: [
            Expanded(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w500)),
                  if (subtitle != null) Text(subtitle!, style: OrvText.small(l)),
                ],
              ),
            ),
            Switch(
              value: value,
              onChanged: onChanged == null
                  ? null
                  : (v) {
                      HapticFeedback.selectionClick();
                      onChanged!(v);
                    },
            ),
          ],
        ),
      ),
    );
  }
}

/// A 20 px checkbox, radius 6: `lineStrong` ring when open, filled ink with a check when done (spec 0026 §4).
class OrvCheck extends StatelessWidget {
  const OrvCheck({super.key, required this.on, this.tone, this.size = 20});
  final bool on;
  final Color? tone;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final fill = tone ?? l.c.text2;
    return AnimatedContainer(
      duration: OrvTokens.durationFast,
      curve: Curves.easeOut,
      width: size,
      height: size,
      decoration: ShapeDecoration(
        color: on ? fill : Colors.transparent,
        shape: smoothShape(
          OrvTokens.radiusXs,
          side: on ? BorderSide.none : BorderSide(color: tone ?? l.c.lineStrong, width: 1.8),
        ),
      ),
      child: AnimatedScale(
        duration: OrvTokens.durationFast,
        curve: springSnappy,
        scale: on ? 1 : 0,
        child: Icon(LucideIcons.check, size: size * 0.66, color: l.c.bg, weight: 800),
      ),
    );
  }
}

/// A choice chip: radius 10, 32 high; picked = ink.
class OrvChip extends StatelessWidget {
  const OrvChip({super.key, required this.label, required this.selected, required this.onTap, this.icon, this.count});
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final IconData? icon;
  final int? count;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final fg = selected ? c.onInverse : c.text;
    return Semantics(
      container: true,
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: AnimatedContainer(
            duration: OrvTokens.durationFast,
            height: 32,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: ShapeDecoration(
              color: selected ? c.inverse : c.surface,
              shape: smoothShape(OrvTokens.radiusSm, side: selected ? BorderSide.none : BorderSide(color: c.line)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (icon != null) ...[Icon(icon, size: 15, color: fg), const SizedBox(width: 6)],
                Text(
                  label,
                  style: OrvText.small(l)
                      .copyWith(color: fg, fontWeight: selected ? FontWeight.w600 : FontWeight.w500, height: 1.2),
                ),
                if (count != null && count! > 0) ...[
                  const SizedBox(width: 6),
                  Text(
                    '$count',
                    style: OrvText.caption(l).copyWith(color: selected ? c.onInverse : c.text2, height: 1.2),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A segmented control: a `sunken` track with the picked segment raised on `surface` (Components board).
class Segmented<T> extends StatelessWidget {
  const Segmented({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.expand = false,
    this.showLabels = false,
  });
  final T value;
  final List<(T, String, IconData?)> options;
  final ValueChanged<T> onChanged;

  /// fill the width, each option an equal share (and a 38-high segment: the track is a full 44 touch target)
  final bool expand;

  /// show the label next to the icon
  final bool showLabels;

  Widget _wrap(Widget w) => expand ? Expanded(child: w) : w;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: ShapeDecoration(color: c.sunken, shape: smoothShape(OrvTokens.radiusMd - 1)),
      child: Row(
        mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
        children: [
          for (final (v, name, icon) in options)
            _wrap(
              Semantics(
                container: true,
                button: true,
                selected: value == v,
                label: name,
                excludeSemantics: true,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () {
                    HapticFeedback.selectionClick();
                    onChanged(v);
                  },
                  child: AnimatedContainer(
                    duration: OrvTokens.durationFast,
                    height: expand ? 38 : 32,
                    padding: EdgeInsets.symmetric(horizontal: icon != null && name.isEmpty ? 9 : (expand ? 6 : 12)),
                    alignment: Alignment.center,
                    decoration: ShapeDecoration(
                      color: value == v ? (l.dark ? c.raised : c.surface) : Colors.transparent,
                      shape: smoothShape(OrvTokens.radiusSm),
                      shadows: value == v ? OrvDepth.small(l) : const [],
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (icon != null) Icon(icon, size: showLabels ? 15 : 17, color: value == v ? c.text : c.text2),
                        if (icon != null && showLabels) const SizedBox(width: 5),
                        if (icon == null || showLabels)
                          Flexible(
                            child: Text(
                              name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: OrvText.small(l).copyWith(
                                color: value == v ? c.text : c.text2,
                                fontWeight: value == v ? FontWeight.w600 : FontWeight.w500,
                                height: 1.2,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A place's icon on its soft colour (radius 10): the only way place colours appear behind anything.
class IconTile extends StatelessWidget {
  const IconTile({super.key, required this.icon, this.colour, this.size = 36});
  final IconData icon;
  final Color? colour;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = colour ?? l.accent;
    return Container(
      width: size,
      height: size,
      decoration: ShapeDecoration(color: l.tint(c), shape: smoothShape(OrvTokens.radiusSm)),
      child: Icon(icon, size: size * 0.5, color: c),
    );
  }
}

class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) =>
      Semantics(header: true, child: Text(text.toUpperCase(), style: OrvText.label(context.orv)));
}

/// The ORVYN mark: an ink tile with the signal spark (sign in, the assistant's empty state, the lock screen).
class OrvMark extends StatelessWidget {
  const OrvMark({super.key, this.size = 56, this.label = 'ORVYN'});
  final double size;
  final String label;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      label: label,
      image: true,
      child: Container(
        width: size,
        height: size,
        decoration: ShapeDecoration(
          color: l.c.inverse,
          shape: smoothShape(size >= 48 ? OrvTokens.radiusLg : OrvTokens.radiusSm),
          shadows: OrvDepth.float(l),
        ),
        child: Icon(LucideIcons.sparkle, color: l.c.onInverse, size: size * 0.44),
      ),
    );
  }
}

/// A quiet "working on it": a small spinner in `text3` (only shown past a moment, never ambient).
class Thinking extends StatelessWidget {
  const Thinking({super.key, this.size = 18, this.label = 'Thinking'});
  final double size;
  final String label;
  @override
  Widget build(BuildContext context) => Semantics(
    label: label,
    child: SizedBox.square(
      dimension: size,
      child: CircularProgressIndicator(strokeWidth: 2, color: context.orv.c.text3),
    ),
  );
}
