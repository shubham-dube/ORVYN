# ADR-0025: Sharing card details by message or by a link the owner approves

- Status: Accepted (D-0034-1)
- Date: 2026-12-22
- Related: ADR-0004, ADR-0011, ADR-0022, spec 0034 §4

## Context

People hand card details to family or a colleague who pays for them: today by typing them into WhatsApp or sending a
photo. They want that from ORVYN, for one card or several at once, and also a short-lived link for someone without
ORVYN, which opens only with a password and only after the owner says yes on the phone. Card details live in the
zero-knowledge Vault; the server must still never be able to read them. Vault sharing (ADR-0022) needs the other person
to have a Vault, so it doesn't fit.

## Options

- Only a message: simple, but the details stay in the chat and its backups for good.
- A link that the server can open: easy approvals, but breaks the Vault's promise.
- **A message for people who want it, and an end-to-end encrypted link whose key is split between the link and the
  password, with the server holding back each piece until the owner approves it.**

## Decision

The third.

- **Message**: built on the device after unlocking. On Android it goes through the system share to WhatsApp with
  photos; on the web as text only. CVV and back photo off at first; the PIN is never offered.
- **Link**: a random link key in the URL fragment, a password through Argon2id, and each detail encrypted on its own
  with libsodium (XChaCha20-Poly1305) under a key from both. The server keeps ciphertext, times, a check value from
  key and password (5 tries) and the asks. It releases a piece only after the owner allows it, to one browser session,
  for minutes. Approval needs the fingerprint in the app, never a lock-screen action. Ending a link deletes its
  ciphertext.
- Tables `vault_links`, `vault_link_parts`, `vault_link_asks`, not synced. Logs carry ids and counts only.
- Test vectors shared between TS and Dart, as for the rest of the Vault.

## Consequences

- The approval step depends on the server keeping pieces back. If the server were taken over, an attacker who also had
  the link and the password could read them, which is the same trust as emergency access in ADR-0022.
- Anything shown can be copied. The screens say so, and the defaults keep CVV, back photo and PIN out.
- If the owner's phone is offline, the other person waits; the web can approve with a passkey.
- A message sent to WhatsApp is outside ORVYN's reach; the screen says so before sending.
