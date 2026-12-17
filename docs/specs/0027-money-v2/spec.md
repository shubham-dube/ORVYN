# 0027 — Money v2: every payment once, nothing to chase

Status: **Building** · 2026-12-18 · builds on 0003, 0007 C1, 0013, 0014, 0017 · ADR-0012, ADR-0021 · design ADR-0020
Surfaces: API, web, Android, Chrome extension (glance).
Tasks: [tasks.md](tasks.md)

## Why

Money already captures bank SMS and UPI notifications on Android, asks about new payments with one-tap answers,
learns merchants, tracks what is in hand, IOUs, budgets, repeating payments and insights. What is missing:

- **Mail alerts are ignored.** Card spends, NEFT/IMPS, salary and refunds often arrive only by mail, and web and
  iPhone have no capture at all. The inbox even tags these mails "money" and then does nothing with them.
- **The same payment can be counted twice.** The server only knows the UPI/RRN key; matching by amount and time
  happens only on the phone, a recurring "add" and the bank SMS for the same rent never meet, and when the server
  rejects a phone's copy as a duplicate the phone keeps it.
- **Bills are invisible until paid.** Card statements and utility bills arrive by mail with an amount and a due
  date; Money shows nothing until the payment happens.
- **The screen is a long list of cards.** Review, summary, insights, hand, people, budgets and transactions all
  compete on one scroll; reviewing ten payments is ten sheets.

## The name

Still **Money**.

## A. Payments from mail (ADR-0021)

- **Switch:** "Payments from mail" in Money's capture card (web and Android) and in Settings → Money. Off until the
  person turns it on (one tap); it then covers every connected mailbox (Gmail with read access, IMAP), with a
  per-mailbox exclude list. Needs the `money` entitlement; does not need `today`.
- **Reading:** a `money-mail` job every 10 min per person with the switch on (and right after it is turned on,
  looking back 3 days). Gmail: one query over all tabs, read or unread,
  `newer_than:3d from:(<sender domains>)`, then `format=full` for each new id. IMAP: `SINCE` 3 days, `FROM` each
  domain, read or unread, decoded text part (HTML reduced to text), capped at 16 KB. Message ids already seen are
  skipped (a `money_mail_seen` row: owner, hash(mailbox id + message id), seen_at; kept 30 days).
- **Senders:** `packages/money/src/mail-senders.ts`: domain → institution (HDFC, ICICI, SBI, SBI Card, Axis, Kotak,
  IDFC First, Yes, IndusInd, AU, Federal, HSBC, Standard Chartered, Citi, Amex, OneCard, Paytm, PhonePe, Google Pay,
  Amazon Pay). Mails whose `Authentication-Results` say `dkim=fail` or `spf=fail` are ignored.
- **Parsing:** `parseMail({ from, subject, text, at })` → `ParsedMessage | { kind: 'bill', … } | null`. It strips
  quoted text, footers and disclaimers, finds the alert sentence and reuses `parseMessage`, plus mail formats (card
  "Rs X spent on your credit card ending 1234 at M on DATE", "debited from account **1234", NEFT/IMPS/salary
  credits, refunds/reversals). The time in the text wins over the mail's date. Ignored like SMS: OTPs,
  failed/declined, offers, KYC, e-statements without an amount due.
- **Bills:** "statement / bill generated … total due ₹X … due by DATE" becomes a **bill** (§C), not a payment.
- **Writing:** a new payment goes through `matchPayment` (§B), then `pushAsServer` with `source: 'email'`,
  `reviewed: false`, `counted` = debit; then `ReviewService.consider()` is called directly so it is asked about
  (or filed by a rule) exactly like an SMS payment.
- **Privacy:** no AI, no body stored, no body in logs or errors (log the sender domain and parse result only).
  Turning the switch off stops the job and deletes the seen-rows.

## B. One payment, many sightings

`matchPayment(candidate, recent)` in `packages/money` (TS, with a Dart port on the phone) decides whether a new
sighting is a payment already recorded. Same owner, same direction, then:

