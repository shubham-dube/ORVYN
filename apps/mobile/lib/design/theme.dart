import 'package:flutter/physics.dart';
import 'package:material_ui/material_ui.dart';

import 'tokens.g.dart';

export 'tokens.g.dart';

/// `auto` follows the clock (and later the real sun); the others pin a light.
enum ThemePreference { auto, dawn, day, dusk, night }

OrvPhase phaseAt(DateTime t) {
  final m = t.hour * 60 + t.minute;
  final s = OrvTokens.phaseStarts;
  if (m >= s[OrvPhase.night]! || m < s[OrvPhase.dawn]!) return OrvPhase.night;
  if (m >= s[OrvPhase.dusk]!) return OrvPhase.dusk;
  if (m >= s[OrvPhase.day]!) return OrvPhase.day;
  return OrvPhase.dawn;
}

OrvPhase resolvePhase(ThemePreference p, DateTime now) => switch (p) {
  ThemePreference.auto => phaseAt(now),
  ThemePreference.dawn => OrvPhase.dawn,
  ThemePreference.day => OrvPhase.day,
  ThemePreference.dusk => OrvPhase.dusk,
  ThemePreference.night => OrvPhase.night,
};

/// Everything a widget needs to draw in the current light and module.
@immutable
class OrvLook {
  const OrvLook({required this.phase, required this.module, this.flooded = false});
  final OrvPhase phase;
  final String module;

  /// Drawn on the module's flood: text, lines and quiet surfaces all take the flood's own text colour, so any
  /// widget placed in a flood header reads right without knowing it is there.
  final bool flooded;

  OrvPhaseColors get p => OrvTokens.phases[phase]!;
  OrvModeColors get c => flooded ? _floodColors(p.colors, _a.on(dark), _a.fill(dark)) : p.colors;
  bool get dark => p.dark;
  OrvAccent get _a => OrvTokens.modules[module] ?? OrvTokens.modules['core']!;

  /// The module's colour where it is text or a thin line on the page (on the flood: the flood's text colour).
  Color get accent => flooded ? _a.on(dark) : _a.text(dark);

  /// The flood: the module's colour as a filled surface (headers, the selected pill, primary buttons). On the
  /// flood itself the two swap, so a primary button there is the flood's text colour.
  Color get fill => flooded ? _a.on(dark) : _a.fill(dark);

  /// Text and icons on [fill].
  Color get onFill => flooded ? _a.fill(dark) : _a.on(dark);

  /// Same as [onFill]; reads better next to [accentGradient].
  Color get onAccent => onFill;

  /// Ink: the neutral action colour (the FAB, toasts, the selected chip) and what sits on it.
  Color get ink => c.ink;
  Color get onInk => c.inkOn;

  /// Kept for older call sites: Flood has no gradients, so this is the flat fill.
  Gradient get accentGradient => LinearGradient(colors: [fill, fill]);
  Color get accentFrom => fill;
  Color get accentTo => fill;

  OrvLook withModule(String m) => OrvLook(phase: phase, module: m, flooded: flooded);

  /// This look, drawn on the module's flood.
  OrvLook get onFlood => OrvLook(phase: phase, module: module, flooded: true);

  /// This look, back on the page.
  OrvLook get onPage => OrvLook(phase: phase, module: module);

  @override
  bool operator ==(Object other) =>
      other is OrvLook && other.phase == phase && other.module == module && other.flooded == flooded;
  @override
  int get hashCode => Object.hash(phase, module, flooded);
}

OrvModeColors _floodColors(OrvModeColors b, Color on, Color fill) {
  Color a(double v) => on.withValues(alpha: v);
  final surface = Color.alphaBlend(a(0.12), fill);
  return OrvModeColors(
    bg: fill,
    card: surface,
    chip: surface,
    side: fill,
    sel: Color.alphaBlend(a(0.2), fill),
    ink: on,
    inkOn: fill,
    text: on,
    muted: a(0.78),
    faint: a(0.62),
    glass: surface,
    glassStrong: surface,
    field: surface,
    edge: a(0.24),
    hairline: a(0.18),
    track: a(0.22),
    scrim: b.scrim,
    success: on,
    warning: on,
    danger: on,
  );
}

