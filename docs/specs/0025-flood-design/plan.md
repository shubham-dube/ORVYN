# 0025 — plan

1. **Tokens** (`packages/design-tokens`): Flood palette, module fill/on/accent, Mona Sans, type scale, radii;
   old names kept as aliases; contrast tests for every drawn pair. Generated outputs for web, desktop,
   Flutter and Android.
2. **Brand** (`brand/build.mjs`): the Notch mark as SVG and every icon (web, PWA, extension, Windows, Android
   launcher, monochrome, status bar, splash), the OG card.
3. **Web system**: `globals.css` solid surfaces (glass utilities become solid cards), Mona Sans, Notch logo and
   loader, toasts, notification centre, command bar.
4. **Web shell**: sidebar (≥ 1024), rail (600–1024), bottom bar + contextual button + Spaces sheet (< 600).
5. **Web places**: a shared `Flood` component (top on phones, left panel on wide screens); Home, Today, Money,
   IPO first, then the rest.
6. **Android (Flutter)**: theme from tokens with Mona Sans; aurora, glass and orb replaced by solid surfaces;
   new bar, contextual button and Spaces sheet; flood headers per screen; widget.
7. **Extension and Windows app**: flood header in the popup; tray popover and app UI on the tokens.
8. After each step: build, typecheck, lint, tests; commit and push.
