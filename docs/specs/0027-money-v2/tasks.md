# 0027 — tasks

- [ ] P1 packages/money: `mail-senders.ts`, `parseMail` (+ `fixtures/mails.json`, ≥ 30 fake cases incl. ignores and
      bills), `matchPayment` (+ fixtures), `parseMoneyQuery` (+ fixtures), refund matching, streak insight,
      upcoming (bills + repeating + subscriptions).
- [ ] P2 packages/contracts: `email` source, `seenIn`, `refundOf`, `money.bill` entity, money settings, insight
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
