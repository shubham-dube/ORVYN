# ADR-0020: The Flood design system

- Status: Accepted 2026-12-14 (the founder approved Flood, the side flood for wide screens and the Notch mark)
- Date: 2026-12-14
- Related: ADR-0007 (one token source), spec 0025, DECISIONS D-0025-*
- Supersedes: the "Aurora Glass" direction (D7, D10, the old `design/principles.md`)

## Context

Aurora Glass (frosted glass over a drifting gradient) looked heavy, read poorly in light mode, cost blur on
every frame and made every screen look the same. The founder rejected four further rounds and chose **Flood**
from round 6, then asked for a desktop-native version for the web and the Windows app.

## Options

1. Keep the glass, tone it down. Rejected: the founder wants a clean break.
2. A neutral system with small accents. Rejected in rounds 2 to 4 ("too similar", "not wow").
3. **Flood**: the screen's own colour fills the top (phone) or a left panel (wide screens) and holds one big
   number; everything else sits on calm, solid surfaces. Chosen.

## Decision

- **Colour means a place.** Each module owns a flood colour, a text-on colour and an accent for text
  (`tokens.json → modules.<m>.fill / on / light / dark`). Neutral surfaces: `bg`, `card`, `chip`, `side`,
  `sel`, `ink`. No gradients, no glass, no glow, no blur. Shadows only on things that float.
- **Phone (< 600 px):** the flood takes the top third (status bar, title, big number); a sheet with 20 px
  top corners slides over it. A short bottom bar with four places (Home, Today, Money, the current space) and
  a separate contextual button (56 px, radius 16) in the screen's colour. Spaces open as a sheet with a search
  and a grid; holding a tile pins it to the bar.
- **Tablet (600–1024 px):** a rail instead of the bar.
- **Wide screens (≥ 1024 px), "side flood":** a 248 px sidebar (search/ask ⌘K, +, spaces with swatches and
  counts, pinned), a 48 px top bar (breadcrumbs, views, actions with key hints), a 330 px flood panel on the
  left of the content with the hero number, dense 38 px rows and an inspector on the right. J/K move, Enter
  opens, the palette parses "₹450 zomato yesterday" into a draft.
- **Type:** Mona Sans (variable width and weight). Numbers at width 88 %, weight 750, without tabular
  figures (Mona's tabular zero is dotted). Scale: hero 56, display 46, number 28, title 21, heading 15,
  body 14, small 12, label 12.
- **Shape:** radii 6 / 9 / 12 / 14 / 20 (tag, chip, button, card, sheet); the contextual button 16.
- **Mark:** Notch, an "o" with a gap at the top right where a small rounded square waits; the square doubles
  as the unread badge. Drawn by `brand/build.mjs` from the tokens; "for now", so it can be replaced there.
- **Themeable:** every app reads only token names. The old names (`glass`, `edge`, `accent-grad`, phases)
  stay as aliases with Flood values so a future theme is a change to `tokens.json` alone. Contrast tests run
  on every pair that is drawn (text on surfaces, `on` over each fill, accents on surfaces).

## Consequences

- Faster screens (no blur), better legibility in light mode, each module recognisable at a glance.
- Every module needs a hero number and a clear primary action; spec 0025 lists them.
- Dark mode uses the light fill where white text on the darker fill would fail 4.5:1 (IPO, Mail, Library,
  Assistant).
- The circadian phases remain as names (dawn/day light, dusk/night dark) but no longer change colours beyond
  light/dark.
