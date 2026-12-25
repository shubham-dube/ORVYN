// Generated from packages/design-tokens/tokens.json — do not edit.
// ignore_for_file: constant_identifier_names
import 'package:flutter/painting.dart';

enum OrvPhase { dawn, day, dusk, night }

class OrvModeColors {
  const OrvModeColors({required this.bg, required this.surface, required this.raised, required this.sunken, required this.line, required this.lineStrong, required this.text, required this.text2, required this.text3, required this.muted, required this.faint, required this.accentFill, required this.accentInk, required this.accentSoft, required this.onAccent, required this.inverse, required this.onInverse, required this.glass, required this.glassStrong, required this.field, required this.edge, required this.hairline, required this.track, required this.scrim, required this.ring, required this.selected, required this.success, required this.successSoft, required this.warning, required this.warningSoft, required this.danger, required this.dangerSoft, required this.warningLine, required this.onTime, required this.late, required this.skipped, required this.skippedSoft, required this.skippedInk});
  final Color bg;
  final Color surface;
  final Color raised;
  final Color sunken;
  final Color line;
  final Color lineStrong;
  final Color text;
  final Color text2;
  final Color text3;
  final Color muted;
  final Color faint;
  final Color accentFill;
  final Color accentInk;
  final Color accentSoft;
  final Color onAccent;
  final Color inverse;
  final Color onInverse;
  final Color glass;
  final Color glassStrong;
  final Color field;
  final Color edge;
  final Color hairline;
  final Color track;
  final Color scrim;
  final Color ring;
  final Color selected;
  final Color success;
  final Color successSoft;
  final Color warning;
  final Color warningSoft;
  final Color danger;
  final Color dangerSoft;
  final Color warningLine;
  final Color onTime;
  final Color late;
  final Color skipped;
  final Color skippedSoft;
  final Color skippedInk;
}

class OrvPhaseColors {
  const OrvPhaseColors({required this.dark, required this.base, required this.aurora, required this.veil, required this.colors});
  final bool dark;
  final Color base;
  final List<Color> aurora;
  final Color veil;
  final OrvModeColors colors;
}

