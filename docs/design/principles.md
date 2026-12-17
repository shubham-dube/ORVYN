# Design language — "Ink & Paper"

Decision: [ADR-0020](../adr/0020-ink-and-paper.md). Rollout: [spec 0025](../specs/0025-ink-and-paper/spec.md).
Every value lives in `packages/design-tokens/tokens.json`.

ORVYN should feel like a well-made notebook: warm paper, crisp ink, one signal colour, and your day's content as the
thing that stands out. Calm enough to open fifty times a day; dense enough to see the whole day at once; beautiful in
light and in dark.

## Principles

1. **Content is the colour.** Neutrals carry about 90 % of a screen, the indigo accent marks the one thing to do,
   place colours live only in small marks (dots, icon tiles, event blocks, chart series).
2. **Compact, not cramped.** Rows ≥ 48 on the phone and 40–48 on the web, a 4-point grid, generous gutters. Show the
   whole day without scrolling where possible.
3. **The thumb decides the phone.** Capture, quick add and the main actions sit at the bottom; the dock's centre
   button captures anything (tap to type, hold to speak).
4. **The web is its own design.** A real sidebar, multi-column layouts, keyboard first (`⌘K`, `C`, `J/K`), panels
   instead of full-screen sheets.
5. **Dark is designed, not inverted.** Surfaces get lighter as they rise; every colour is checked on every surface.
6. **Numbers line up.** Tabular figures on every amount, time and count; Geist throughout, three weights.
7. **Quiet motion.** 120 / 200 / 320 ms, springs for sheets, nothing ambient, reduce-motion respected.
8. **Every list has four states**: loading (skeletons shaped like content), empty (what to do next), error (stays
   until fixed), and full.

## Signature details

- **Now line** on every timeline (Today, Home's day strip, the web day ribbon).
- **Needs you**: one list of everything waiting for a yes, with one-tap (or one-key) answers.
- **Understood as you type**: quick add highlights the words it read and turns them into chips you can tap.
- **Free time is visible**: gaps in the day show as free slots you can fill.
