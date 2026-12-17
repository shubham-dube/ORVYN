import 'package:flutter/physics.dart';
import 'package:material_ui/material_ui.dart';

import 'tokens.g.dart';

export 'tokens.g.dart';

/// Ink & Paper (ADR-0020): light, dark, follow the phone, or follow the clock (light by day, dark from evening).
enum ThemePreference { system, light, dark, clock }

/// Reads a stored preference, including the names Aurora Glass used (auto/dawn/day/dusk/night).
ThemePreference themePreferenceFrom(String? v) => switch (v) {
  'system' => ThemePreference.system,
  'light' || 'dawn' || 'day' => ThemePreference.light,
  'dark' || 'dusk' || 'night' => ThemePreference.dark,
  'clock' || 'auto' => ThemePreference.clock,
  _ => ThemePreference.system,
};

/// "Follow the clock": dark from dusk until dawn (tokens.json phase starts, same as the web).
bool darkAt(DateTime t) {
  final m = t.hour * 60 + t.minute;
  final s = OrvTokens.phaseStarts;
  return m >= s[OrvPhase.dusk]! || m < s[OrvPhase.dawn]!;
}

bool resolveDark(ThemePreference p, DateTime now, {bool systemDark = false}) => switch (p) {
  ThemePreference.system => systemDark,
  ThemePreference.light => false,
  ThemePreference.dark => true,
  ThemePreference.clock => darkAt(now),
};

/// Everything a widget needs to draw: the mode's role colours and the place it is in.
@immutable
class OrvLook {
  const OrvLook({required this.dark, this.module = 'core'});
  final bool dark;
  final String module;

  OrvModeColors get c => dark ? OrvTokens.dark : OrvTokens.light;
  OrvAccent get _a => OrvTokens.modules[module] ?? OrvTokens.modules['core']!;

  /// The place's colour (text-safe on every surface). Marks, icons, event blocks — never a fill behind text.
  Color get accent => dark ? _a.dark : _a.light;

  /// The place's colour quietly behind an icon (an icon tile, a soft badge).
  Color get accentTint => tint(accent);

  /// Any mark colour at the icon-tile strength (12 % light, 15 % dark).
  Color tint(Color c) => c.withValues(alpha: dark ? 0.15 : 0.12);

  /// Another place's colour.
  Color place(String key) {
    final a = OrvTokens.modules[key] ?? OrvTokens.modules['core']!;
    return dark ? a.dark : a.light;
  }

  OrvLook withModule(String m) => OrvLook(dark: dark, module: m);

  @override
  bool operator ==(Object other) => other is OrvLook && other.dark == dark && other.module == module;
  @override
  int get hashCode => Object.hash(dark, module);
}

class OrvTheme extends InheritedWidget {
  const OrvTheme({super.key, required this.look, required super.child});
  final OrvLook look;

  static OrvLook of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<OrvTheme>()?.look ?? const OrvLook(dark: false);

  @override
  bool updateShouldNotify(OrvTheme old) => old.look != look;
}

/// Sets the place everything below belongs to (its marks and icon tiles take that place's colour).
class OrvModule extends StatelessWidget {
  const OrvModule({super.key, required this.module, required this.child});
  final String module;
  final Widget child;
  @override
  Widget build(BuildContext context) => OrvTheme(look: OrvTheme.of(context).withModule(module), child: child);
}

extension OrvContext on BuildContext {
  OrvLook get orv => OrvTheme.of(this);
  bool get reduceMotion => MediaQuery.maybeDisableAnimationsOf(this) ?? false;
}

const fontFamily = 'Geist';

/// Geist Mono is kept for the PC terminal and code only (ADR-0020); never for money or times.
const monoFamily = 'GeistMono';

const tabular = [FontFeature.tabularFigures()];

/// The type scale (phone sizes). Every style uses tabular figures so times, counts and amounts line up.
abstract final class OrvText {
  static TextStyle _s(TextStyle t, Color c) => t.copyWith(color: c, fontFamily: fontFamily, fontFeatures: tabular);
  static TextStyle display(OrvLook l) => _s(OrvTokens.display, l.c.text);
  static TextStyle title(OrvLook l) => _s(OrvTokens.title, l.c.text);
  static TextStyle title2(OrvLook l) => _s(OrvTokens.title2, l.c.text);
  static TextStyle heading(OrvLook l) => _s(OrvTokens.heading, l.c.text);
  static TextStyle body(OrvLook l) => _s(OrvTokens.body, l.c.text);
  static TextStyle callout(OrvLook l) => _s(OrvTokens.callout, l.c.text);
  static TextStyle small(OrvLook l) => _s(OrvTokens.small, l.c.text2);
  static TextStyle caption(OrvLook l) => _s(OrvTokens.caption, l.c.text2);

