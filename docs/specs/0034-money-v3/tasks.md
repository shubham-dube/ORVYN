# Tasks — 0034

Steps from spec §15. Each ships on its own.

- [x] **1. Stop the doubles** (§2, ADR-0023)
  - [x] One bank list for SMS, mail and account names (`institutionOf`); a debit card means the bank account
  - [x] `resolveAccount` in `packages/money` and its Dart copy, held to `fixtures/accounts.json`
  - [x] Phone capture, mail capture and statement bills never make an account; a payment they can't place keeps
        `accountHint`
  - [x] "Which account?" on web and phone: one answer moves every waiting payment and teaches the account
        (`POST /money/accounts/claim`)
  - [x] Joining accounts capture split: suggestion, preview, join, 30-day undo (`/money/accounts/join*`)
  - [x] Account forms: bank and last digits; the numbers ORVYN learned, each can be forgotten
  - [x] Migration 0038 (`identities`, `account_hint`, `money_joins`); tests for owner scope, join and undo
- [ ] 2. In hand: balance points, limit pools and cards, stable debt, expected, Now, Check balances
- [ ] 3. Every day: snapshots, History, the old spreadsheet
- [ ] 4. Statements: PDF, matching, review, undo; then CSV, then Excel
- [ ] 5. Cash from card, cost of debt, dues plan; card details in the Vault; sharing (ADR-0025); pay-by reminders
- [ ] 6. Spending fixes and insight; remove repeating transactions and bills; drop their tables a release later

## Choices made while building

- Identities live on the account as a list (`identities`), not in a table of their own: they always travel with the
  account, sync with it, and are never queried alone.
- "Not mine" for a waiting payment is left for later; the person can still delete or edit the payment.
- Older phone apps could still make accounts by themselves until they update. The release raises nothing on the server
  for that; the join suggestion puts any such double right.
- The phone's "Keep this one" in the join sheet is a long press on the account.
