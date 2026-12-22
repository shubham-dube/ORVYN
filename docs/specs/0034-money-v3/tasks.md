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
- [x] **2. In hand** (§1, §3, §4, §6)
  - [x] `standing` in `packages/money` and its Dart copy, held to `fixtures/standing.json`: balance points (newest wins;
        about the same time: statement, person, SMS, mail), shared limits, borrowed cards (only my part), not explained,
        stable debt by day, expected; In hand = My money + Stable debt − On cards
  - [x] The balance or free limit a bank SMS or mail prints is kept as a point (only the figure); balance-only SMS too
  - [x] Migration 0039: `money_limit_pools`, `money_balance_points`, `money_stable_parts`, `money_expected`; cards get
        `poolId`, `holder`, `network`, `statementDay`, `dueDay`; owner-scope tests
  - [x] Home and the brief use the same sum on the server (`StandingService`)
  - [x] Web and phone: the In hand card (two bars, Short), Where it is, Check balances with In hand moving while typing,
        stable debt and expected editors, card fields (shared limit, borrowed from, statement and pay-by days)
- [ ] 3. Every day: snapshots, History, the old spreadsheet
- [ ] 4. Statements: PDF, matching, review, undo; then CSV, then Excel
- [ ] 5. Cash from card, cost of debt, dues plan; card details in the Vault; sharing (ADR-0025); pay-by reminders
- [ ] 6. Spending fixes and insight; remove repeating transactions and bills; drop their tables a release later

## Choices made while building

Step 2:

- Loans are shown but are not part of In hand: the formula in §1 has no loans, and a loan, like stable debt, isn't
  today's problem.
- Owe (`money.iou`) no longer moves In hand, as §1 and §6 say; it stays on its own card until it feeds In hand later.
- The old single balance on an account still counts, as a point the person gave, until a newer figure arrives.
- Balance points sync in full for now; the 90-day window comes with step 3's day snapshots.
- Left for later steps: asking when a matching credit arrives for expected money (step 5, with groups); "why it
  changed" (step 3, needs days); the new tab row Now, Spending, Accounts, Cards, History (step 6).

Step 1:

- Identities live on the account as a list (`identities`), not in a table of their own: they always travel with the
  account, sync with it, and are never queried alone.
- "Not mine" for a waiting payment is left for later; the person can still delete or edit the payment.
- Older phone apps could still make accounts by themselves until they update. The release raises nothing on the server
  for that; the join suggestion puts any such double right.
- The phone's "Keep this one" in the join sheet is a long press on the account.