  /// Secondary text (13, `text2`).
  static TextStyle muted(OrvLook l) => _s(OrvTokens.small, l.c.text2);

  /// Section labels: uppercase, tracked, `text2` (callers upper-case the words).
  static TextStyle label(OrvLook l) => _s(OrvTokens.label, l.c.text2);
}

/// Depth (tokens.json `shadow*`): light uses soft shadows over hairlines; dark relies on lighter surfaces, a 1 px
/// top highlight (drawn by the surfaces themselves) and deep shadows.
abstract final class OrvDepth {
  static List<BoxShadow> small(OrvLook l) =>
      l.dark ? const [] : [BoxShadow(color: _ink(0.05), blurRadius: 2, offset: const Offset(0, 1))];
  static List<BoxShadow> card(OrvLook l) => l.dark
      ? [BoxShadow(color: _black(0.35), blurRadius: 30, offset: const Offset(0, 10))]
      : [
          BoxShadow(color: _ink(0.04), blurRadius: 2, offset: const Offset(0, 1)),
          BoxShadow(color: _ink(0.05), blurRadius: 24, offset: const Offset(0, 8)),
        ];
  static List<BoxShadow> float(OrvLook l) => l.dark
      ? [BoxShadow(color: _black(0.5), blurRadius: 40, offset: const Offset(0, 16))]
      : [
          BoxShadow(color: _ink(0.08), blurRadius: 12, offset: const Offset(0, 4)),
          BoxShadow(color: _ink(0.10), blurRadius: 40, offset: const Offset(0, 16)),
        ];
  static List<BoxShadow> big(OrvLook l) => l.dark
      ? [BoxShadow(color: _black(0.6), blurRadius: 80, offset: const Offset(0, 32))]
      : [
          BoxShadow(color: _ink(0.12), blurRadius: 24, offset: const Offset(0, 8)),
          BoxShadow(color: _ink(0.18), blurRadius: 80, offset: const Offset(0, 32)),
        ];

  /// The dark mode's top highlight (white at 4 % on cards, 6 % on floats, 8 % on sheets).
  static Color highlight(double level) => OrvTokens.dark.text.withValues(alpha: level);

  static Color _ink(double a) => OrvTokens.light.text.withValues(alpha: a);
  static Color _black(double a) => OrvTokens.dark.bg.withValues(alpha: a);
}

/// Smooth (continuous) corners, as Android's own shapes.
OutlinedBorder smoothShape(double radius, {BorderSide side = BorderSide.none}) =>
    RoundedSuperellipseBorder(borderRadius: BorderRadius.circular(radius), side: side);

