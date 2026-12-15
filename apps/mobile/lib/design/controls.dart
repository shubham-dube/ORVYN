import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'mark.dart';
import 'theme.dart';

enum ButtonVariant { primary, secondary, ghost, danger }

/// The one button. Springy press, haptic tick, a spinner while busy, never a Material ripple.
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
    this.semanticLabel,
  });
  final String label;
  final VoidCallback? onPressed;
  final ButtonVariant variant;
  final IconData? icon;
  final bool loading;
  final bool expand;
  final bool small;
  final String? semanticLabel;
  @override
  State<OrvButton> createState() => _OrvButtonState();
}

class _OrvButtonState extends State<OrvButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final enabled = widget.onPressed != null && !widget.loading;
    final (bg, fg, border) = switch (widget.variant) {
      ButtonVariant.primary => (l.fill, l.onFill, Colors.transparent),
      ButtonVariant.secondary => (l.c.card, l.c.text, l.c.edge),
      ButtonVariant.ghost => (Colors.transparent, l.c.text, Colors.transparent),
      ButtonVariant.danger => (l.c.danger.withValues(alpha: 0.12), l.c.danger, l.c.danger.withValues(alpha: 0.3)),
    };
    final h = widget.small ? 34.0 : 46.0;
    final content = Row(
      mainAxisSize: widget.expand ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (widget.loading)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: NotchLoader(size: 16, color: fg, label: null),
          )
        else if (widget.icon != null)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: Icon(widget.icon, size: 18, color: fg),
          ),
        Flexible(
          child: Text(
            widget.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontFamily: fontFamily,
              fontSize: widget.small ? 13 : 15,
              fontWeight: FontWeight.w600,
              color: fg,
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
          scale: _down ? 0.96 : 1,
          duration: OrvTokens.durationFast,
          curve: springSnappy,
          child: AnimatedOpacity(
            opacity: enabled || widget.loading ? 1 : 0.55,
            duration: OrvTokens.durationFast,
            child: Container(
              height: h,
              padding: EdgeInsets.symmetric(horizontal: widget.small ? 12 : 18),
              decoration: BoxDecoration(
                color: bg,
                borderRadius: BorderRadius.circular(widget.small ? OrvTokens.radiusSm : OrvTokens.radiusMd),
                border: Border.all(color: border),
              ),
              child: content,
            ),
          ),
        ),
      ),
    );
  }
}

/// A text input with no border of its own: the box around it ([FocusRing]) draws the only one (spec 0012 U).
InputDecoration bareInput(OrvLook l, {String? hint, double fontSize = 16, EdgeInsetsGeometry? padding}) =>
    InputDecoration(
      isDense: true,
      hintText: hint,
      hintStyle: OrvText.body(l).copyWith(color: l.c.faint, fontSize: fontSize),
      border: InputBorder.none,
      enabledBorder: InputBorder.none,
      focusedBorder: InputBorder.none,
      errorBorder: InputBorder.none,
      focusedErrorBorder: InputBorder.none,
      disabledBorder: InputBorder.none,
      contentPadding: padding ?? const EdgeInsets.symmetric(vertical: 12),
    );

/// One field look everywhere (spec 0012 U): a fill and a hairline edge; when anything inside has focus, that **same**
/// edge turns ink (Flood: no glow). Never a second border inside the box. The width never changes, so nothing
/// shifts while typing.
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
    final edge = widget.error ? l.c.danger : (on ? l.c.ink : l.c.edge);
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
          color: widget.fill ? l.c.field : null,
          borderRadius: BorderRadius.circular(widget.radius),
          border: Border.all(color: edge, width: 1.5),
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
          Text(label, style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
        ],
        FocusRing(
          error: error != null,
          child: Row(
            children: [
              if (prefix != null) ...[Icon(prefix, size: 17, color: l.c.faint), const SizedBox(width: 10)],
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
                  style: OrvText.body(l).copyWith(fontSize: 16),
                  decoration: bareInput(l, hint: hint, padding: const EdgeInsets.symmetric(vertical: 12)),
                ),
              ),
            ],
          ),
        ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.only(top: 6, left: 4),
            child: Text(error!, style: OrvText.muted(l).copyWith(color: l.c.danger)),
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
                    height: 54,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: l.c.field,
                      borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
                      border: Border.all(
                        color: i == text.length && _focus.hasFocus ? l.c.ink : l.c.edge,
                        width: i == text.length && _focus.hasFocus ? 2 : 1,
                      ),
                    ),
                    child: Text(
                      i < text.length ? text[i] : '',
                      style: OrvText.title(l).copyWith(fontFamily: monoFamily),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class OrvBadge extends StatelessWidget {
  const OrvBadge(this.text, {super.key, this.tone});
  final String text;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = tone ?? l.c.muted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
      ),
      child: Text(
        text,
        style: OrvText.muted(l).copyWith(color: c, fontSize: 11, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class OrvAvatar extends StatelessWidget {
  const OrvAvatar({super.key, required this.name, this.size = 40, this.quiet = false});
  final String name;
  final double size;

  /// A card with an edge instead of ink: for chrome that sits on any colour (the shell's top right).
  final bool quiet;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final initial = name.trim().isEmpty ? '?' : name.trim()[0].toUpperCase();
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: quiet ? l.c.card : l.c.ink,
        border: quiet ? Border.all(color: l.c.edge) : null,
      ),
      child: Text(
        initial,
        style: TextStyle(
          fontFamily: fontFamily,
          color: quiet ? l.c.text : l.c.inkOn,
          fontWeight: FontWeight.w700,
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
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                if (subtitle != null) Text(subtitle!, style: OrvText.muted(l)),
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
            activeTrackColor: l.c.ink,
            activeThumbColor: l.c.inkOn,
            inactiveTrackColor: l.c.track,
            trackOutlineColor: WidgetStatePropertyAll(l.c.edge),
          ),
        ],
      ),
    );
  }
}

class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) =>
      Semantics(header: true, child: Text(text.toUpperCase(), style: OrvText.kicker(context.orv.c.muted)));
}
