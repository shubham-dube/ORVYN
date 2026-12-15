# 0025 — tasks

- [x] Tokens: Flood palette, module fills, type, radii, contrast tests
- [x] Brand: Notch mark, icons for every app, OG card (`node brand/build.mjs`)
- [x] Web: system restyle (surfaces, font, logo, loader, toasts)
- [x] Web: shell (sidebar, rail, bottom bar, contextual button, Spaces)
- [x] Web: Home, Today, Money, IPO floods
- [x] Web: the other places
- [x] Android: theme, shell, floods, widget
- [x] Extension popup
- [x] Windows app UI

## Choices made while building

- Dark mode uses the light fill for IPO, Mail, Library and Assistant (white on the darker fill failed 4.5:1).
- Old token names (`glass`, `accent-grad`, phases) stay as aliases so nothing breaks while screens move over.
- Re-theming later is one place: `tokens.json` (colours, radii, type) and the font assets. Web, Android, the
  extension and the desktop windows read nothing else; the Flutter `Glass`, `Aurora` and `Orb` widgets keep
  their names but draw Flood, so a future theme can change them without touching screens.
- Android ships static Mona Sans cuts made from the OFL variable font (Flutter does not drive the width
  axis from `fontWeight`), plus a narrow 88% / 750 cut for numbers — the web's `.num`.
- On a flood, widgets use a _flooded look_: text, lines and quiet surfaces take the flood's own text colour,
  and a primary button inverts. Any existing control reads right on any place colour without knowing it.
- Phones: the status bar takes the place's colour on screens that open on their flood; the bottom bar is
  Home, Today, Money and Spaces (which shows the place you are in); the round ink button opens "Ask or do
  anything" with quick starts for Task, Spend, Note and Ask.
- Light/dark on phones is now Auto (by the clock), Day or Night; dawn and dusk remain as aliases in the
  tokens so stored choices still resolve.
- The desktop windows follow the system's light or dark (`ui/theme.js`); the main window is the web app.

## Later

- [ ] Web: Chat, Assistant and PC keep their full-height layouts without a flood; revisit once used.
- [ ] Android: Chat, Assistant, PC, Mail and the pushed detail screens keep plain titles in Flood type.
- [ ] Android: a medium "Money this month" widget on the lime flood.