/// Material plumbing (text selection, dialogs, menus, pickers, focus) on the role colours.
ThemeData materialTheme(OrvLook l) {
  final c = l.c;
  final scheme = ColorScheme(
    brightness: l.dark ? Brightness.dark : Brightness.light,
    primary: c.accentFill,
    onPrimary: c.onAccent,
    primaryContainer: c.accentSoft,
    onPrimaryContainer: c.accentInk,
    secondary: c.inverse,
    onSecondary: c.onInverse,
    secondaryContainer: c.accentSoft,
    onSecondaryContainer: c.accentInk,
    surface: c.surface,
    onSurface: c.text,
    onSurfaceVariant: c.text2,
    surfaceContainerLowest: c.surface,
    surfaceContainerLow: c.surface,
    surfaceContainer: c.raised,
    surfaceContainerHigh: c.raised,
    surfaceContainerHighest: c.sunken,
    outline: c.lineStrong,
    outlineVariant: c.line,
    error: c.danger,
    onError: c.onAccent,
    errorContainer: c.dangerSoft,
    onErrorContainer: c.danger,
    inverseSurface: c.inverse,
    onInverseSurface: c.onInverse,
    inversePrimary: c.accentSoft,
    shadow: OrvTokens.light.text,
    scrim: c.scrim,
  );
  final shape = smoothShape(OrvTokens.radiusXl);
  return ThemeData(
    colorScheme: scheme,
    fontFamily: fontFamily,
    scaffoldBackgroundColor: Colors.transparent,
    canvasColor: c.bg,
    splashFactory: NoSplash.splashFactory,
    highlightColor: c.text.withValues(alpha: 0.04),
    hoverColor: c.text.withValues(alpha: 0.04),
    dividerColor: c.line,
    dividerTheme: DividerThemeData(color: c.line, thickness: 1, space: 1),
    iconTheme: IconThemeData(color: c.text2, size: 20),
    // no Material outline or underline ever draws inside ORVYN's own field boxes (spec 0012 U)
    inputDecorationTheme: const InputDecorationTheme(
      border: InputBorder.none,
      enabledBorder: InputBorder.none,
      focusedBorder: InputBorder.none,
      errorBorder: InputBorder.none,
      focusedErrorBorder: InputBorder.none,
      disabledBorder: InputBorder.none,
    ),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: c.accentFill,
      selectionColor: c.accentFill.withValues(alpha: 0.28),
      selectionHandleColor: c.accentFill,
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: c.accentInk,
        textStyle: OrvTokens.callout.copyWith(fontFamily: fontFamily, fontWeight: FontWeight.w600),
        shape: smoothShape(OrvTokens.radiusSm),
        minimumSize: const Size(44, 40),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(foregroundColor: c.text2)),
    dialogTheme: DialogThemeData(
      backgroundColor: l.dark ? c.raised : c.surface,
      surfaceTintColor: Colors.transparent,
      shape: shape,
      titleTextStyle: OrvText.heading(l),
      contentTextStyle: OrvText.callout(l).copyWith(color: c.text2),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: l.dark ? c.raised : c.surface,
      surfaceTintColor: Colors.transparent,
      shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: c.line)),
      textStyle: OrvText.callout(l),
      elevation: 8,
    ),
    bottomSheetTheme: const BottomSheetThemeData(backgroundColor: Colors.transparent, elevation: 0),
    // selected chips are accentSoft with accentInk words (spec 0025 rule 3), in every screen alike
    chipTheme: ChipThemeData(
      backgroundColor: c.surface,
      selectedColor: c.accentSoft,
      secondarySelectedColor: c.accentSoft,
      labelStyle: OrvText.small(l).copyWith(
        color: WidgetStateColor.resolveWith((s) => s.contains(WidgetState.selected) ? c.accentInk : c.text),
        fontWeight: FontWeight.w500,
      ),
      secondaryLabelStyle: OrvText.small(l).copyWith(color: c.accentInk, fontWeight: FontWeight.w600),
      side: WidgetStateBorderSide.resolveWith(
        (s) => BorderSide(color: s.contains(WidgetState.selected) ? c.accentSoft : c.line),
      ),
      shape: smoothShape(OrvTokens.radiusSm),
      showCheckmark: false,
      padding: const EdgeInsets.symmetric(horizontal: 4),
    ),
    listTileTheme: ListTileThemeData(iconColor: c.text2, textColor: c.text, shape: smoothShape(OrvTokens.radiusMd)),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStatePropertyAll(c.onAccent),
      trackColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? c.accentFill : c.lineStrong,
      ),
      trackOutlineColor: const WidgetStatePropertyAll(Colors.transparent),
    ),
    checkboxTheme: CheckboxThemeData(
      shape: smoothShape(OrvTokens.radiusXs),
      side: BorderSide(color: c.lineStrong, width: 1.8),
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.inverse : null),
      checkColor: WidgetStatePropertyAll(c.onInverse),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.accentFill, linearTrackColor: c.sunken),
    tooltipTheme: TooltipThemeData(
      decoration: ShapeDecoration(color: c.inverse, shape: smoothShape(OrvTokens.radiusSm)),
      textStyle: OrvText.small(l).copyWith(color: c.onInverse),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: c.inverse,
      contentTextStyle: OrvText.callout(l).copyWith(color: c.onInverse),
      actionTextColor: c.onInverse,
      shape: smoothShape(OrvTokens.radiusMd),
      behavior: SnackBarBehavior.floating,
    ),
    datePickerTheme: DatePickerThemeData(
      backgroundColor: l.dark ? c.raised : c.surface,
      surfaceTintColor: Colors.transparent,
      shape: shape,
      headerBackgroundColor: l.dark ? c.raised : c.surface,
      headerForegroundColor: c.text,
      todayForegroundColor: WidgetStateProperty.resolveWith(
        (s) => s.contains(WidgetState.selected) ? c.onAccent : c.accentInk,
      ),
      todayBorder: BorderSide(color: c.accentFill),
    ),
    timePickerTheme: TimePickerThemeData(
      backgroundColor: l.dark ? c.raised : c.surface,
      shape: shape,
      dialBackgroundColor: c.sunken,
      hourMinuteColor: c.sunken,
      dayPeriodColor: c.accentSoft,
    ),
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {TargetPlatform.android: FadeForwardsPageTransitionsBuilder()},
    ),
  );
}

/// A Curve that follows a spring from the tokens, so Flutter and the web move alike.
class SpringCurve extends Curve {
  SpringCurve(OrvSpring s)
    : _sim = SpringSimulation(SpringDescription(mass: s.mass, stiffness: s.stiffness, damping: s.damping), 0, 1, 0);
  final SpringSimulation _sim;
  // springs settle in well under a second; the animation's duration maps 0..1 onto 0..0.6s of the simulation
  @override
  double transformInternal(double t) => _sim.x(t * 0.6);
}

final springSnappy = SpringCurve(OrvTokens.springSnappy);
final springSmooth = SpringCurve(OrvTokens.springSmooth);
final springGentle = SpringCurve(OrvTokens.springGentle);
