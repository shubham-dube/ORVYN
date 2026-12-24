# Apply: the proof (spec 0036, step 0)

Thrown away once step 2 is built. It takes job links to the last page, in a background tab of my own Chrome, and stops at
Submit. No AI, no Vault, no server: rules, my details and my answers, all kept in this Chrome.

## Try it

1. `chrome://extensions` → Developer mode → **Load unpacked** → `proofs/apply/ext`.
2. Click its icon. Choose the details file (`.private/apply-details.json`, git-ignored) and a resume PDF.
3. Paste one Greenhouse and one Workday link → **Start**. Leave the page open to watch.
4. At Workday's wall, create the account or sign in, in the tab. It goes on by itself.

## Tests

Made-up person, nothing is ever sent. Each file starts its own Chromium, so run up to three side by side:

`node --test test/simple.test.mjs` · `frames` · `workday` · `workday-end`

`node test/live.mjs <name> <url>` runs against a real posting; `node test/peek.mjs <url>` shows what the hand sees.