class OrvAccent {
  const OrvAccent({required this.light, required this.dark, required this.from, required this.to});
  final Color light;
  final Color dark;
  final Color from;
  final Color to;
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
  static const OrvModeColors light = OrvModeColors(bg: Color(0xFFF4F2ED), surface: Color(0xFFFFFFFF), raised: Color(0xFFFAF9F6), sunken: Color(0xFFEEEBE4), line: Color(0xFFE4E0D8), lineStrong: Color(0xFFD2CDC3), text: Color(0xFF17171A), text2: Color(0xFF5F5E5A), text3: Color(0xFF6C6963), muted: Color(0xFF5F5E5A), faint: Color(0xFF6C6963), accentFill: Color(0xFF4F46E5), accentInk: Color(0xFF3730A3), accentSoft: Color(0xFFE9E7FC), onAccent: Color(0xFFFFFFFF), inverse: Color(0xFF17171A), onInverse: Color(0xFFFFFFFF), glass: Color(0xFFFFFFFF), glassStrong: Color(0xFFFFFFFF), field: Color(0xFFFAF9F6), edge: Color(0xFFE4E0D8), hairline: Color(0xFFE4E0D8), track: Color(0xFFEEEBE4), scrim: Color(0x6B0A0A0C), ring: Color(0x2E4F46E5), selected: Color(0xFFF7F6FF), success: Color(0xFF0B6E49), successSoft: Color(0xFFDDF2E8), warning: Color(0xFFAB4E0E), warningSoft: Color(0xFFFBEBDD), danger: Color(0xFFB42318), dangerSoft: Color(0xFFFDE5E2), warningLine: Color(0xFFD98A4E), onTime: Color(0xFF295FE2), late: Color(0xFFC9731A), skipped: Color(0xFF7C5CD6), skippedSoft: Color(0xFFF1EDFC), skippedInk: Color(0xFF5236A8));
  static const OrvModeColors dark = OrvModeColors(bg: Color(0xFF0B0B0D), surface: Color(0xFF151518), raised: Color(0xFF1B1B20), sunken: Color(0xFF101013), line: Color(0xFF24242A), lineStrong: Color(0xFF34343C), text: Color(0xFFEDECE8), text2: Color(0xFFA09E99), text3: Color(0xFF8C8A85), muted: Color(0xFFA09E99), faint: Color(0xFF8C8A85), accentFill: Color(0xFF5E55F2), accentInk: Color(0xFFC9C5FF), accentSoft: Color(0xFF25224D), onAccent: Color(0xFFFFFFFF), inverse: Color(0xFFEDECE8), onInverse: Color(0xFF17171A), glass: Color(0xFF151518), glassStrong: Color(0xFF1B1B20), field: Color(0xFF1B1B20), edge: Color(0xFF24242A), hairline: Color(0xFF24242A), track: Color(0xFF24242A), scrim: Color(0x99000000), ring: Color(0x477C74FF), selected: Color(0xFF1B1B21), success: Color(0xFF4FD19C), successSoft: Color(0xFF10291E), warning: Color(0xFFF0A04B), warningSoft: Color(0xFF2A1F14), danger: Color(0xFFFF8A7E), dangerSoft: Color(0xFF33171A), warningLine: Color(0xFF8A5A2A), onTime: Color(0xFF7AA3FF), late: Color(0xFFF0A35E), skipped: Color(0xFFB7A3FF), skippedSoft: Color(0xFF241D3D), skippedInk: Color(0xFFCFC2FF));
  static const Map<OrvPhase, OrvPhaseColors> phases = {
    OrvPhase.dawn: OrvPhaseColors(dark: false, base: Color(0xFFF4F2ED), aurora: [Color(0xFFF4F2ED), Color(0xFFF4F2ED), Color(0xFFF4F2ED)], veil: Color(0x00000000), colors: light),
    OrvPhase.day: OrvPhaseColors(dark: false, base: Color(0xFFF4F2ED), aurora: [Color(0xFFF4F2ED), Color(0xFFF4F2ED), Color(0xFFF4F2ED)], veil: Color(0x00000000), colors: light),
    OrvPhase.dusk: OrvPhaseColors(dark: true, base: Color(0xFF0B0B0D), aurora: [Color(0xFF0B0B0D), Color(0xFF0B0B0D), Color(0xFF0B0B0D)], veil: Color(0x00000000), colors: dark),
    OrvPhase.night: OrvPhaseColors(dark: true, base: Color(0xFF0B0B0D), aurora: [Color(0xFF0B0B0D), Color(0xFF0B0B0D), Color(0xFF0B0B0D)], veil: Color(0x00000000), colors: dark),
  };
  static const Map<String, OrvAccent> modules = {
    'core': OrvAccent(light: Color(0xFF4F46E5), dark: Color(0xFF8F88FF), from: Color(0xFF4F46E5), to: Color(0xFF4F46E5)),
    'today': OrvAccent(light: Color(0xFF295FE2), dark: Color(0xFF7AA3FF), from: Color(0xFF295FE2), to: Color(0xFF295FE2)),
    'drop': OrvAccent(light: Color(0xFF4F46E5), dark: Color(0xFF8F88FF), from: Color(0xFF4F46E5), to: Color(0xFF4F46E5)),
    'money': OrvAccent(light: Color(0xFF0B7950), dark: Color(0xFF4FD19C), from: Color(0xFF0B7950), to: Color(0xFF0B7950)),
    'library': OrvAccent(light: Color(0xFF935D0F), dark: Color(0xFFE8B35E), from: Color(0xFF935D0F), to: Color(0xFF935D0F)),
    'assistant': OrvAccent(light: Color(0xFF4F46E5), dark: Color(0xFF8F88FF), from: Color(0xFF4F46E5), to: Color(0xFF4F46E5)),
    'vault': OrvAccent(light: Color(0xFF6D4AD6), dark: Color(0xFFAE9AFF), from: Color(0xFF6D4AD6), to: Color(0xFF6D4AD6)),
    'chat': OrvAccent(light: Color(0xFFBE2F6C), dark: Color(0xFFF37BB1), from: Color(0xFFBE2F6C), to: Color(0xFFBE2F6C)),
    'ipo': OrvAccent(light: Color(0xFFAC4D16), dark: Color(0xFFF6A774), from: Color(0xFFAC4D16), to: Color(0xFFAC4D16)),
    'jobs': OrvAccent(light: Color(0xFF0D7483), dark: Color(0xFF62CFDC), from: Color(0xFF0D7483), to: Color(0xFF0D7483)),
    'mail': OrvAccent(light: Color(0xFF0D7483), dark: Color(0xFF62CFDC), from: Color(0xFF0D7483), to: Color(0xFF0D7483)),
    'split': OrvAccent(light: Color(0xFF0B7950), dark: Color(0xFF4FD19C), from: Color(0xFF0B7950), to: Color(0xFF0B7950)),
    'brief': OrvAccent(light: Color(0xFF935D0F), dark: Color(0xFFE8B35E), from: Color(0xFF935D0F), to: Color(0xFF935D0F)),
    'devices': OrvAccent(light: Color(0xFF5F5E5A), dark: Color(0xFFA09E99), from: Color(0xFF5F5E5A), to: Color(0xFF5F5E5A)),
  };
  /// Colours people pick for projects and calendars (readable as text on glass in both modes).
  static const Map<String, OrvLabel> labels = {
    'sky': OrvLabel(light: Color(0xFF295FE2), dark: Color(0xFF7AA3FF)),
    'emerald': OrvLabel(light: Color(0xFF0B7950), dark: Color(0xFF4FD19C)),
    'amber': OrvLabel(light: Color(0xFF935D0F), dark: Color(0xFFE8B35E)),
    'violet': OrvLabel(light: Color(0xFF6D4AD6), dark: Color(0xFFAE9AFF)),
    'coral': OrvLabel(light: Color(0xFFBE2F6C), dark: Color(0xFFF37BB1)),
    'gold': OrvLabel(light: Color(0xFF856500), dark: Color(0xFFE8C547)),
    'cyan': OrvLabel(light: Color(0xFF0D7483), dark: Color(0xFF62CFDC)),
    'slate': OrvLabel(light: Color(0xFF5F5E5A), dark: Color(0xFFA09E99)),
  };
  /// Chart colours: how far a round is, money locked, over what is held, gains and costs.
  static const Map<String, OrvLabel> chart = {
    'asked': OrvLabel(light: Color(0xFFA5A0F5), dark: Color(0xFF6E67D8)),
    'out': OrvLabel(light: Color(0xFFCFCABF), dark: Color(0xFF4A4A55)),
    'range': OrvLabel(light: Color(0xFFBFE6D3), dark: Color(0xFF1F5A42)),
    'lockA': OrvLabel(light: Color(0xFFC9C5F7), dark: Color(0xFF4A44A0)),
    'lockB': OrvLabel(light: Color(0xFFE4E2FB), dark: Color(0xFF332E6B)),
    'skipA': OrvLabel(light: Color(0xFFBDB7AA), dark: Color(0xFF55545C)),
    'skipB': OrvLabel(light: Color(0xFFDAD6CC), dark: Color(0xFF3A3A43)),
    'over': OrvLabel(light: Color(0xFFAB4E0E), dark: Color(0xFFD9822B)),
    'gain': OrvLabel(light: Color(0xFF0B7950), dark: Color(0xFF2E9E72)),
    'cost': OrvLabel(light: Color(0xFFC9731A), dark: Color(0xFFE3A05E)),
  };
  /// Lettered tiles for people and companies, picked by name; white letters on each.
  static const List<Color> avatarPeople = [Color(0xFF0D6470), Color(0xFF123F8C), Color(0xFF0B6E49), Color(0xFF7A2E12), Color(0xFFB3261E), Color(0xFFA8501C), Color(0xFF3F5E3A), Color(0xFF6B3FA0), Color(0xFF8A1F4D)];
  static const List<Color> avatarCompanies = [Color(0xFF0F5F73), Color(0xFF6B4E16), Color(0xFF1B4F8C), Color(0xFF5B2A86), Color(0xFF0B6E49), Color(0xFF8A3B12)];
  static const Color avatarUnknown = Color(0xFF5F5E5A);
  static const Color avatarQuiet = Color(0xFF6C6963);
  /// Minutes after midnight at which each phase begins (clock fallback when sunrise is unknown).
  static const Map<OrvPhase, int> phaseStarts = {OrvPhase.dawn: 360, OrvPhase.day: 480, OrvPhase.dusk: 1140, OrvPhase.night: 1260};
  static const double radiusXs = 6;
  static const double radiusSm = 10;
  static const double radiusMd = 14;
  static const double radiusLg = 20;
  static const double radiusXl = 26;
  static const double radiusFull = 999;
  static const double space0 = 0;
  static const double space1 = 4;
  static const double space2 = 8;
  static const double space3 = 12;
  static const double space4 = 16;
  static const double space5 = 20;
  static const double space6 = 24;
  static const double space8 = 32;
  static const double space10 = 40;
  static const double space12 = 48;
  static const double space16 = 64;
  static const double sizeXs = 28;
  static const double sizeSm = 34;
  static const double sizeMd = 40;
  static const double sizeLg = 48;
  static const double sizeXl = 56;
  static const double sizeTouch = 44;
  static const double sizeRow = 48;
  static const double sizeRowCompact = 40;
  static const double sizeRowTwoLine = 60;
  static const double sizeDock = 64;
  static const double sizeSidebar = 280;
  static const double glassPaneBlur = 0;
  static const double glassFloatBlur = 0;
  static const double glassHaloBlur = 0;
  static const OrvSpring springSnappy = OrvSpring(520, 34, 1);
  static const OrvSpring springSmooth = OrvSpring(300, 30, 1);
  static const OrvSpring springGentle = OrvSpring(160, 22, 1);
  static const Duration durationFast = Duration(milliseconds: 120);
  static const Duration durationBase = Duration(milliseconds: 200);
  static const Duration durationSlow = Duration(milliseconds: 320);
  static const Duration durationTheme = Duration(milliseconds: 240);
  static const TextStyle display = TextStyle(fontSize: 34, fontWeight: FontWeight.w600, letterSpacing: -1.19, height: 1.1);
  static const TextStyle title = TextStyle(fontSize: 26, fontWeight: FontWeight.w600, letterSpacing: -0.65, height: 1.2);
  static const TextStyle title2 = TextStyle(fontSize: 20, fontWeight: FontWeight.w600, letterSpacing: -0.30, height: 1.3);
  static const TextStyle heading = TextStyle(fontSize: 17, fontWeight: FontWeight.w600, letterSpacing: -0.17, height: 1.3);
  static const TextStyle body = TextStyle(fontSize: 15, fontWeight: FontWeight.w400, letterSpacing: 0.00, height: 1.5);
  static const TextStyle callout = TextStyle(fontSize: 14, fontWeight: FontWeight.w400, letterSpacing: 0.00, height: 1.45);
  static const TextStyle small = TextStyle(fontSize: 13, fontWeight: FontWeight.w400, letterSpacing: 0.00, height: 1.45);
  static const TextStyle caption = TextStyle(fontSize: 12, fontWeight: FontWeight.w500, letterSpacing: 0.06, height: 1.35);
  static const TextStyle label = TextStyle(fontSize: 11, fontWeight: FontWeight.w600, letterSpacing: 0.77, height: 1.3);
}
