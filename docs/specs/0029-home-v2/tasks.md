# 0029 — tasks

- [x] S1 API: parallel `/home` with budgets, cache and stale marks; living line; live weather; day/money/tomorrow
      blocks; stable ids, `at`, `acts`; snooze/dismiss; home settings; tests.
- [ ] W1 Web Home per §C (evening mode, Edit Home, in-place actions, ribbon fix, dead code removed).
- [ ] A1 Android Home per §C (clock, re-poll, Spaces grid fix, Edit Home, in-place actions, evening).
- [ ] A2 Android Glance widget.
- [ ] E1 Extension Now tab. D1 Windows tray line.
- [ ] Q1 Visual pass, phone and web, light and dark, morning and evening.

## Choices made while building

- **Where Home lives.** `HomeService` (`apps/api/src/modules/brief/home.service.ts`) in the Brief module, which owns
  `home_item_state` and `home_settings` (migration `0036_home_v2`). The Brief's `home()` moved there; Brief keeps
  its helpers (clock, spent, overdue …) and Home calls them.
- **Budgets and stale.** A source with a last good value (kept 10 min per person) is waited on for 400 ms, then the
  old value goes out and the block is listed in `stale`; the slow call still finishes and becomes the next last good
  value. A source with nothing to fall back on gets the full 4 s. That is what lets AC1 hold (< 600 ms) with the 4 s
  budget of §A. Sources: mail, github, tasks, calendar, ipo, money, library, drop, weather, markets.
- **Cache.** The whole `HomeView` is kept 60 s per person and dropped on any `sync.applied` of theirs and on any
  Home act, snooze, dismiss or settings change; a build that started before such a write is not kept.
- **Skipped sources.** Mail only with a mail connection or Gmail on a Google account; GitHub only when connected.
  ClickUp isn't on Home.
- **Sorting.** Urgency, then a fixed kind order (IPO, due, mail, overdue, reviews, expiring, payments, Drop), then
  `at` — kind before time so money due and mail stay above older but calmer things.
- **Ids.** `mail:<id>`, `overdue`, `reviews`, `payments`, `due:bill:<id>`, `due:recurring:<id>:<date>`,
  `due:iou:<id>`, `drop:<id>`, `ipo:<id>`, `doc:<id>`. Dismissing a count (`overdue`, `payments`, `reviews`,
  `drop`) hides it for the rest of the day only. Snooze without `until` = tomorrow 09:00; at most 30 days.
- **Acts.** `POST /home/items/:id/act {kind, categoryId?}` goes through the owning service and checks that module's
  entitlement: mail Done/Make a task (inbox), Move all to today (Brief's slipped-nudge path), file the top payment
  (Money review, learns like a notification answer), bill Mark paid / Remind tomorrow (bills; Remind also snoozes the
  item till 9:00), a schedule's date Mark paid (dismisses that date — the schedule records its own payment) or Remind
  tomorrow (snooze), a debt's date Remind tomorrow, Drop confirm (`DropService.add`), IPO I'll apply / Applied
  (`IpoService.decide`), expiring Remind me (an idempotent Today task 3 days before, or today; dismisses the item).
  `open` is the client's own and answers ok.
- **Payments chips.** The top (newest) payment waiting for a look carries its suggested categories; with no history,
  the person's first three categories of the right kind, so there is always a chip.
- **Drop.** The oldest item with a proposal is shown on its own (`drop:<id>`, its title, Confirm with the proposal's
  kind); items still being read show as one `drop` count with Open.
- **No item twice.** `inbox.top` is now empty (counts and catch-up stay); IPOs in Needs you are left out of `ipos`.
  The payments item stays; clients hide money's `toCheck` when Needs you shows `payments` (§C.5).
- **Money.** In hand is added up per account by the database since that account's own balance (no scan of every
  payment); pace compares month to date with last month to the same day; `nextDue` is the earliest bill still due or
  scheduled payment in 15 days. Bills from Money v2 now show as `due`.
- **Weather.** Live from Home's place, else the Brief's place, kept 30 min per place; the forecast now asks for two
  days so the evening has tomorrow's.
- **Extras for the cards.** `day.current`, `day.events` (ribbon), `day.streak`, `week` (7 days: events, tasks,
  busy minutes), `badges` (Spaces), `moreItems` (See all), `greeting`, `evening`, `today`.

