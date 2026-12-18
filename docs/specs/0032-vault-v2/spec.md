# 0032 — Vault v2: safer, everywhere you sign in, shareable

Status: **Building** · 2026-12-18 · builds on 0004, 0015 · ADR-0004, ADR-0017, ADR-0022 · design ADR-0020
Surfaces: web, Android (app + Autofill service), Chrome extension, API (blobs, shares, emergency).
Tasks: [tasks.md](tasks.md)

## Why

The vault is zero-knowledge, quick to search and copy, with TOTP, smart paste, fingerprint on the phone and
sign-in capture in Chrome. Missing: any view of password health (weak, reused, breached); kinds people need (Wi-Fi,
address, bank account, SSH key, licence) and custom fields; favourites and tags; password history; sharing; emergency
access; passkey unlock on the web; filling outside Chrome (Android apps) and filling cards/addresses. And there are
bugs: editing an item on the phone deletes attachments added on the web; web attachments above ~125 KB fail to
encode; CSV import doubles items on a second run; the phone has no `FLAG_SECURE`; the clipboard clear wipes whatever
the person copied since; "Never" auto-lock means never on the web but one hour on the phone; the extension
re-downloads every blob each minute.

## A. One item format (fixes)

- `packages/vault-items`: the item payload schema with a `v` version, kinds and field definitions, shared by web and
  extension (TS) with a Dart mirror tested on the same fixtures. **Unknown fields and attachments are always
  preserved** on save. Attachments encode in chunks (no argument spreading).
- Import (CSV from Chrome/Edge/Bitwarden/1Password/LastPass) de-duplicates by url + username (+ title) and shows
  `12 new · 3 updated · 40 unchanged` before saving. **Export:** encrypted JSON (with the passphrase) and CSV (with a
  warning).
- Clipboard: clear after 30 s only if the clipboard still holds the copied secret; Android marks clips sensitive.
- `FLAG_SECURE` on the phone's vault screens.
- Auto-lock: the same choices on all devices (`1/5/15/30 min · When I close it · Never`).
- Extension: incremental sync of blobs by cursor; attachments fetched only when opened.

## B. More kinds, better organising

- New kinds: `wifi` (name, password, security; **QR to join**), `address` (for forms), `bank` (account, IFSC, branch),
  `ssh` (private/public key, passphrase), `licence` (product, key, seats). Every item: **custom fields** (text,
  hidden, url, date), **tags**, **favourite**.
- Search covers every non-hidden field, notes and tags.
- **Password history** per item (last 10, inside the encrypted item).
- **Generator** the same everywhere: length, symbols, numbers, or a word passphrase (`river-candle-42-mosaic`).

## C. Health (new)

A **Health** view: score, then lists **Breached** (HIBP k-anonymity, from the device — ADR-0022), **Reused**, **Weak**,
**Old** (> 1 year), **Missing 2FA** (sites known to support TOTP without one saved), each row with **Change** (open
the site's password page if known, generate, save history). Runs on the device after unlock; never sends anything
but hash prefixes.

## D. Unlock

- **Passkey unlock** on web and Windows (WebAuthn PRF, ADR-0022), offered after a passphrase unlock.
- Android fingerprint becomes a Keystore key requiring user authentication (ADR-0022).
- **Recovery key check:** yearly prompt `Do you still have your recovery key?` with `Make a new one` (rewraps).
- **Unlocks list:** each device records unlocks (time, device, method) — shown in Vault settings.

## E. Sharing and emergency access (ADR-0022)

- **Share** an item with another ORVYN person (by name from people you share Split/Chat with, or email): read-only
  copy, revoke any time, `Shared with Riya` on the item. Shared-with-me items appear in a `Shared with me` view.
- **Emergency access:** pick a trusted person and a wait (default 7 days). They can request; you get a notification
  every day of the wait with **Deny**; after the wait they can open your vault read-only.

## F. Filling everywhere

- **Android Autofill service** (`AutofillService`): offers matching logins (by package name or web domain) in apps
  and browsers; unlock with fingerprint inside the fill flow; save new sign-ins it sees. Inline suggestions on
  keyboards that support them.
- **Extension:** fill cards and addresses on forms (click, never automatic — ADR-0017), TOTP fill.

## G. The screen

- **Web:** left column (220 px): `All · Favourites · Logins · Cards · IDs · Wi-Fi · Notes · … · Shared with me ·
  Health · Trash?` (no trash — deletion confirms and offers Undo for 10 s); main: list rows (icon/monogram, title,
  username, TOTP chip, copy buttons); detail on the right panel. Search on top (Enter copies the first match's
  password, as now). Keyboard: `/`, `n`, `c` copy password, `u` copy username, `t` copy code, `e` edit.
- **Phone:** search on top, kind chips, favourites first; item screen with copy rows, TOTP ring, share; Health as
  a card at the top when there is anything to fix (`3 breached · 5 reused`).

## Data changes

`vault_keys.wraps jsonb` (passkey wraps); new `vault_identities`, `vault_shares`, `vault_share_keys`,
`vault_emergency`, `vault_unlocks` (no secrets).

## Acceptance

- [ ] AC1 An item with attachments edited on the phone keeps them; a 1 MB attachment saves on the web.
- [ ] AC2 Importing the same CSV twice adds nothing the second time.
- [ ] AC3 Health finds a breached (HIBP fake), reused and weak password in fake data.
- [ ] AC4 Share → recipient sees it → revoke → gone after sync; the server stores only ciphertext and sealed keys
      (test asserts).
- [ ] AC5 Emergency access: request, owner deny stops it; no deny → released after the wait (fake clock).
- [ ] AC6 Passkey unlock with a fake PRF authenticator in tests; Android Autofill fills a fake login in an
      instrumented test or a documented manual check.
- [ ] AC7 Light and dark screenshots of web and phone Vault, item, Health.
