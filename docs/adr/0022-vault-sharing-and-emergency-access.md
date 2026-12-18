# ADR-0022: Vault sharing, emergency access and passkey unlock, still zero-knowledge

- Status: Accepted
- Date: 2026-12-18
- Related: ADR-0004 (zero-knowledge vault), D24 (crypto), spec 0032

## Context

People want to share a Wi-Fi password or a family login with someone they trust, to let a trusted person reach the
vault if something happens to them, and to unlock on the web with a passkey instead of typing the passphrase. The
server must still never be able to read vault contents or keys.

## Decision

All with libsodium (already in use, D24):

- **Identity keys:** each vault gets an X25519 key pair. The public key is stored on the server
  (`vault_identities`); the private key is encrypted with the vault key inside the person's own blob store.
- **Sharing an item:** the sender encrypts a copy of the item with a fresh item key, and seals that key to each
  recipient's public key (`crypto_box_seal`). The server stores the ciphertext and the sealed keys
  (`vault_shares`, `vault_share_keys`). The sender sees who has it and can revoke (deletes the share; the recipient's
  device drops its cached copy on next sync — a copy already seen cannot be unseen, and the UI says so). Edits by
  the owner re-encrypt the shared copy. Recipients see shared items read-only.
- **Emergency access:** the person names a trusted contact and a waiting period (1–30 days). Their device seals the
  **vault key** to the contact's public key once and uploads it (`vault_emergency`). The contact can request access;
  the server notifies the owner every day of the wait; the owner can deny at any time. Only after the wait with no
  denial does the server release the sealed key to the contact. The server never holds anything it can open.
- **Passkey unlock (web/Windows):** WebAuthn PRF output (per credential, salt fixed per vault) derives a key that
  wraps the vault key; the wrap is stored as an extra entry in `vault_keys.wraps`. Browsers without PRF keep the
  passphrase. Android fingerprint unlock moves to a Keystore key that requires user authentication (the stored vault
  key is encrypted with it), replacing the app-level gate.
- **Breach check:** the client hashes a password with SHA-1 and sends only the first 5 hex characters to the Have I
  Been Pwned range API directly (k-anonymity); the server is not involved.

## Consequences

- A compromised recipient device can keep what it has already seen; revoke stops future access only.
- Emergency access trusts the server to honour the waiting period (it cannot read the key itself). This is stated in
  the setup screen.
- New audited code paths get test vectors shared between TS and Dart like the existing ones.