1. Both have a reference (UPI/RRN/UTR): same → **same**; different → **different** (never merged).
2. Amount equal (or, against a recurring "add", within 2 %), and, when both know the account's last 4, the same
   last 4, and the time gap within the window for the pair:
   - sms ↔ notification: 10 min · anything ↔ email: 6 h · anything ↔ statement: 36 h ·
     anything ↔ recurring add: ± 3 days (and the merchant/title matches loosely) · manual/drop/receipt/voice ↔
     captured: 2 h.
3. The closest in time wins; a row that already absorbed a sighting of the same source is skipped.

On a match nothing is inserted. The existing row gains the source in `seenIn` and fills what it lacked (ref and
`dedupeKey`, raw merchant, account). A row the person already reviewed keeps its category and note.

- **Server:** every transaction coming through sync from a client runs the same match; a match merges into the
  server's row and the client's write is rejected as `duplicate` with `existingId`. Capture on the server (mail,
  recurring) runs it before inserting.
- **Phone and web:** on a `duplicate` rejection the client deletes its local copy and pulls; the server row arrives
  with the merged `seenIn`.
- **UI:** a row shows small source marks (`SMS · Mail`); the detail says "Seen in SMS and mail, counted once".
- **Recurring:** a captured payment that matches a recurring row merges into it (the row keeps its schedule link).

## C. Bills

A new synced entity `money.bill`: `title`, `amountMinor` (total due), `minDueMinor?`, `dueDate`, `accountId?`
(the card), `source` (`email` | `manual` | `inbox`), `ref?` (message hash), `status` (`due` | `paid` |
`dismissed`), `paidTxId?`.

- From mail: card statements and utility bills (§A). From the inbox: an existing `bill`-category inbox item with
  amount and due date gets **Add to Money** (spec 0017 B4, finally built).
- **Paid:** when a debit to that card/biller arrives (card bill: a credit on the card account or a debit naming
  the card; amount ≥ min due) within the due window, the bill is marked paid and linked (shown, undoable).
- **Reminders:** 3 days and 1 day before the due date unless paid (`money.bill` notification type, with Mark paid
  and Remind tomorrow).
- Bills feed **Upcoming** together with repeating payments and steady charges (subscriptions) from the brain.

## D. Refunds and search

- **Refunds:** a credit that reads as a refund/reversal, or from a merchant with a debit of at least that amount in
  the last 60 days, is proposed as "Refund from Amazon for ₹499 (12 Dec)?". Yes links it (`refundOf`), counts it
  and takes it off the original's category total.
- **Search** across all payments with plain words: merchant/notes text, `>500`, `<2k`, `₹1,240`, a category name,
  an account ("hdfc card", "··5678"), a month ("dec", "last month"), `in`/`out`, `to check`, `from mail`.
  `parseMoneyQuery` in `packages/money` (TS + Dart port), tested with shared fixtures.
- **No-spend days:** the brain's declared `streak` insight is produced (3+ days in a row without a counted
  debit except bills/rent).

## E. The screen (Ink & Paper)

Views, a segmented control under the header: **Overview · Activity · Plans**. The choice is remembered
(`orvyn.money.view`).

### Header (all views)

Overline: the month with a switcher (`December 2026 ▾`, arrows on web). Title `Money`. Actions: search (opens
Activity with focus), Add, and on web Import / Export / Manage in an overflow.

### Overview

1. **Month summary** (one card): `Spent` in `display` with tabular figures; a pill with the change against last
   month by the same day (`↓ 12 % vs Nov`); a pace bar (spent of budget, with a tick where today's pace would be;
   without a budget, of last month); one line `₹1,420 a day is safe · 13 days left` (or `On pace for ₹48,200`).
   Below, two small figures: `Came in` and `In hand` (tap → hand sheet).
2. **To check · N** (when any): a review stack. The top payment is a full card: merchant (raw text under it when it
   differs), amount, account, time, source marks; up to three suggested category chips + **Other**; quiet actions
   **Not mine · My transfer · Split**; credits get **Counts as income · Repaid by <person> · Don't count**. One tap
   files it and the next slides up; **All fine** files the rest with their first suggestion. Behind the card, the
   edges of the next two. `n more` opens Activity filtered to "to check".
