# Tasks — 0033

- [x] Contract: skip fields, reasons, meeting link; `packages/today-plan` review
- [x] API: outcomes table and backfill (0037), moves, repeat occurrences, `GET /today/review`; tests
- [x] Reminders: meeting link, Join, Snooze 5 min, Skip; tests
- [x] Join button on web, extension, phone, desktop
- [x] Web: arc, list, move or skip, settle, board, calendar, review
- [x] Phone: the same
- [x] Release v0.2.9

## Choices made while building

- Board: the project pill, the meeting strip and the "Drag a card" hint are gone (the project filter is in the search
  bar). On the phone a card also has Start / Stop, since cards are not dragged there.
- Phone Calendar: New event and New meeting are buttons under the day; the week agenda, the "Free" bands and the
  working-hours hint are gone. Today starts at the hour that is on, with "Earlier today" above it.
- Phone list: hold a meeting for a follow-up or its link; hold a task to select. A repeating task shows an icon only.
- Notes with Undo sit above the quick add on Today, one at a time, in reach of the thumb.
- Quick add and the task sheet keep their design.
- `C` on the web's Today always goes to its add box; elsewhere it opens Capture.
