# 0027 — tasks

- [x] P1 packages/money: `mail-senders.ts`, `parseMail` (+ `fixtures/mails.json`, ≥ 30 fake cases incl. ignores and
      bills), `matchPayment` (+ fixtures), `parseMoneyQuery` (+ fixtures), refund matching, streak insight,
      upcoming (bills + repeating + subscriptions).
- [x] P2 packages/contracts: `email` source, `seenIn`, `refundOf`, `money.bill` entity, money settings, insight
      kinds, notification types `money.bill`, `money.refund`.
- [ ] S1 API: migration (seen_in, refund_of, money_bills, money_mail_seen, money_settings); `money-mail` job
      (Gmail full read for sender domains, IMAP decoded text); settings endpoints; server-side match + merge on
      sync and capture; bills (from mail, from inbox item, paid matching, reminders); review for mail payments and
      refunds; tests (fake mailboxes, fake AI, no-body-stored assertion).
- [ ] W1 Web: Overview / Activity / Plans, review stack, upcoming, search, bills sheet, source marks, settings
      switch, duplicate-rejection handling, keyboard.
- [ ] A1 Android: the same views, swipe review stack, search (Dart port), bills, source marks, capture card in
      Plans, duplicate-rejection handling, `matchPayment` Dart port used by phone capture.
- [ ] E1 Extension glance.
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
