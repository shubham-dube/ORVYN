# 0027 — tasks

- [x] P1 packages/money: `mail-senders.ts`, `parseMail` (+ `fixtures/mails.json`, ≥ 30 fake cases incl. ignores and
      bills), `matchPayment` (+ fixtures), `parseMoneyQuery` (+ fixtures), refund matching, streak insight,
      upcoming (bills + repeating + subscriptions).
- [x] P2 packages/contracts: `email` source, `seenIn`, `refundOf`, `money.bill` entity, money settings, insight
      kinds, notification types `money.bill`, `money.refund`.
- [x] S1 API: migration (seen_in, refund_of, money_bills, money_mail_seen, money_settings); `money-mail` job
      (Gmail full read for sender domains, IMAP decoded text); settings endpoints; server-side match + merge on
      sync and capture; bills (from mail, from inbox item, paid matching, reminders); review for mail payments and
      refunds; tests (fake mailboxes, fake AI, no-body-stored assertion).
- [x] W1 Web: Overview / Activity / Plans, review stack, upcoming, search, bills sheet, source marks, settings
      switch, duplicate-rejection handling, keyboard.
- [x] A1 Android: the same views, swipe review stack, search (Dart port), bills, source marks, capture card in
      Plans, duplicate-rejection handling, `matchPayment` Dart port used by phone capture.
- [x] E1 Extension glance.
- [ ] Q1 Visual pass on phone and web, light and dark.

## Choices made while building

- P1 `parseMail` returns `{ kind: 'payment' | 'bill' | 'ignore' }` (with an ignore `reason`) instead of
  `ParsedMessage | bill | null`, so the job can log why a mail was skipped (sender domain + reason only, never the
  body). `payment.occurredAt` is always set: the date/time in the alert (read as IST) wins; a date without a time
  uses the mail's time when it is the same day, else noon; a time after the mail or more than 7 days before it is
  ignored. Bills are read before payments; an e-statement without an amount due is `ignore: statement`.
- P1 `MAIL_SENDERS` entries can name `locals` (google.com: only `payments-noreply`/`googlepay-noreply`), and
  `mailQueryDomains()` then returns those exact addresses rather than the whole domain. Subdomains of a listed
  domain count; look-alike domains (`hdfcbank-secure.net`, `hdfcbank.net.evil.co`) never do.
- P1 `ParsedMessage.refund?: true` is only set by the mail reader (the SMS fixtures are unchanged).
- P1 `matchPayment`: the window comes from the candidate's source and the row's own `source` (whose time the row
  carries), not from every source in its `seenIn`; `dedupeKey` `ref:<n>` counts as a reference, and two equal
  non-ref keys (imports) are the same payment. `findDuplicate` is unchanged (the phone still uses it until the Dart
  port of `matchPayment` lands).
- P1 `parseMoneyQuery`: `>`/`<` are inclusive (`min`/`max`); a whole-rupee `exact` also matches amounts that round to
  it; a bare number is an account's last digits when one has them, else an amount; `in`/`out` only count alone, at
  either end or as "money in/out" ("chai in office" stays text); a month without a year is the latest one not in
  the future. `matchesQuery(tx, q, timeZone = 'Asia/Kolkata')` takes the zone as a third argument.
- P1 Refunds: `summarise` takes a linked refund (`refundOf`) off the original's category, at most what that
  category spent in the month, and never counts it as income; budgets, month story and the brain's pace follow.
  The refund card is offered for credits of the last 14 days that are not linked and not reviewed (max 2), with
  `action: { kind: 'link-refund', txId, refundOf | null }`.
- P1 `BrainTx` gains optional `counted`, `refund`, `source`; the brain treats `counted: false` like a transfer.
  API note: pass `counted` separately (today the controller folds `!counted` into `transfer`, which hides
  uncounted credits from the refund card).
