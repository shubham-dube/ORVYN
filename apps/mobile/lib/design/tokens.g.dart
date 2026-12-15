// Generated from packages/design-tokens/tokens.json — do not edit.
// ignore_for_file: constant_identifier_names
import 'package:flutter/painting.dart';

enum OrvPhase { dawn, day, dusk, night }

class OrvModeColors {
  const OrvModeColors({
    required this.bg,
    required this.card,
    required this.chip,
    required this.side,
    required this.sel,
    required this.ink,
    required this.inkOn,
    required this.text,
    required this.muted,
    required this.faint,
    required this.glass,
    required this.glassStrong,
    required this.field,
    required this.edge,
    required this.hairline,
    required this.track,
    required this.scrim,
    required this.success,
    required this.warning,
    required this.danger,
  });
  final Color bg;
  final Color card;
  final Color chip;
  final Color side;
  final Color sel;
  final Color ink;
  final Color inkOn;
  final Color text;
  final Color muted;
  final Color faint;
  final Color glass;
  final Color glassStrong;
  final Color field;
  final Color edge;
  final Color hairline;
  final Color track;
  final Color scrim;
  final Color success;
  final Color warning;
  final Color danger;
}

class OrvPhaseColors {
  const OrvPhaseColors({
    required this.dark,
    required this.base,
    required this.aurora,
    required this.veil,
    required this.colors,
  });
  final bool dark;
  final Color base;
  final List<Color> aurora;
  final Color veil;
  final OrvModeColors colors;
}

class OrvAccent {
  const OrvAccent({
    required this.light,
    required this.dark,
    required this.from,
    required this.to,
    required this.fillLight,
    required this.fillDark,
    required this.onLight,
    required this.onDark,
  });

  /// Readable as text on the page (light / dark mode).
  final Color light;
  final Color dark;
  final Color from;
  final Color to;

  /// The flood: the module colour that fills headers, and the text colour on it.
  final Color fillLight;
  final Color fillDark;
  final Color onLight;
  final Color onDark;
  Color fill(bool dark) => dark ? fillDark : fillLight;
  Color on(bool dark) => dark ? onDark : onLight;
  Color text(bool dark) => dark ? this.dark : light;
}

class OrvLabel {
  const OrvLabel({required this.light, required this.dark});
  final Color light;
  final Color dark;
}

class OrvSpring {
  const OrvSpring(this.stiffness, this.damping, this.mass);
  final double stiffness;
  final double damping;
  final double mass;
}

