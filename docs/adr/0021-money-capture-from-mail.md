# ADR-0021: Money capture from bank alert mails, parsed on the server

- Status: Accepted
- Date: 2026-12-18
- Related: ADR-0012 (capture on the phone), D18, D20, D-0013-1, D-0017-7, spec 0027

## Context

Banks send the same debit and credit alerts by mail as by SMS, and for some payments (card spends abroad, NEFT,
salary, refunds) the mail is the only alert. The person already connects Gmail (read-only) or an IMAP mailbox for
the smart inbox (spec 0017). ADR-0012 put all payment parsing on the phone so that raw messages never leave the
device; mail, however, already lives on a server (the mail provider's), ORVYN already reads it there, and web and
iPhone users have no SMS capture at all.

## Options

- Keep capture phone-only and let the Android listener read the Gmail app's notifications (only shows the first
  lines, misses read mail, Android only).
- Ask the person to forward alerts to an ORVYN address (extra setup, breaks when they change filters).
- **Read alert mails from the already connected mailboxes on the server, parse them with rules, store only the
  parsed payment.**

## Decision

The third option, opt-in per person (one switch, "Payments from mail"), under the `money` entitlement.

- Only mails from a fixed list of known bank and payment-app sender domains (`packages/money/src/mail-senders.ts`)
  are read in full. When the provider reports a failed DKIM/SPF check for the sender, the mail is ignored.
- Parsing is rules only (`parseMail` in `packages/money`), the same family as the SMS parser, with shared fake
  fixtures. **No AI reads these mails** and no body is stored or logged: the server keeps the parsed fields and a
  hash of the mailbox + message id so a mail is never read twice.
- The result is a normal transaction with `source: 'email'`, `reviewed: false` (D20), asked about like an SMS
  payment. Money in still waits for a yes (D-0014-3).
- One payment seen by SMS, an app notification and a mail is one transaction: the server matches every new
  sighting against the person's recent payments (spec 0027 §B) and merges instead of inserting.

ADR-0012 still governs SMS and notifications: those are parsed on the phone and their raw text never leaves it.

## Consequences

- `docs/architecture/security.md` names the second path.
- Turning the switch off stops reading at once; already captured payments stay (they are the person's records).
- A new bank needs a sender domain and fixtures, like a new SMS format.