- P1 `moneyInsights` takes optional `bills`, `quietCategoryIds` (bills/rent: don't break a streak) and
  `upcomingDays` (14) and returns `upcoming: UpcomingItem[]` beside `pace` and `cards`. Repeating entries passed in
  `upcoming` may now run past the month end (pace only uses this month's); callers should pass the next 14 days.
  Bills appear in Upcoming and the "due this week" card but not in the pace (a card bill is card spending already
  counted). The insight types live in `@orvyn/money` (no contract for them), so `refund` was added there.
- P2 `TransactionFields.seenIn` defaults to `[]` (read as `[source]` when empty); `MoneySettings` is `.strict()`;
  `money.bill` notifications are push with alarm allowed, `money.refund` push.
- S1 Migration `0035_money_v2` (after 0034_drop_hint, only money tables): `money_transactions.seen_in` (backfilled to
  `{source}`) and `refund_of`; `money_bills` (+ server-only `remind_on` for "Remind tomorrow"); `money_mail_seen`
  (sha256 of mailbox id + message id); `money_settings`. A new transaction always gets its own source in `seenIn`.
- S1 Duplicate rejection shape: `PushResult.rejected[i] = { mutationId, reason: 'duplicate', existingId }`
  (`existingId` added to the contract, optional). It is used both for a match by `matchPayment` (client creates only)
  and for the old `dedupeKey` clash. The sighting is merged into `existingId` before the push answers, so a pull right
  after shows the merged `seenIn`. Clients: delete the local copy, pull. `Rejected` gained an optional detail and an
  `after` hook that runs once the refused write's transaction is over.
- S1 A mail payment without a reference gets `dedupeKey = mail:<hash of institution, last 4, direction, amount,
time>`, so the same alert in two mailboxes (or forwarded) is one payment (`matchPayment` skips same-source rows,
  but equal keys match). With a reference it is `ref:<n>` like the phone's.
- S1 Bill `ref` from mail is a hash of institution + last 4 + due date + amount (not the message hash), so the same
  statement in two mailboxes is one bill; ids are derived from owner + ref (idempotent). From the inbox: `inbox:<item>`,
  title "<sender> bill". `POST /money/bills/from-inbox/:itemId` → `{ id, created }`; 404 not theirs, 400 `not_a_bill`.
- S1 Paid matching: a card bill (statement with a card account) is paid by a credit on that card or a debit naming
  it (`toAccountId`, its last 4, or "card/credit" + institution); a bill without an account by a debit whose payee
  holds a word (4+ letters) of the bill's title. Refunds (`refundOf` or the refunds category) never pay a bill. One
  payment pays at most one bill (soonest due). Checked on client syncs, on mail capture, and when a bill is created
  (payment already recorded).
- S1 Reminders: hourly job `money-bills`, sends from 9 am the person's time, dedupe `money:bill:<id>:3|1|r<day>`;
  actions `bill.paid`, `bill.tomorrow` (sets `remind_on`).
- S1 Refunds: a credit with a candidate original (`refundCandidates`, `refund` = categorised as refunds) is asked as
  `money.refund` under the same review key, actions `refund.<originalId>` (Yes) and `refund.no` (asks the usual
  money-in question).
- S1 `money-mail` job: queue `money-mail`, every 10 min (first 2 min after start), not on `PROCESS_ROLE=api`; turning
  the switch on runs at once in the background (one run per person at a time). Seen rows older than 30 days are
  deleted by the job. `mailLastFound` counts new payments of the last run (merges not counted). Logs:
  `mail from <domain>: <kind>[/<reason>]` only; dkim/spf fail → `ignore/auth-failed`.
- S1 `GET /money/glance` adds `toCheck` (= unreviewed live payments, same as `toReview`) and `source`/`seenIn` on
  recent rows. `GET /money/insights` passes `counted`/`reviewed`/`refundOf`/`refund`/`source` separately, bills,
  quiet categories (`rent`, `bills` slugs) and repeating occurrences up to max(month end, today + 14); returns
  `upcoming`.
- S1 Mail reading lives in `connections` (`ConnectionsService.mailboxes/bankMail`, `CalendarService.bankMail`,
  `GoogleCalendarClient.bankMail`, `Mailbox.bankMail` with an ImapFlow implementation that searches `SINCE` + `OR FROM`,
  fetches envelope/bodystructure/`Authentication-Results`, then downloads the text part, HTML → `htmlToText`, 16 KB).
  IMAP message identity is the Message-ID (UID when missing). `InboxService.item()` added for Add to Money.
- W1 The view is remembered in `orvyn.money.view`; pure helpers live in `apps/web/lib/money-view.ts` (marks from
  `seenIn` falling back to `[source]`, day groups, pace bar, delta pill, safe line, Activity chips; unit-tested).
  The summary's four tiles are Came in · In hand (opens the hand sheet) · Safe a day · Due in 14 days.
- W1 Typing a payment in words ("spent 240 on lunch") moved to the top of Activity; the header's Add opens the full
  sheet (`n`). Import / Export / Manage sit behind ⋯; Export saves the month in the header.
- W1 Insight cards (refund "Link it", streak and the brain's others) are shown on Overview after To check (spec §E
  order), not repeated in Plans. Link it sets `refundOf`, counts it and files it like the original; with no
  original found it is filed under Refunds.
- W1 To check: Not mine deletes the payment (as the server's "ignore" does) with Undo; Split asks 2–6 ways and keeps
  your share with a note; Repaid by settles the IOU; All fine files debits without a category with their first
  suggestion and only marks credits looked at (it never counts money as income by itself). Keys `j/k`, `1–3`, `x`,
  `t`, Enter; `g o / g a / g p` switch views. An unreviewed credit isn't struck through (pending, not refused).
- W1 Activity searches every month when there is a query (or the To check chip); otherwise the header's month.
- W1 Bills: Remind adds a Today task the day before the due date (the server sends the 3-day/1-day reminders);
  Mark paid and Dismiss have Undo. Plans' "Bills and repeating" lists due bills and repeating rows by next date,
  paid/paused last. Subscriptions found can be ignored per browser (`orvyn.money.ignoredSubs`).
- W1 A `duplicate` sync rejection (any entity) deletes the local record and its queued writes, then syncs again so
  the server's merged row arrives (`dropDuplicate` in `lib/sync.tsx`).
- W1 Inbox bill items with amount and due date get "Add to Money as a bill" (`POST /money/bills/from-inbox/:id`).
- E1 The glance reads `toCheck` (falling back to `toReview`) and `seenIn`/`source` per payment; marks come from
  `sourceMarks` in `apps/extension/src/core.ts` (tested).
- A1 Dart ports `lib/money/match.dart` (`Sighting2`, `matchWindow`, `matchPayment`, `mergeSighting`) and
  `lib/money/search.dart` (`parseMoneyQuery`, `matchesQuery`) run the shared fixtures in
  `test/money_match_search_test.dart`. `matchesQuery` reads dates in the phone's local time (no zone argument).
  `findDuplicate` and the old `Sighting` are gone; phone capture merges a match into the existing row (`seenIn`,
  missing reference/account) instead of skipping it, and new rows write `seenIn: [source]`.
- A1 `duplicate` rejections are handled inside `SyncClient` for `money.transaction` only (`_mergedOnServer`): the
  local row and its queued writes are dropped and the pull after the push brings the merged row.
- A1 `summarise` (phone) ports the refund rule: a linked refund comes off the original's category (clamped), is not
  income; empty categories are dropped.
- A1 Add moved to the header (+ opens a sheet with the typed quick entry, "Money in" and "A bill"); search in the
  header jumps to Activity. The month overline opens the month grid; swiping it changes month.
- A1 To check is a stack (newest first) with a custom horizontal drag, not `Dismissible`: right files with the first
  suggestion (a credit: counts as income), left is Not mine (a credit: Don't count). Not mine deletes with Undo
  (re-adds the row). Split asks 2–6 ways, keeps your share with a note and stays to check. All fine matches web.
- A1 Activity rows: debits have no minus, credits are +₹ in success colour, uncounted reviewed rows are struck in
  text3; day headers show "₹X out", or "+₹X in" for a day where money only came in. Activity swipe: right picks a
  category, left is Not mine.
- A1 Capture card (Overview, compact) shows once until "Not now" or both switches are on
  (`orvyn.money.capture.decided`); the mail row is hidden when `GET /money/settings` fails (offline/old server).
  Ignored subscriptions are kept per phone (`orvyn.money.subscriptions.ignored`).
- A1 Bills: Mark paid links the closest debit at least the minimum due from 20 days before the due date (Undo);
  Remind adds a Today task the day before (only with the Today module). Payment sheet shows where the payment was
  seen ("Seen in SMS and mail, counted once") and, for credits, "Refund of" to link an original from the last 60
  days.
- A1 Removed: `MoneyFilterSheet`, `InsightsStrip`, `MonthSwitcher` (now `pickMonth`), `txMatches`.
