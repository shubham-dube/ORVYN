import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/design/theme.dart';
import 'package:orvyn/features/common.dart';

void main() {
  test('"follow the clock" is light from 06:00 and dark from 19:00 (tokens.json phase starts, same as the web)', () {
    bool at(int h, [int m = 0]) => darkAt(DateTime(2026, 11, 16, h, m));
    expect(
      [at(5, 59), at(6), at(12), at(18, 59), at(19), at(23), at(0)],
      [true, false, false, false, true, true, true],
    );
  });

  test('light and dark ignore the clock; "phone" follows the phone', () {
    final noon = DateTime(2026, 1, 1, 12);
    expect(resolveDark(ThemePreference.dark, noon), isTrue);
    expect(resolveDark(ThemePreference.light, DateTime(2026, 1, 1, 23)), isFalse);
    expect(resolveDark(ThemePreference.clock, noon), isFalse);
    expect(resolveDark(ThemePreference.system, noon, systemDark: true), isTrue);
    expect(resolveDark(ThemePreference.system, noon), isFalse);
  });

  test('a stored Aurora preference still means the same thing', () {
    expect(themePreferenceFrom('auto'), ThemePreference.clock);
    expect(themePreferenceFrom('day'), ThemePreference.light);
    expect(themePreferenceFrom('dawn'), ThemePreference.light);
    expect(themePreferenceFrom('night'), ThemePreference.dark);
    expect(themePreferenceFrom('dark'), ThemePreference.dark);
    expect(themePreferenceFrom(null), ThemePreference.system);
  });

  test('greeting follows the clock, not the chosen look', () {
    expect(greetingAt(DateTime(2026, 1, 1, 14)), 'Good afternoon');
    expect(greetingAt(DateTime(2026, 1, 1, 6)), 'Good morning');
    expect(greetingAt(DateTime(2026, 1, 1, 23)), 'Good night');
  });

  test('every place has a colour; dark uses the brightened one; roles come from the mode', () {
    const night = OrvLook(dark: true, module: 'money');
    const day = OrvLook(dark: false, module: 'money');
    expect(night.accent, OrvTokens.modules['money']!.dark);
    expect(day.accent, OrvTokens.modules['money']!.light);
    expect(night.c.bg, OrvTokens.dark.bg);
    expect(day.c.accentFill, OrvTokens.light.accentFill);
    for (final k in ['today', 'drop', 'money', 'library', 'vault', 'assistant', 'chat', 'ipo', 'jobs']) {
      expect(OrvTokens.modules.containsKey(k), isTrue, reason: k);
    }
  });
}
