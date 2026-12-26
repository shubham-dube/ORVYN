# 0034 — Money v3: what's in hand, every day

Status: **Building** (steps 1–6 built; old tables dropped next release) · approved 2026-12-22 (D-0034-1 to 7) · changes [0006](../0006-everywhere/spec.md),
[0027](../0027-money-v2/spec.md) and the money part of 0031 · ADRs [0023](../../adr/0023-money-account-identity.md), [0025](../../adr/0025-sharing-card-details.md) and
[0024](../../adr/0024-reading-statements.md) (both proposed) · design system ADR-0020
Surfaces: web, Android, desktop (web shell). Design: the "ORVYN Money redesign" canvas (22 Dec 2026).
All names and amounts here are invented.

## Why

Money today is a list of payments. It can't answer the question asked every day: **"Where is my money, and how much is
really mine to use?"** Five causes, all found in the code:

| What the person sees                  | Cause                                                                                                                                                                         |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The same bank appears again and again | `_account()` in `apps/mobile/lib/money/capture.dart` and `account()` in `money/mail.service.ts` need the exact last 4 digits **and** the same kind, or they create an account |
| Balances can't be trusted             | The balance or free limit printed in bank SMS is ignored, so a balance is only an opening figure plus whatever was captured                                                   |
| Importing twice makes doubles         | `matchPayment` skips a row that already met that source, looks only 36 hours around, and treats two different references as two payments                                      |
| Two cards, one limit doesn't fit      | A card is an account with a number. There is no shared limit, due date or cost                                                                                                |
| Cash taken from a card is confusing   | The charge looks like spending, the arrival looks like income, and the cost is lost                                                                                           |

## 1. The one number

```
In hand       = My money + Stable debt − On cards
After what's coming = In hand + Expected
All debt cleared    = My money − On cards
```

- **My money**: every bank balance, cash, wallets, and money on the way.
- **On cards**: what I've used on every card, including cards I borrow. On a borrowed card only my part counts.
- **Stable debt**: debt I keep on the cards on purpose and roll from card to card. It isn't today's problem.
- When In hand is below zero the screen says **Short** and shows the loss.

Example: 90,400 + 2,20,000 − 2,96,900 = **13,500**.

The picture is two bars: what's on the cards, against stable debt plus my money. The part that sticks out is in hand.

**Why it changed**, for any two days, always adds up to the last rupee:

```
change in In hand = came in − spent − cost of debt − lent + change in stable debt ± not explained
```

Moves between my own accounts, card bills and cash from a card (apart from its cost) are zero here, because both sides
are mine. If someone pays back a part of the stable debt, my money goes up and that part goes down, so In hand is right
without a correction.

## 2. Where a payment belongs (ADR-0023)

**ORVYN never creates an account by itself.** Only a person does, from Add account, a statement or an answer.

An account has many **identities**: last digits (3 or 4), debit card digits, UPI ID, UPI app, sender, name on statements.
One bank has one name everywhere (`packages/money/src/institutions.ts`), shared by SMS, mail, statements and the phone.

For every sighting, the first rule that gives exactly one account wins:

1. A known identity of that bank. Digits match when one ends with the other (`417` and `4417`).
2. The bank has one account of the right type: use it and learn the digits. Shown once, with Undo.
3. The bank has several: ask **once**. The suggested answer is the one whose balance fell by that amount.
4. No bank in the message, but the digits are unique among mine: use that account.
5. Only a UPI app is named: the app is a way of paying, not an account. Wait 10 minutes for the bank's SMS, then use the
   account learned for that app, or ask.
6. Still nothing: save the payment as "Which account?", with the hint. It counts as spent. It touches no balance.

An answer is remembered and moves every older payment with the same hint. A debit card is an identity of its bank
account, never a card. "Card" in an SMS means a credit card only when the message says credit card or the digits are one.

**Joining what is already split.** "HDFC is here 4 times" shows which accounts look like one and why, how many payments
move, which were counted twice and the balance after. One tap joins, and it can be undone for 30 days.

## 3. Balances that prove themselves

A **balance point** is "this account held this much at this time", from an SMS, a mail, a statement or the person.

- Balance now = the newest point + payments after it. A card's usage = limit − free limit, by the same rule.
- Between two points, the payments should explain the difference. What they don't is **not explained**, on that day, with
  "Find it". ORVYN never invents a payment to make the sum work.