class OrvTheme extends InheritedWidget {
  const OrvTheme({super.key, required this.look, required super.child});
  final OrvLook look;

  static OrvLook of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<OrvTheme>()?.look ??
      const OrvLook(phase: OrvPhase.day, module: 'core');

  @override
  bool updateShouldNotify(OrvTheme old) => old.look != look;
}

/// Tints everything below with a module's accent ("you always know where you are").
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

/// Typefaces come from the tokens' choice (Mona Sans, ADR-0020); swap the assets and these names to re-theme.
const fontFamily = 'Mona Sans';

/// Numbers: Mona Sans at 88% width, weight 750 — the web's `.num`.
const numFamily = 'Mona Sans Num';
const monoFamily = 'GeistMono';

abstract final class OrvText {
  static TextStyle display(OrvLook l) => OrvTokens.display.copyWith(color: l.c.text, fontFamily: numFamily);
  static TextStyle hero(OrvLook l) => OrvTokens.hero.copyWith(color: l.c.text, fontFamily: numFamily);
  static TextStyle number(OrvLook l) => OrvTokens.number.copyWith(color: l.c.text, fontFamily: numFamily);
  static TextStyle title(OrvLook l) => OrvTokens.title.copyWith(color: l.c.text, fontFamily: fontFamily);
  static TextStyle heading(OrvLook l) => OrvTokens.heading.copyWith(color: l.c.text, fontFamily: fontFamily);
  static TextStyle body(OrvLook l) => OrvTokens.body.copyWith(color: l.c.text, fontFamily: fontFamily);
  static TextStyle muted(OrvLook l) => OrvTokens.small.copyWith(color: l.c.muted, fontFamily: fontFamily);
  static TextStyle label(OrvLook l) => OrvTokens.label.copyWith(color: l.accent, fontFamily: fontFamily);

  /// The small uppercase line above a title ("MONEY · DECEMBER").
  static TextStyle kicker(Color c) => TextStyle(
    fontFamily: fontFamily,
    fontSize: 11,
    fontWeight: FontWeight.w700,
    letterSpacing: 0.9,
    height: 1.2,
    color: c,
  );
}

/// Material plumbing (text selection, scroll physics, focus) themed from the tokens.
ThemeData materialTheme(OrvLook l) {
  final scheme = ColorScheme.fromSeed(seedColor: l.fill, brightness: l.dark ? Brightness.dark : Brightness.light)
      .copyWith(
        primary: l.accent,
        onPrimary: l.dark ? l.c.inkOn : Colors.white,
        surface: l.c.card,
        onSurface: l.c.text,
        surfaceContainerHighest: l.c.chip,
        outline: l.c.edge,
        outlineVariant: l.c.hairline,
        error: l.c.danger,
      );
  return ThemeData(
    colorScheme: scheme,
    fontFamily: fontFamily,
    scaffoldBackgroundColor: Colors.transparent,
    splashFactory: NoSplash.splashFactory,
    dividerColor: l.c.hairline,
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(color: l.c.ink, borderRadius: BorderRadius.circular(OrvTokens.radiusXs)),
      textStyle: TextStyle(fontFamily: fontFamily, fontSize: 12, fontWeight: FontWeight.w600, color: l.c.inkOn),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: l.c.ink, linearTrackColor: l.c.track),
    // no Material outline or underline ever draws inside ORVYN's own field boxes (spec 0012 U)
    inputDecorationTheme: const InputDecorationTheme(
      border: InputBorder.none,
      enabledBorder: InputBorder.none,
      focusedBorder: InputBorder.none,
      errorBorder: InputBorder.none,
      focusedErrorBorder: InputBorder.none,
      disabledBorder: InputBorder.none,
    ),
    textSelectionTheme: TextSelectionThemeData(cursorColor: l.accent, selectionColor: l.accent.withValues(alpha: 0.3)),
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
