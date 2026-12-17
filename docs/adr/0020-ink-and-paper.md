# ADR-0020: Ink & Paper, the design system for every ORVYN app

- Status: Accepted 2026-12-18
- Date: 2026-12-18
- Supersedes: the visual parts of ADR-0007's "Aurora Glass" (ADR-0007 itself, one token source, stays)
- Related: spec 0025 (rollout), spec 0026 (Today v2), `docs/design/principles.md`

## Context

Aurora Glass (frosted glass over a moving gradient) was striking but costly: blur on every card, text contrast that
depended on what drifted behind it, and screens that felt busy when the day was busy. A follow-up called Flood (bold
colour floods per place, big hero numbers) was built and then reverted by the founder on 2026-12-18 because it
looked loud and wasted space.

The founder chose a new direction on a design canvas (private): calm, compact, beautiful in light **and** dark,
mobile first, with web designed on its own terms.

## Decision

**Ink & Paper.** Warm paper and ink, one indigo signal colour, and a quiet colour per place used only in small
marks.

- **Colour.** Light: paper `#F4F2ED` behind white cards, ink `#17171A`. Dark is its own palette, not light
  inverted: near-black `#0B0B0D`, surfaces get lighter as they rise (`#151518` → `#1B1B20` → `#212127`), hues
  are brightened. One accent, indigo (`#4F46E5` fill in light, `#5E55F2` in dark). Place colours (Today blue,
  Money green, Mail teal, Chat pink, IPO orange, Library amber, Vault violet, Devices grey) never fill a screen:
  8 px marks, icon tiles, event blocks, chart series. Every text colour is ≥ 4.5:1 on every surface, enforced by
  `packages/design-tokens/test/contrast.test.ts`.
- **Type.** Geist, three weights (400, 500, 600). Every number that can change or sits in a column uses tabular
  figures (`font-variant-numeric: tabular-nums` / `FontFeature.tabularFigures()`); no monospace for money
  (Geist Mono is kept for the PC terminal and code only). Phone and web have their own sizes from one scale
  (`type.*.size` for phone, `type.*.web` for web): body 15 on the phone, 14 on the web, nothing read below 12.
- **Shape.** Radii 6 / 10 / 14 / 20 / 26 / full. Cards 20, buttons and inputs 14, chips and icon tiles 10,
  checkboxes 6, sheets and the phone dock 26. Nested corners stay concentric (inner = outer − gap). Android uses
  smooth (continuous) corners; the web uses `corner-shape: squircle` where supported.
- **Space and size.** 4-point grid. Phone gutter 16, card padding 14–16; web gutter 32–40, card padding 20–24,
  sidebar 280. Controls 28 / 34 / 40 / 48 / 56; phone rows ≥ 48; every tap target ≥ 44.
- **Depth.** No blur. Four levels (flat, card, float, sheet). Light uses hairlines and soft shadows; dark uses
  lighter surfaces with a 1 px top highlight and deep shadows.
- **Motion.** 120 / 200 / 320 ms and the existing springs; reduce-motion turns movement into short fades.
- **Navigation.** Phone: a floating dock (Home · Today · Capture · Money · Spaces) with Capture in the thumb's
  reach (tap to type, hold to speak). Web: a 280 px sidebar with grouped places and counts, ⌘K, and Capture `C`.
- **Theme.** Light, dark, or follow the system. "Follow the clock" stays as an option (light by day, dark from
  evening) but there is no animated background any more.

Old token names (`glass`, `glassStrong`, `edge`, `muted`, `faint`, `field`, `hairline`, `track`, the module
`from`/`to` gradients and the phases) are kept as aliases of the new roles so every screen moves at once; new code
uses the role names (`bg`, `surface`, `raised`, `sunken`, `line`, `lineStrong`, `text2`, `text3`,
`accentFill`, `accentInk`, `accentSoft`, the `*Soft` states, `size.*`). Aliases are removed when no code uses them.

## Consequences

- Cheaper to draw (no blur), predictable contrast, more content per screen.
- Every app (web, Android, Chrome extension, Windows companion, Android widget) must be restyled; spec 0025 tracks it.
- The aurora animation, the glass "edge light", and gradient accents are retired.
