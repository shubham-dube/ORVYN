# 0025 — tasks

- [x] T1 Tokens: Ink & Paper values in `tokens.json`, old names kept as aliases, `size` tokens, web type sizes,
      contrast tests on solid surfaces (both modes), generator updated (CSS, Tailwind, TS, Dart, Android, desktop).
- [x] T2 ADR-0020, design principles, DECISIONS D7.
- [x] T3 Web: primitives (`glass-*` utilities become cards/floats/sheets, aurora and orb retired, buttons, fields,
      bits), the app shell (sidebar, rail, phone dock, Spaces sheet), command bar, notification centre, every page
      swept for gradients, blur and hard-coded colours; light and dark.
- [x] T4 Android: `design/` (theme, Glass → cards, Aurora → paper, orb → dock capture, controls, toast), shell
      (dock + Spaces sheet), every feature screen swept; home widget layout and colours; light and dark.
- [ ] T5 Chrome extension: popup, side panel and content UI on the tokens; segmented tabs.
- [ ] T6 Windows companion: quick add and This PC pages on the tokens.
- [ ] T7 Checks: tokens test, typecheck, lint, web unit tests, `flutter analyze`, Flutter tests, extension build.

## Choices made while building

- "Follow the clock" stays (light from 06:00, dark from 19:00) but only switches light/dark; the aurora is gone.
- Web token gaps are filled in `apps/web/app/globals.css` from existing tokens, not in the package: `--orv-fill`
  and `--orv-fill-strong` (a 6–7% / stronger mix of text into the surface, for hover and pressed states),
  `--orv-tile-mix` (12% light, 15% dark: the place-colour tile behind sidebar and Spaces icons) and
  `--spacing-orv-sidebar` (an alias of `size.sidebar` so Tailwind can say `w-orv-sidebar`). There is no 8 px radius
  token; the 26 px sidebar tiles use 8 px literally. Candidates for `tokens.json`.
- Web shell: sidebar at ≥1024 px (groups Daily · Money · Keep · Devices · You; Assistant sits in Daily), 72 px rail
  at 768–1023 px, phone dock below (Home · Today · Capture · Money · Spaces). The sidebar's Capture button opens
  the command bar, as the dock's does; `C` does the same anywhere except Today, which claims `C` for a new task.
- Sidebar counts: Today = overdue + open today; Mail = the important count from `/inbox/counts`.
- The command bar dialog is named "Search or ask" (it was "Ask or do anything"); theme commands are
  "Appearance: …". Stored theme values from before are mapped: dawn/day → light, dusk/night → dark, auto → clock.
- The Google "G" in the sign-in button keeps Google's own colours; code-like text keeps the mono font.
- Android: the theme setting is Phone · Light · Dark · Clock (default: follow the phone); stored values from before
  map as on the web. Sheets are attached bottom sheets (light `bg`, dark `surface` + hairline, radius 26 on top).
- Android: the dock's Capture opens one sheet: the field (understood words highlighted, a Task card with "Add to
  Today"), Photo · Scan bill · Voice · File · Paste, "Or ask ORVYN" chips, "Just dropped", and typed commands (open a
  place, appearance, sign out). Holding Capture opens it listening. The old command list moved here from the Orb.
- Android: hard-coded radii were mapped to the nearest radius token (2–3 → full, 4–8 → xs, 9–12 → sm, 14–16 → md,
  18–20 → lg, 28 → xl); accent-alpha fills became the place's tint (`accentTint`), glows were removed.
- Android widget: the + is an ink button (token text colour with the paper colour on it, like the dock), radius
  `orvyn_radius` (so a circle at 40 dp); the generated colours have no on-accent, so the accent isn't used as a fill.