- Each balance says how it is known: "Bank SMS, 2:14 pm" or "You checked, 4 days ago". After 3 days without one, "check it".
- Order when two points disagree: statement, then person, then SMS, then mail; for the same source, the newer one.
- Only the figure leaves the phone, never the message (ADR-0012).

**Check balances** replaces the spreadsheet row. Every account and card is filled in; the person changes only what is
wrong, and sees In hand move while typing. Everything right: one tap.

## 4. Cards

- **Limit pool**: one limit shared by one or more cards of a bank. Free limit belongs to the pool, usage to each card. An
  SMS free limit updates the pool; usage that can't be placed on one card is kept on the pool until a statement says.
- **Card**: name, bank, last 4, network, colour, statement day, pay-by day, usual cash charge, yearly fee and its waiver,
  mine or borrowed (from whom).
- **Card dues, next 30 days**: billed amount, what's been paid, what's left. If money is short, ORVYN shows the cheapest
  way to cover it from the cards' free limits and usual charges. It only plans.
- A replaced card keeps its history: the new digits are a new identity of the same card.

**Secrets.** Full number, expiry, CVV, PIN and photos of both sides are all optional and live only in a Vault item of
type `card`. Money keeps its id and the last digits. Opening asks for the Vault password (or the phone's fingerprint),
closes after 30 seconds, blocks screenshots on Android, clears a copied number, and works for web, phone and Chrome
autofill. Photos are encrypted on the device before upload (ADR-0004, ADR-0011).

### Sharing card details (ADR-0025)

Share one card, or choose several (hold a card on the phone, click on the web) and share them together. The person
picks what goes: name, number, valid till, front photo; **CVV and back photo are off at first** and warn when turned on;
**the PIN is never shared**. Unlocking first is always needed (fingerprint, or the Vault password).

**1. WhatsApp message.** One message with the text and the chosen photos.

- Android: the system share with WhatsApp chosen (`ACTION_SEND_MULTIPLE`, text plus images through a `FileProvider`).
  Photos are decrypted into the app's cache only for this and deleted after 10 minutes. "Another app" and "Copy the
  text" (clipboard cleared after 60 seconds) sit next to it.
- Web: `wa.me/?text=` takes text only, so photos go by secure link instead; the screen says so.
- The screen says plainly that a message stays in the chat and its backups, and points to the secure link.

**2. Secure link.** For someone without ORVYN, for a short time, opened only with a password **and the owner's OK each
time**.

- Made on the owner's device. A random 32-byte link key lives only in the link's `#fragment`, which browsers never send
  to a server. The password (four words made for the person, or their own) goes through Argon2id. Every detail is
  encrypted on its own (XChaCha20-Poly1305) with a key from both, so the owner can allow one field of one card.
- The server stores only ciphertext, an end time (15 minutes, 1 hour or 1 day), the view length (2, 5 or 15 minutes)
  and a check value made from link key and password together. Without the fragment it can't test passwords offline.
- Opening: the page names the sender by first name ("Aarav shared card details with you"), says when the link ends and
  how many tries are left, and asks for the password; the server compares check values and allows 5 tries, then
  closes the link and tells the owner. After that the page shows card names and last digits only.
- Opening: the owner gets a quiet notice, "Rohan opened your link": the password was right, nothing shows yet.
- Asking: the other person taps "Ask to see" on one card, or "Ask for all". The owner's phones get a push that says who
  (the name the owner gave the link), how many cards, which fields by name only, the browser and a rough place from the
  internet address, and 2 minutes to answer. **Never a card's name or any detail**: a push shows on a lock screen and
  passes through the push service. **Allow never works from the lock screen**: Review opens the app and needs the
  fingerprint. Deny works from the notification. The owner can untick any
  card or field and choose how long it shows. Web can answer too, with a passkey or the Vault password.
- Showing: only the allowed pieces, only to that browser's session, only for the chosen minutes, then the page wipes
  them and the server refuses them. Asking again makes a new request.
- Ending: at its time, or "End now", the server deletes the ciphertext. Shared links shows each link and what happened;
  that record (no card data) is kept 90 days. Rough place and browser are dropped with it.
- Honest limits, said on screen: what was seen can be copied or photographed; screenshots can't be blocked in someone
  else's browser.

## 5. Cash from a card, and what it costs

One group with three sides: ₹30,000 on the card, ₹29,400 arriving in a bank, ₹600 cost.

- The charge is not spending. The arrival is not income. **Only the difference is a cost, on the day of the charge.**
- Until the bank's SMS arrives the ₹29,400 is **On the way** and counts as my money. Late after 3 days: it asks.
- ORVYN suggests the group when a card charge is followed within 5 days by a credit 0.5 to 5 % smaller, or comes from a
  payee used this way before. It never links without a yes, until the person says "always for this payee".
- Arrival in parts, a fee charged apart, a reversal and a cancelled swipe are all changes to the same group.

**Cost of debt** is kept apart from spending: cash charges, interest, late fees and GST. It is shown by month, as a rate a
year, and against one loan at a rate the person types.

A risk to know: card networks and banks may block a card or cut its limit for repeated card-to-cash payments, and some of
these payments break a card's terms. A cut in limit is seen in the next SMS and changes the plan at once.

## 6. Stable debt and expected money

- **Stable debt** is a list of named parts ("My own", "With Rohan"). Every change has a date, so past days stay true.
- **Expected** is a small list: what, how much, by when. It never counts in In hand. When a matching credit arrives, it asks.
- **Owe is not touched.** `money.iou` and the IPO link stay as they are. Later, Owe can feed both lists through one
  interface (`StandingLine { source, label, amountMinor, date }`).

## 7. Statements (ADR-0024)

Any file, any dates, as often as wanted. The same payment is never counted twice.

```
file → open → read rows → prove the sum → which account → match → suggest → person looks → bring in → undo
```

1. **Open.** PDF, XLSX or CSV, up to 15 MB, many at once. A locked PDF asks for its password and may keep it in the
   Vault. The very same file (sha-256) is recognised: "nothing new in it".
2. **Read.** A layout per bank, then a general table reader. If neither fits, the person points at the date, amount and
   description columns once, and that becomes a layout. A scanned picture is refused honestly in the first version.
3. **Prove.** Opening + rows = closing, and each running balance follows the last. If it fails, the broken line is shown
   and nothing is suggested as sure.
4. **Account.** From the number, bank and name in the header, through the rules of section 2.
5. **Match**, one to one, so two equal coffees stay two:

   | Result                     | When                                                                                       | What happens                         |
   | -------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------ |
   | Same                       | same row fingerprint, or same reference **of the same type** (UPI number, bank reference)  | joined, nothing to do                |
   | Likely the same            | same account, direction and amount; within 2 days (bank) or 4 days (card); the only choice | joined, listed, one tap apart        |
   | Not sure                   | several candidates, or one is a day further                                                | asked                                |
   | New                        | no candidate                                                                               | suggested below                      |
   | ORVYN has it, bank doesn't | a recorded payment inside the statement's dates that no row matches                        | asked: cash, wrong, or other account |

   Fingerprint: account, date, amount, direction and running balance. Cards have no running balance, so equal rows on one
   day are numbered: row 1 of 2, row 2 of 2. Overlapping statements therefore land on the same rows.

6. **Suggest**, with the reason in words: spending and its category, came in, my transfer, card bill, cash from card, cost
   of debt, ATM (moves to Cash), refund (lowers that category), lent or paid back, leave out.
7. **Look and bring in.** Grouped: Needs you, New spending, Money moved, Already here, Left out. Answers can apply to every
   payee like it. Unanswered rows come in marked "to check".
8. **Undo** takes back the whole import, including joins and learned digits, unless something later depends on it; that row
   is named.

A statement adds balance points, fills in the months covered on the account page, and corrects the past days it touches.

PDF is built first. Later: statements attached to connected mail are offered, not brought in alone.

## 8. Every day, kept

One snapshot a day, at 23:55 in the person's time zone, and whenever Check balances is saved. It holds each balance and
how it was known, each card, stable parts, expected, In hand, and the day's came in, spent, cost and not explained.

- Two versions: **as known that night** (never changes) and **corrected** (worked out again after an import or edit). History
  shows the corrected one and says "corrected on 3 Jan".
- No phone, no internet, no SMS: the day is still written, and balances say how old they are.
- History: the line of In hand over time, and any day opened to see where the money was and what changed.
- **Unusual** is by rules, each with its reason: not explained above ₹500; a payment three times the usual at that payee;
  the same amount at the same payee twice in 10 minutes; cost of debt up a quarter; stable debt growing without an edit.
- **My old spreadsheet** can be brought in once: columns are matched to accounts, cards and stable parts, with a preview.

## 9. Spending

Payments, categories, budgets, rules and splits stay. Small fixes:

- The phone's daily chart respects `counted`. Both apps use the same rule: `counted` and not a move, cash from card, card
  bill or cost of debt.
- A refund lowers its category in the month it arrives.
- What changed in how I spend: six months, in sentences with figures. Charges that come every month are only noted here.
- **What was it?** A payment out with no category (not a move, not left out, not a refund) is asked about on Spending,
  newest first: its likely categories are one tap each (how this shop was filed before, then what its name says, then
  the most used), "…" opens every category, "Later" hides it until next time, and "Always file X this way" files the
  same shop's earlier unfiled payments too. Filing saves on the device first, with Undo, then `POST /money/rules`
  tells the server so it learns the shop: twice the same answer, or "always", and the next one from that shop is filed
  without asking (the existing review rules). Nothing shows when every payment is filed; "All filed" then sits by the
  total. The web lists up to four new payments at once.
- **Type a payment** where you read them: on the phone a line above the dock on Spending, like Today's; on the web on
  top of the payments. "240 lunch at Swiggy yesterday" shows what was understood as chips while typing; a category is
  set only when the shop's past or the words point to one, otherwise it is asked about later.
- A category over its budget turns its bar amber, and one line under "Where it went" says by how much.

## 10. What is removed

**Repeating transactions and Bills, completely**: `BillsService`, `RecurringService`, their jobs, routes, contracts,
notification kinds, search words, Plans and Upcoming screens, home and brief lines, calendar items and "Add to Money as a
bill" from mail, on every app.

- Payments they created stay. `source = 'recurring'` stays readable for them.
- `money_recurring` and `money_bills` go into the person's export, get no more reads or writes, and are dropped one release
  later, when old apps no longer sync them.
- A card's pay-by date is a fact about the card, not a bill. Its reminder is one switch per card, **off until turned on**.

## 11. Data

Changes to existing tables: `money_accounts` + `institution`, `poolId`, `network`, `color`, `statementDay`, `dueDay`,
`holder`, `cashChargeBp`, `yearlyFeeMinor`, `vaultItemId`, `identities` (a list on the account: type, value, how it was learned; built in step 1), `archivedAt`. `money_transactions` + `nature`,
`groupId`, `accountHint`, `refType`, `postedOn`, `fingerprint`, `importId`, `needs`; `accountId` may be empty.

| New table              | Holds                                                                              | Synced to apps   |
| ---------------------- | ---------------------------------------------------------------------------------- | ---------------- |
| `money_limit_pools`    | institution, limit                                                                 | yes              |
| `money_balance_points` | account or pool, time, amount, source                                              | last 90 days     |
| `money_groups`         | type (transfer, cash from card, card bill, refund), state, expected arrival, cost  | yes              |
| `money_stable_parts`   | name, amount, from date (each change is a new row)                                 | yes              |
| `money_expected`       | name, amount, by when, the payment that settled it                                 | yes              |
| `money_days`           | date, as known, corrected, corrected at                                            | last 400 days    |
| `money_imports`        | file hash, account, dates, counts, state, undo until                               | yes, no contents |
| `money_import_rows`    | read row, match, suggestion, answer; removed 30 days after bringing in             | no, by request   |
| `vault_links`          | end time, view length, check value, tries, state. No names, no contents            | no               |
| `vault_link_parts`     | one encrypted detail each: card, field, ciphertext. Deleted when the link ends     | no               |
| `vault_link_asks`      | who asked what, when, browser, rough place, answer, shown until. 90 days           | no               |
| `money_joins`          | a join, and the rows as they were before it, for 30 days of undo (built in step 1) | no               |
| `money_layouts`        | the person's column choices for a bank                                             | no               |

Amounts are integer paise. Every table has `userId` and is checked by the ownership tests. `nature` takes over from
`counted` step by step: both are written for one release.

**Code**: all rules are pure functions in `packages/money`: `institutions`, `resolve`, `standing`, `anchors`, `match`,
`classify`, `statement/*`, `insight`. The phone has its Dart copy of `institutions`, `resolve`, `standing` and `anchors`, held
to the same shared JSON fixtures in tests, so the two can't drift.

**Instant**: In hand is worked out on the device from local data. Every tap shows at once and syncs after; a refusal rolls
back with a message. Targets: Money opens in 100 ms from local data, In hand follows typing in 16 ms, an 86-line PDF
reads in 3 s, a day opens in 100 ms.

## 12. Screens

Tabs: **Now · Spending · Accounts · Cards · History**. Two actions everywhere: Check balances and Import.

| Screen        | Answers                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Now           | What's in hand, where it is, what I owe, why it changed, what needs me                                                                 |
| Spending      | What I spent on, against budgets, and what changed                                                                                     |
| Accounts      | Each account: balance, how it's known, months covered, payments; joining doubles. On the phone the names ORVYN knows it by sit under ⋯ |
| Cards         | Each limit and its cards, dues, cost, details from the Vault; cash from card                                                           |
| History       | Any day: where everything was, and what moved                                                                                          |
| Sharing       | Choose cards and details, WhatsApp or secure link, approve each view, Shared links                                                     |
| Their page    | Public: password, ask, see only what was allowed, for minutes                                                                          |
| Check, Import | Sections 3 and 7                                                                                                                       |

On the phone Money is compact, like Today: the title (24) and the five tabs scroll away with the page, and a slim bar
of tabs stays on top once they are gone. Rows are 44 high with 32 tiles; totals are 32. Pages opened from Money (an
account, a card, a day, Check, Import, Sharing, Settings) fill the screen with a 52-high back header and no dock; the
bell and avatar are on Home only.

An account or card of a known bank shows that bank's own mark (on a white tile, and on the card face); any other
bank keeps its coloured letter. The marks ship with the apps and are never fetched, which would tell someone else
which banks a person uses.

Phone notifications ask at most one question each, answered from the notification: "Which account?", "Was this cash from
the card?". Offline works for everything except reading a statement.

## 13. Cases to test

- **SMS**: 3 digits, no digits, two banks with the same digits, bank renamed, message twice, late by a day, wrong clock,
  declined payment, OTP with an amount, collect request, a failed payment returned, foreign currency with its rupee amount.
- **Accounts**: joint account, closed account, overdraft (balance below zero), fixed deposit made and broken, joining a joined
  account, undo after new payments came in.
- **Cards**: replaced digits, limit raised or cut, paid more than due (usage below zero), add-on card, borrowed card returned,
  card on UPI (RuPay), EMI conversion (usage stays, the month's part is a move, its interest a cost), cashback, waived fee.
- **Statements**: overlap, a gap between two, two equal rows, newest first, split over pages, Dr/Cr in words, bracketed
  negatives, dates as day-month, two accounts in one PDF, wrong password, a file from another person.
- **Sharing**: link opened after it ended, wrong password 5 times, two browsers asking at once, owner's phone offline, owner allows half, link ended while showing, photo too large, WhatsApp not installed, a borrowed card.
- **Days**: travel across time zones, payment dated yesterday arriving today, import changing 60 past days.

## 14. Privacy and safety

- SMS text stays on the phone. Statement files are read in memory and dropped, unless the person keeps them (encrypted).
- Vault contents never reach the server in the clear, logs or AI. No AI reads money messages; on
  statements it only names shops the rules can't (spec 0037, ADR-0033).
- ORVYN records money. It never moves it. Every automatic join, link and learning can be undone.
- Logs carry counts and ids only: no payee, amount or digits.

## 15. Order of building

Each step ships by itself and leaves the app working.

1. **Stop the doubles**: institutions, identities, resolver, "Which account?", joining accounts.
2. **In hand**: balance points, limit pools and cards, stable debt, expected, Now, Check balances.
3. **Every day**: snapshots, History, old spreadsheet.
4. **Statements**: PDF, matching, review, undo. Then CSV through the same path, then Excel.
5. **Cash from card**, cost of debt, dues plan. Card details in the Vault, then sharing: WhatsApp first, the secure link after it.
6. **Spending** fixes and insight. Remove repeating and bills. Drop their tables one release later.

## 16. Done when

- [ ] A month of real use makes no account the person didn't make.
- [ ] The same statement brought in twice, or two that overlap, adds 0 payments the second time.
- [ ] For every day, the change in In hand equals its parts to the paisa (property test).
- [ ] In hand is the same on web and phone for every shared fixture.
- [ ] Cash from a card changes In hand by its cost only.
- [ ] A bank PDF goes from file to "brought in" in under a minute when nothing needs an answer.
- [ ] The spreadsheet isn't opened for a month.

## 17. Answered by the founder

- **"CC Pending (Ex)"** is debt that will come. It is not part of In hand and needs nothing now (D-0034-3).
- **Statements** are read on the server, in memory, as ADR-0024 says (D-0034-4).
- **Card pay-by reminders**: yes, one switch per card, off at first (D-0034-5).
