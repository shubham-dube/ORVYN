# ADR-0023: Money accounts are recognised, never created automatically

- Status: Accepted (D-0034-1)
- Date: 2026-12-22
- Related: ADR-0012, ADR-0021, spec 0034 §2

## Context

SMS and mail capture look for an account with the same last 4 digits and the same kind, and create one when there is
none. Banks print 3 or 4 digits, the debit card's digits, a UPI app or nothing, and the same bank is named differently by
SMS and mail. So one bank account becomes four, balances split, and payments are counted twice.

## Options

- Keep creating, and clean up with better matching afterwards (every miss still makes a wrong account).
- Ask for every payment that isn't an exact match (safe, but tiring).
- **Many identities per account, a fixed order of rules, and one question when the rules can't decide.**

## Decision

The third. Accounts are created only by a person. Each has identities (digits, debit card, UPI ID, app, sender, name). A
pure `resolve()` in `packages/money`, with a Dart copy held to the same fixtures, returns an account, a question with a
suggestion, or "unknown". An unknown payment is saved with its hint and no account. Answers teach an identity and apply to
older payments with that hint. Everything learned can be undone.

## Consequences

- `accountId` can be empty, and every screen and total must handle it. Such a payment is spent, but moves no balance.
- An app that hasn't updated can still send accounts it made. The server puts those through `resolve()` and doesn't keep
  automatic ones; the apps' minimum version is raised in the same release.
- Existing doubles are not joined silently. The person sees a preview and says yes.
- A wrong lesson spreads to many payments, so identities show where they came from and have Undo.