abstract final class OrvTokens {
  static const OrvModeColors light = OrvModeColors(
    bg: Color(0xFFF4F4F1),
    card: Color(0xFFFFFFFF),
    chip: Color(0xFFECEBE6),
    side: Color(0xFFFFFFFF),
    sel: Color(0xFFE9EEFF),
    ink: Color(0xFF121212),
    inkOn: Color(0xFFF4F4F1),
    text: Color(0xFF121212),
    muted: Color(0xFF5E5D58),
    faint: Color(0xFF7A7974),
    glass: Color(0xFFFFFFFF),
    glassStrong: Color(0xFFFFFFFF),
    field: Color(0xFFFFFFFF),
    edge: Color(0xFFE4E3DD),
    hairline: Color(0xFFE7E6E1),
    track: Color(0xFFECEBE6),
    scrim: Color(0x66121212),
    success: Color(0xFF137A3C),
    warning: Color(0xFF8A5A00),
    danger: Color(0xFFC2321A),
  );
  static const OrvModeColors dark = OrvModeColors(
    bg: Color(0xFF0C0C0E),
    card: Color(0xFF17171A),
    chip: Color(0xFF222226),
    side: Color(0xFF121214),
    sel: Color(0xFF1B2240),
    ink: Color(0xFFF3F3F1),
    inkOn: Color(0xFF0C0C0E),
    text: Color(0xFFF3F3F1),
    muted: Color(0xFFA9A8A3),
    faint: Color(0xFF85847F),
    glass: Color(0xFF17171A),
    glassStrong: Color(0xFF1C1C20),
    field: Color(0xFF1C1C20),
    edge: Color(0xFF2A2A2F),
    hairline: Color(0xFF26262A),
    track: Color(0xFF222226),
    scrim: Color(0x99000000),
    success: Color(0xFF5FD38D),
    warning: Color(0xFFFFD466),
    danger: Color(0xFFFF7A5C),
  );
  static const Map<OrvPhase, OrvPhaseColors> phases = {
    OrvPhase.dawn: OrvPhaseColors(
      dark: false,
      base: Color(0xFFF4F4F1),
      aurora: [Color(0xFFF4F4F1), Color(0xFFF4F4F1), Color(0xFFF4F4F1)],
      veil: Color(0x00000000),
      colors: light,
    ),
    OrvPhase.day: OrvPhaseColors(
      dark: false,
      base: Color(0xFFF4F4F1),
      aurora: [Color(0xFFF4F4F1), Color(0xFFF4F4F1), Color(0xFFF4F4F1)],
      veil: Color(0x00000000),
      colors: light,
    ),
    OrvPhase.dusk: OrvPhaseColors(
      dark: true,
      base: Color(0xFF0C0C0E),
      aurora: [Color(0xFF0C0C0E), Color(0xFF0C0C0E), Color(0xFF0C0C0E)],
      veil: Color(0x00000000),
      colors: dark,
    ),
    OrvPhase.night: OrvPhaseColors(
      dark: true,
      base: Color(0xFF0C0C0E),
      aurora: [Color(0xFF0C0C0E), Color(0xFF0C0C0E), Color(0xFF0C0C0E)],
      veil: Color(0x00000000),
      colors: dark,
    ),
  };
  static const Map<String, OrvAccent> modules = {
    'core': OrvAccent(
      light: Color(0xFF2448E0),
      dark: Color(0xFF9DB4FF),
      from: Color(0xFF121212),
      to: Color(0xFF121212),
      fillLight: Color(0xFF121212),
      fillDark: Color(0xFFF3F3F1),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFF121212),
    ),
    'today': OrvAccent(
      light: Color(0xFF2448E0),
      dark: Color(0xFF9DB4FF),
      from: Color(0xFF2E5BFF),
      to: Color(0xFF2E5BFF),
      fillLight: Color(0xFF2E5BFF),
      fillDark: Color(0xFF2E5BFF),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
    'money': OrvAccent(
      light: Color(0xFF3F6B00),
      dark: Color(0xFFC3F53C),
      from: Color(0xFFC3F53C),
      to: Color(0xFFC3F53C),
      fillLight: Color(0xFFC3F53C),
      fillDark: Color(0xFFC3F53C),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'ipo': OrvAccent(
      light: Color(0xFFB8320F),
      dark: Color(0xFFFF8A6B),
      from: Color(0xFFD63A17),
      to: Color(0xFFD63A17),
      fillLight: Color(0xFFD63A17),
      fillDark: Color(0xFFD63A17),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
    'mail': OrvAccent(
      light: Color(0xFF0B6B4A),
      dark: Color(0xFF5FD3A6),
      from: Color(0xFF0E7A55),
      to: Color(0xFF0E7A55),
      fillLight: Color(0xFF0E7A55),
      fillDark: Color(0xFF0E7A55),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
    'chat': OrvAccent(
      light: Color(0xFFA3216A),
      dark: Color(0xFFFFA9D9),
      from: Color(0xFFFF9BD2),
      to: Color(0xFFFF9BD2),
      fillLight: Color(0xFFFF9BD2),
      fillDark: Color(0xFFFF9BD2),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'drop': OrvAccent(
      light: Color(0xFF7A5600),
      dark: Color(0xFFFFD466),
      from: Color(0xFFFFC93D),
      to: Color(0xFFFFC93D),
      fillLight: Color(0xFFFFC93D),
      fillDark: Color(0xFFFFC93D),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'library': OrvAccent(
      light: Color(0xFF8F4A14),
      dark: Color(0xFFF0A867),
      from: Color(0xFFA3561A),
      to: Color(0xFFA3561A),
      fillLight: Color(0xFFA3561A),
      fillDark: Color(0xFFA3561A),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
    'assistant': OrvAccent(
      light: Color(0xFF0F6B64),
      dark: Color(0xFF5EEAD4),
      from: Color(0xFF0F766E),
      to: Color(0xFF0F766E),
      fillLight: Color(0xFF0F766E),
      fillDark: Color(0xFF0F766E),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
    'vault': OrvAccent(
      light: Color(0xFF121212),
      dark: Color(0xFFF3F3F1),
      from: Color(0xFF121212),
      to: Color(0xFF121212),
      fillLight: Color(0xFF121212),
      fillDark: Color(0xFFF3F3F1),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFF121212),
    ),
    'split': OrvAccent(
      light: Color(0xFF0B6E58),
      dark: Color(0xFF5ED3B4),
      from: Color(0xFF5ED3B4),
      to: Color(0xFF5ED3B4),
      fillLight: Color(0xFF5ED3B4),
      fillDark: Color(0xFF5ED3B4),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'brief': OrvAccent(
      light: Color(0xFFA34A00),
      dark: Color(0xFFFFB066),
      from: Color(0xFFFF8A1F),
      to: Color(0xFFFF8A1F),
      fillLight: Color(0xFFFF8A1F),
      fillDark: Color(0xFFFF8A1F),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'jobs': OrvAccent(
      light: Color(0xFF0B62A3),
      dark: Color(0xFF7CC8FF),
      from: Color(0xFF5AB8FF),
      to: Color(0xFF5AB8FF),
      fillLight: Color(0xFF5AB8FF),
      fillDark: Color(0xFF5AB8FF),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'day': OrvAccent(
      light: Color(0xFF0B62A3),
      dark: Color(0xFF7CC8FF),
      from: Color(0xFF5AB8FF),
      to: Color(0xFF5AB8FF),
      fillLight: Color(0xFF5AB8FF),
      fillDark: Color(0xFF5AB8FF),
      onLight: Color(0xFF121212),
      onDark: Color(0xFF121212),
    ),
    'pc': OrvAccent(
      light: Color(0xFF3C4A5C),
      dark: Color(0xFFB4C2D4),
      from: Color(0xFF3C4A5C),
      to: Color(0xFF3C4A5C),
      fillLight: Color(0xFF3C4A5C),
      fillDark: Color(0xFF56677D),
      onLight: Color(0xFFFFFFFF),
      onDark: Color(0xFFFFFFFF),
    ),
  };

  /// Colours people pick for projects and calendars (readable as text on glass in both modes).
  static const Map<String, OrvLabel> labels = {
    'sky': OrvLabel(light: Color(0xFF0B5CAD), dark: Color(0xFF7CC4FF)),
    'emerald': OrvLabel(light: Color(0xFF046C4E), dark: Color(0xFF6EE7B7)),
    'amber': OrvLabel(light: Color(0xFF8A4B00), dark: Color(0xFFFCD34D)),
    'violet': OrvLabel(light: Color(0xFF6D28D9), dark: Color(0xFFC4B5FD)),
    'coral': OrvLabel(light: Color(0xFFB4232C), dark: Color(0xFFFDA4AF)),
    'gold': OrvLabel(light: Color(0xFF7A5A00), dark: Color(0xFFFDE047)),
    'cyan': OrvLabel(light: Color(0xFF0B6278), dark: Color(0xFF67E8F9)),
    'slate': OrvLabel(light: Color(0xFF334155), dark: Color(0xFFCBD5E1)),
  };

  /// Minutes after midnight at which each phase begins (clock fallback when sunrise is unknown).
  static const Map<OrvPhase, int> phaseStarts = {
    OrvPhase.dawn: 300,
    OrvPhase.day: 480,
    OrvPhase.dusk: 1020,
    OrvPhase.night: 1200,
  };
  static const double radiusXs = 6;
  static const double radiusSm = 9;
  static const double radiusMd = 12;
  static const double radiusLg = 14;
  static const double radiusXl = 20;
  static const double radiusFull = 999;
  static const double glassPaneBlur = 0;
  static const double glassFloatBlur = 0;
  static const double glassHaloBlur = 0;
  static const OrvSpring springSnappy = OrvSpring(520, 34, 1);
  static const OrvSpring springSmooth = OrvSpring(300, 30, 1);
  static const OrvSpring springGentle = OrvSpring(160, 22, 1);
  static const Duration durationFast = Duration(milliseconds: 120);
  static const Duration durationBase = Duration(milliseconds: 200);
  static const Duration durationSlow = Duration(milliseconds: 320);
  static const Duration durationTheme = Duration(milliseconds: 1200);
  static const TextStyle hero = TextStyle(fontSize: 56, fontWeight: FontWeight.w800, letterSpacing: -0.84, height: 1);
  static const TextStyle display = TextStyle(
    fontSize: 46,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.69,
    height: 1,
  );
  static const TextStyle number = TextStyle(
    fontSize: 28,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.42,
    height: 1.05,
  );
  static const TextStyle title = TextStyle(
    fontSize: 21,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.21,
    height: 1.2,
  );
  static const TextStyle heading = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.07,
    height: 1.3,
  );
  static const TextStyle body = TextStyle(fontSize: 14, fontWeight: FontWeight.w400, letterSpacing: 0.00, height: 1.45);
  static const TextStyle small = TextStyle(fontSize: 12, fontWeight: FontWeight.w500, letterSpacing: 0.00, height: 1.4);
  static const TextStyle label = TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: 0.12, height: 1.2);
}