3. **Upcoming · next 14 days**: a horizontal row of bill chips (date, title, amount; overdue in warning), from
   bills, repeating payments and subscriptions. Tap → bill sheet (Mark paid, Remind, Edit, Dismiss).
4. **Insights**: one-line cards in a row (existing brain + refund + streak), each with its action.
5. **Where it went**: one stacked bar of the month's categories, then the top five as rows (category mark, name,
   amount, % of spent, budget ring when one is set), `All categories`.
6. **Recent**: the last five payments as activity rows, `See all`.
7. **People**: the existing hand/IOU summary as one row card (`Riya owes you ₹1,200 · you owe Kabir ₹300`).

### Activity

Search field, filter chips (`All · Out · In · To check · From mail · <accounts>`), then payments grouped by day
with a day header (`Today · ₹1,240 out`). Row: category icon tile, merchant (one line), meta
(`Food · HDFC ··5678 · 1:40 pm`), source marks, amount right (tabular; money in `+₹` in success; not counted in
`text3` with a struck figure). Tap → the existing payment sheet; swipe/hover → category, not mine.

### Plans

Budgets (overall + per category, rings), Bills and repeating payments (one list sorted by next date; add bill,
add repeating), Subscriptions found (track / ignore), Accounts and balances (the hand sheet inline), People (IOUs
and Split groups' net), Learned rules.

### Web layout

Same three views. Overview at ≥1024 px: a two-column page. Left: month summary (wide, with Came in / In hand /
Safe a day as four tiles in one row), To check as a table-like list with inline chips (all rows visible, `j/k`
to move, `1–3` pick a suggestion, `x` not mine, `t` transfer), Recent. Right panel (360 px): Upcoming, Where it
went, Budgets, People. Activity: a full-width table (Date · Merchant · Category · Account · Source · Amount) with
the search and chips above. Keyboard: `/` search, `n` add, `g a` Activity, `g o` Overview.

### Phone

Overview scrolls under a sticky header; the review stack is swipeable (right = first suggestion, left = not mine)
with the same buttons for accessibility. Add stays the dock's +. The capture card ("Read payments from SMS" and
"Payments from mail" switches with their status, last captured time) moves to Plans → Capture, and shows once on
Overview until both are decided.

### Extension

The popup's money glance shows the To check count, Spent this month and the last 3 payments with source marks.

## Data changes

- `money_transactions`: `seen_in text[]` (default `{}`, backfilled with `{source}`), `refund_of uuid null`.
- `TX_SOURCES` gains `email`.
- New `money_bills` (synced, `money.bill`), `money_mail_seen` (server only), `money_settings` (server only, read
  via `GET/PUT /money/settings`: `mailCapture`, `mailExclude[]`, `mailLastRunAt`, `mailLastFound`).
- `GET /money/insights` adds `upcoming` bills and the refund/streak cards.
- Notification types: `money.bill`, `money.refund`.

## Acceptance

- [ ] AC1 With the switch on, a fake HDFC card alert mail in a fake Gmail and a fake IMAP mailbox becomes one
      `email` payment, asked about like SMS; a phishing mail from an unknown domain or with `dkim=fail` does not.
- [ ] AC2 The same payment seen by SMS, notification and mail (any order, any device) is one row with three marks;
      two payments with different refs are never merged; a recurring rent and its bank alert are one row.
- [ ] AC3 No mail body appears in the database, logs or AI calls (test asserts on the fake logger and AI).
- [ ] AC4 A card statement mail becomes a bill with due date; the later payment marks it paid.
- [ ] AC5 Review stack files a payment with one tap on web and phone; All fine files the rest.
- [ ] AC6 Search fixtures pass in TS and Dart.
- [ ] AC7 Light and dark screenshots of Overview, Activity and Plans on phone and web match this spec.

## Out of scope

Account Aggregator, PDF statements, investments, paying bills from ORVYN, reading Gmail notifications on the phone.

## Open questions

- Should the mail switch default to on for people who already connected a mailbox? (Decided off for now,
  D-0027-1.)
