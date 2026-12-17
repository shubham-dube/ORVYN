# 0025 — tasks

- [x] T1 Tokens: Ink & Paper values in `tokens.json`, old names kept as aliases, `size` tokens, web type sizes,
      contrast tests on solid surfaces (both modes), generator updated (CSS, Tailwind, TS, Dart, Android, desktop).
- [x] T2 ADR-0020, design principles, DECISIONS D7.
- [ ] T3 Web: primitives (`glass-*` utilities become cards/floats/sheets, aurora and orb retired, buttons, fields,
      bits), the app shell (sidebar, rail, phone dock, Spaces sheet), command bar, notification centre, every page
      swept for gradients, blur and hard-coded colours; light and dark.
- [ ] T4 Android: `design/` (theme, Glass → cards, Aurora → paper, orb → dock capture, controls, toast), shell
      (dock + Spaces sheet), every feature screen swept; home widget layout and colours; light and dark.
- [ ] T5 Chrome extension: popup, side panel and content UI on the tokens; segmented tabs.
- [ ] T6 Windows companion: quick add and This PC pages on the tokens.
- [ ] T7 Checks: tokens test, typecheck, lint, web unit tests, `flutter analyze`, Flutter tests, extension build.

## Choices made while building

- "Follow the clock" stays (light from 06:00, dark from 19:00) but only switches light/dark; the aurora is gone.
