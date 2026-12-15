# Design language — Flood

Decision: ADR-0020 (replaces Aurora Glass). Spec: `specs/0025-flood-design`. Mockups:
https://claude.ai/artifact/JUd4TycdJ5JYJ8EdG2wi7h (private to the founder).

ORVYN should feel clean, quick and certain: calm neutral surfaces, and one bold block of colour that tells you
where you are and the one number that matters there.

## Foundations

### 1. Colour means a place

- Every place (Today, Money, IPO, Mail, …) owns a **flood** colour, a colour for text on it, and an accent for
  text on neutral surfaces. Nothing else is coloured: no decoration, no gradients.
- Neutral surfaces: `bg` (page), `card`, `chip`, `side` (sidebar), `sel` (selected row), `ink` (primary
  buttons). Semantic success, warning, danger.
- Light and dark mode both exist. "Auto" follows the system (or the sun, as before: dawn/day light,
  dusk/night dark).

### 2. The flood

- **Phone:** the top third of the screen is the place's colour, with the title and the big number. The content
  sits on a sheet (20 px top corners) that overlaps the flood by 18 px.
- **Wide screens:** a 330 px panel on the left of the content carries the flood, the hero number and the key
  facts; the list fills the middle; an inspector opens on the right.

### 3. Type

- **Mona Sans** for everything. Numbers at width 88 %, weight 750; not tabular (Mona's tabular zero is dotted).
- Scale: hero 56 · display 46 · number 28 · title 21/650 · heading 15/650 · body 14 · small 12 · label 12/650.
- One big number per screen.

### 4. Shape and depth

- Radii 6 tag · 9 chip · 12 button · 14 card · 20 sheet; the contextual button 16.
- Flat by default: a 1 px hairline separates. Shadows only on things that float (sheets, menus, toasts, the
  contextual button).

### 5. Motion

- Springs from the tokens (snappy, smooth, gentle), 120–320 ms, interruptible.
- The sheet slides over the flood; numbers roll when they change; reduced motion turns these into fades.

## Navigation

- **Phone:** a short bottom bar with four places (Home, Today, Money, the current space). Spaces opens a sheet
  with a search and a grid of every place with live counts; hold a tile to pin it. The contextual button sits
  bottom right in the screen's colour; on Home it opens a menu (Ask, Task, Spend, Note, Scan, Say).
- **Tablet:** a rail.
- **Desktop:** a 248 px sidebar, a 48 px top bar with breadcrumbs, views and actions with key hints, ⌘K for
  everything. J/K move, Enter opens, Esc closes, `C` creates.

## The mark

**Notch**: an "o" with a gap at the top right where a small rounded square waits. The square is also the
unread badge. Built by `brand/build.mjs`.

## Feedback

- Toasts: dark + Undo (4 s), progress, red error that stays, yellow offline.
- In-app push: a card in the module colour drops over the flood, with actions.
- Loading: skeletons shaped like the content; the Notch ring turns for longer waits.
- Quiet hours 22–07: only money and IPO deadlines get through.

## Craft rules

- Every interactive element has hover, press, focus-visible and disabled states.
- Empty states: one line and one action.
- Icons: Lucide, 1.75 px stroke.
- Accessibility: AA contrast in both modes (tested on every pair the UI draws), full keyboard, labels,
  dynamic type, reduced motion, colour never the only signal.

## Implementation

Everything lives in `packages/design-tokens/tokens.json` and generates CSS variables and the Tailwind theme
(web, extension, desktop), a Dart file (Flutter) and Android colour resources. Components read token names
only, so a new theme is a change to that file.
