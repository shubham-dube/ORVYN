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
- [x] **3. Every day** (§8)
  - [x] `dayFigures`, `whyChanged` and `unusual` in `packages/money` and their Dart copy, held to
        `fixtures/days.json`; the sum is always exact (the rest is "not explained")
  - [x] Migration 0040: `money_days` (as known, corrected, corrected at, via); synced, written by the server only
  - [x] `DaysService`: at 23:55 the person's time (a 5-minute job), a few seconds after figures are told (Check
        balances), and a missed night written from what is known; the night corrects the last 35 days
  - [x] The old spreadsheet (`readCsv`, `readSheet`, `planSheet`; `POST /money/sheet`): columns matched to accounts,
        cards and stable parts, a preview, figures kept as points told by the sheet, every day from its first row
  - [x] Web History (the In hand line, the days, a day's where-it-was, why it changed, unusual, both versions) and the
        spreadsheet sheet; phone History from Where it is; owner-scope tests
- [x] **4. Statements** (§7)
  - [x] `packages/money` statement rules: lines and columns from a PDF's text, the header, Dr/Cr and bracket amounts,
        opening and closing rows, the proof (running balance, opening + rows = closing), fingerprints, matching
        (same, likely, unsure, missing) and suggestions (card bill, ATM, charges, own transfer, refund, came in)
  - [x] Migration 0041: `money_imports`, `money_import_rows`; payments get `fingerprint` and `import_id`
  - [x] `StatementsService`: PDF (pdfjs, with the file's password), CSV and Excel (.xlsx) read on the server; the
        same file twice changes nothing; bring in joins, adds, moves and leaves out as answered, learns the last digits,
        keeps one balance point a day and corrects the days; undo for 30 days unless a brought-in payment was changed
  - [x] Web: the review sheet (proof, account, Needs you, New spending, Money moved, Already here, Left out, missing
        payments) and Undo on the toast; owner-scope tests
- [x] 5. Cash from card, cost of debt, dues plan; card details in the Vault; sharing (ADR-0025); pay-by reminders
  - [x] `packages/money` `cards.ts` (cash suggestions, arrival, late cash, cost of debt, dues plan) and
        `card-share.ts`; On the way in `standing`; group cost on its day in `days`; Dart copies held to the fixtures
  - [x] Migration 0042: card costs, `remind_due`, `cash_payees`, `group_id`, `money_groups` (server-only)
  - [x] `CardsService`: GET /money/cards, cash yes / always / no, arrived, undo; pay-by reminders (hourly, from 9 am)
  - [x] `packages/vault-crypto` `link.ts` and its Dart copy, held to `fixtures/link-vectors.json`
  - [x] Migration 0043: `vault_links`, `vault_link_parts`, `vault_link_sessions`, `vault_link_asks`;
        `VaultLinksService` and the public /l/:id routes
  - [x] Web: Cards view (cash, dues, cost of debt, your cards, details, share, shared links, review) and /l/[id]
  - [x] Phone: Cards sheet with the same, no screenshots while details show, WhatsApp with photos (CardShare.kt),
        the review opened from its push; card form gets cash charge, yearly fee and the reminder switch
- [x] 6. Spending fixes and insight; remove repeating transactions and bills; drop their tables a release later
  - [x] `packages/money`: `isSpending` (one rule for every sum), refunds in `summarise`, `spendChange` (six months);
        the Dart copies in `money.dart`
  - [x] API: bills and repeating services, their jobs and the from-inbox route removed; old job schedulers cleared at
        start; Home dues are money owed only; GET /money/insights carries `change`
  - [x] Web: tabs Now, Spending, Accounts, Cards, History; Spending has budgets and how spending changed beside (or
        under) the list; repeating, bills and "Track it" removed
  - [x] Phone: Now, Spending, Accounts; Repeats, bills, Upcoming and "Track it" removed
  - [ ] Next release: drop `money_recurring` and `money_bills` and their sync entities

- [x] 7. Every screen to the Money redesign boards, web and phone
  - [x] Phone: the five tabs and their pages (Now, Spending, Accounts, Cards, History), an account, a card, cash from a
        card, choose cards, a day, Import and its review, Which account, Check balances, and sharing (unlock, add a
        card, share, WhatsApp message, secure link, shared links, allow)
  - [x] Web: their page `/l/[id]` (password, ask, shown); Now when short
  - [x] Now when short, both apps: "Crossed zero on …", How it happened since then, and Back above zero
  - [x] API: `GET /l/:id` gives the sender's first name and the tries left; the ask push names who, how many cards and
        which fields, with Review and Deny; a quiet notice when a link is opened (`vault.opened`)

- [x] 8. Web: opens at once, and the screens after using them
  - [x] The app opens on this device's own copy at once: who was signed in last is kept in the browser (no token), the
        session is renewed in the background, and requests wait for it rather than fail and retry. Cards' server
        figures are kept from last time and refreshed quietly. Both are forgotten on sign-out.
  - [x] Loading shows the shape of the view that is coming, with a soft shimmer, instead of grey blocks
  - [x] Money opens on Spending when no view was chosen before
  - [x] Cards: one compact strip, figures on the left and Share, Add card and Cash from card on the right
  - [x] Accounts: "Open first" marks the account Accounts opens on, in this browser
  - [x] Spending: Day by day (a bar a day, the average dashed) and Paid from (the month by account, each opening it)
        under Where it went
  - [x] History: the day's accounts in My money and On cards, each with its mark and opening its page
  - [x] Each view's panels rise in one after another when it opens

## Choices made while building

Step 7:

- The phone has the five tabs now, as the boards draw them. Money settings (capture, rules, categories, people) is a
  link at the foot of Accounts on the phone, and `/money/settings` on the web.
- Spending's Payments panel has a + to add a payment: the boards draw no Add on the phone, and typing one in is the
  fastest way in.
- The review stack and the month's insight cards are gone, as on the boards and the web. A payment to check says so on
  its row; "N to check" filters them, and opening one and saving files it.
- Which account has no "Someone else's" answer yet: nothing can hold a payment for someone else's account.
- Card details open in a sheet over the card (board PUnlock), with the countdown, rather than inside the card page.
- Check balances asks what is used on a shared limit, as the bank app shows it, not what is free. On the way is shown
  there, not typed: it comes from the payments.
- Shared links offer "An hour longer" where the board drew "Copy link": the link's key is never kept anywhere, so a
  link can't be copied again after it is made.
- The ask push never names a card (see §4); the board's "HDFC Regalia:" is left out on purpose.
- A statement row with two equal payments that day takes the one whose name matches the row ("SWIGGY" and a typed
  Swiggy), and only asks when no name or more than one fits.
- Their page shows the full number on the card's face once allowed, and the clipboard is cleared after a minute where
  the browser lets a page do it.
- Web e2e specs outside Money still fail on older changes (the command bar's label, Home, the brief, the assistant,
  chat); they are not part of this step.

Step 6:

- The sync entities for repeating entries and bills stay registered for one release, so an older app syncing them gets
  no error. Nothing makes, shows or acts on them. Their tables go next release.
- There is no full Money export to point to, so the tables just stay in the database until then.
- The old hourly jobs (`money-recurring`, `money-bills-tick`) are cleared from the queue when the server starts.
- Home's money dues now come only from money owed (IOUs): Remind tomorrow and Open. Mark paid went with bills.
- A credit filed under Refunds that isn't linked to a payment lowers that month's spending (never below zero), and is
  never income. A linked refund comes off its payment's category, as before.
- Spending leaves out cash from a card and a card's costs of debt (interest, fees, GST) everywhere, on both apps.
- How spending changed is worked out over the six months up to the last full one. The web works it out itself; the
  phone reads it from GET /money/insights.
- The phone had three tabs (Now, Spending, Accounts) here; step 7 brought it to the boards' five, the pills scrolling
  sideways.
- On the web the Spending panel sits beside the list only on very wide screens; otherwise it goes under the list,
  where the table keeps its columns.

Step 5:

- "Not cash" is kept as a cancelled group, so the same charge isn't suggested again; a cancelled group changes no day.
- A card's charge from an "always" payee is grouped by the server as it arrives, and its arrival is linked when it
  comes; the person can still undo either.
- A link keeps a fourth table, `vault_link_sessions`: one per browser that typed the right password, so an OK goes to
  that browser only. Text details go with the link; each photo goes in a request of its own (the 2 MB body limit).
- Who asked shows the browser and, when the host gives it, the place, both from request headers only: no lookup
  service sees the address.
- ADR-0025 says the web approves with a passkey; it approves with the Vault password for now (passkeys aren't built).
  On the phone the fingerprint approves; with no fingerprint on the phone, the Vault password does.
- Card details open with the Vault password (web) or the Vault's fingerprint or password (phone) every time, even with
  the Vault already open, and close after 30 seconds.
- WhatsApp from the web is text only (wa.me can't carry photos); the phone hands photos over through a FileProvider
  and deletes them after 10 minutes.
- Pay-by reminders: 3 days before and on the day, only for cards the person turned it on for, and only when some is
  left; "about" when the bill is guessed (no statement day).
- "Cost of debt up a quarter" as an unusual-day rule still waits: cost of debt is by month, not by day.

Step 4:

- Statements are read on the server (D-0034-2 left it open): one reader for web and phone, PDF passwords never kept,
  files never kept (only the rows, with long account numbers cut to the last four).
- A payment with no account yet is matched against any statement, so something typed by hand is found before an
  account is picked.
- Old Excel (.xls) and scanned PDFs are refused with a plain reason; there is no OCR. No test uses an encrypted PDF:
  the password is passed to pdfjs as is, and its two errors are mapped.
- Statements are brought in on the web only for now (a file and a wide review); the phone shows what came in. The old
  spreadsheet (step 3) still reads CSV only.
- ORVYN's own CSV export is still brought back by the old path on the web, so a backup restores exactly.
- Cost of debt from a statement's charges waits for step 5; charges are kept with the Fees category now.

Step 3:

- Days are written by the server only (devices are refused), so a day is kept with no phone, no internet and no SMS.
- Until a day is over both versions are rewritten; after it, "as known" never changes and "corrected" follows edits.
  Corrections run each night over the last 35 days, and over every day an import touches.
- Payments that only move money (`counted: false`) still left In hand: a day counts them as spent, so the sum stays
  exact.
- Two rows of the spreadsheet are never compared for "not explained": the payments between them were never captured.
  A sheet figure ranks with the person's own.
- The spreadsheet is brought in on the web only (a file and a wide table); the phone shows what it filled in. It reads
  CSV; Excel comes with step 4's Excel statements. The same sheet brought in twice changes nothing.
- Unusual rules built now: not explained above ₹500, three times the usual at a payee, the same amount twice in 10
  minutes. "Cost of debt up a quarter" comes with cost of debt (step 5). "Stable debt growing without an edit" can't
  happen: every change to stable debt is an edit, kept by day.
- Days and balance points sync in full: a year of days is a few hundred small rows. A window waits until it matters.

Step 2:

- Loans are shown but are not part of In hand: the formula in §1 has no loans, and a loan, like stable debt, isn't
  today's problem.
- Owe (`money.iou`) no longer moves In hand, as §1 and §6 say; it stays on its own card until it feeds In hand later.
- The old single balance on an account still counts, as a point the person gave, until a newer figure arrives.
- Balance points sync in full for now (see step 3).
- Left for later steps: asking when a matching credit arrives for expected money (step 5, with groups); the new tab
  row Now, Spending, Accounts, Cards, History (step 6, done).

Step 1:

- Identities live on the account as a list (`identities`), not in a table of their own: they always travel with the
  account, sync with it, and are never queried alone.
- "Not mine" for a waiting payment is left for later; the person can still delete or edit the payment.
- Older phone apps could still make accounts by themselves until they update. The release raises nothing on the server
  for that; the join suggestion puts any such double right.
- The phone's "Keep this one" in the join sheet is a long press on the account.
