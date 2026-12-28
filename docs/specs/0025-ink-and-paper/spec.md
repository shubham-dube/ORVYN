# 0025 — Ink & Paper: the new look on every app

Status: **Building** · 2026-12-18 · ADR-0020 · Tasks: [tasks.md](tasks.md)
Surfaces: web, Android (app + home widget), Chrome extension, Windows companion.

## Goal

Every ORVYN app looks like one product in the Ink & Paper system (ADR-0020), in light and dark, with no glass,
no aurora and no gradients left. Behaviour does not change in this spec (Today's redesign is spec 0026).

## Reference

The approved canvas (private to the founder) holds the phone screens (Home, Today, Money, Capture, light and dark),
the web Home (light and dark) and four foundation boards (Type, Colour, Shape/space/depth, Components). Every value
on those boards is a token in `packages/design-tokens/tokens.json`.

## Rules every app follows

1. **Tokens only.** Colours, radii, sizes, durations and fonts come from the generated tokens
   (`tokens.css`/`theme.css`, `tokens.g.dart`, the desktop's `tokens.css`). Prefer the role names
   (`bg surface raised sunken line lineStrong text text2 text3 accentFill accentInk accentSoft success* warning*
danger*`); the aliases (`glass edge muted faint field hairline track`) still resolve but are not used in new code.
2. **Surfaces.** The page is `bg`. Cards are `surface` + 1 px `line` + radius 20 + `shadow` (dark: the inset top
   highlight is part of the token). Menus, toasts, the dock and popovers are `shadowFloat`; sheets and dialogs
   `shadowBig` over `scrim`. No `backdrop-filter`, no blur, no gradient backgrounds, no glow.
3. **Accent.** The one primary action on a screen is `accentFill` with `onAccent` text. Secondary actions are
   ink (`inverse` / `onInverse`), outline (`surface` + `lineStrong`) or ghost. Selected states use `accentSoft` /
   `accentInk`. Place colours (`modules.*`) only colour marks, icon tiles (the colour at ~12 % on light, ~15 % on
   dark behind the icon in full colour), event blocks and chart series; never a page or a header band.
4. **Type.** Geist; weights 400/500/600 only; tabular figures on every amount, time, count and date number. Use
   the scale (`display title title2 heading body callout small caption label`). Section labels are `label`
   (uppercase, tracked). Nothing a person reads is below 12 px/sp (tab labels 11).
5. **Shape.** Cards 20, sheets/dialogs/dock 26, buttons/inputs/selected rows 14, chips/icon tiles/small buttons 10,
   checkboxes/kbd 6, pills/avatars full.
6. **Sizes.** Phone: gutter 16, controls 48, rows ≥ 48. Web: gutter 32–40, controls 40, rows 40–48. Hit areas ≥ 44.
7. **Fields.** One border (`lineStrong`), `raised` fill; focus turns the border `accentFill` with a 4 px `ring`
   halo. Never a box in a box.
8. **Icons.** Lucide, stroke 1.75 (2 at 16 px), sizes 16/20/24.
9. **Dark is designed.** Check every screen in dark: surfaces step up in lightness, borders stay visible,
   nothing relies on a shadow alone.
10. **Motion.** Durations 120/200/320 and the springs; respect reduce-motion. No ambient animation.

## Navigation

- **Phone (Android, and the web below 768 px):** a floating dock 64 high, radius 26, `inverse` background in
  light (ink) and `raised` + `lineStrong` border in dark, 16 from the sides and bottom: Home · Today · **Capture**
  (a 52 px `accentFill` square, radius 17: tap opens the capture sheet, hold speaks) · Money · Spaces (a sheet with
  every other place: search + grid). The orb is retired; its jobs move to Capture.
- **Back on the phone never leaves the app from a place other than Home:** it first closes what is open on top
  (a sheet, a pushed page, a selection, another day in Today), then goes Home. Only Home lets Back leave.
- **Web ≥ 1024 px:** a 280 px sidebar on `bg` with a hairline right edge: the ORVYN mark, notifications, a
  "Search or ask ⌘K" field and a **Capture** button (`C`), then places with a coloured 26 px icon tile and counts,
  grouped Daily (Home, Today, Drop, Mail, Chat) · Money (Money, Split, IPO desk, Brief) · Keep (Library, Vault) ·
  Devices (My Day, My PC), and the account + sync status at the bottom. 768–1023 px: a 72 px icon rail.
  A button beside the bell (or `Ctrl/⌘ B`) folds the sidebar to that rail and back, on every page; the browser remembers it.
- **Chrome extension popup and side panel:** the same surfaces and type; the tab bar is a segmented control.
- **Windows companion (quick add, This PC):** the same tokens via `apps/desktop/ui/tokens.css`.

## Feedback

- Toasts: `inverse` surface, `onInverse` text, an Undo button, radius 14, `shadowFloat`.
- Loading: skeletons shaped like the content on `sunken`; a small spinner only past 400 ms.
- Errors stay until fixed (`dangerSoft` + `danger`); offline is `warningSoft`.

## Out of scope

Behaviour changes (spec 0026 does Today), new API, new modules.
