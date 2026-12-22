# 0029 — Home v2: one living glance, act without leaving

Status: **Building** · 2026-12-18 · builds on 0009, 0016, 0017 (Home + smart inbox), 0026 (Today v2), 0027 (Money
v2), 0028 (Capture v2) · design ADR-0020
Surfaces: API (`/home`), web, Android (screen + home widget), Chrome extension (popup), Windows companion (tray).
Tasks: [tasks.md](tasks.md)

## Why

Home is the first screen on every device, and today it is slow, stale and passive:

- `/home` runs every source one after another, each outside call with a 20 s timeout, no cache; the money part
  scans every transaction and throws the result away.
- Its one line and the weather come from the morning Brief's stored snapshot — missing for everyone who has not
  turned the Brief on (the default), and wrong by evening ("first at 10:00" at 9 pm, the 7 am temperature).
- The same things show twice: mail in Needs you and in the inbox preview, IPOs in Needs you and Live, payments to
  check in Needs you and the money card, overdue in three places.
- You can look but not act: no ticking a task, no moving overdue to today, no filing a payment, no confirming a
  Drop, no marking a bill paid, no snoozing an item; "and N more" goes nowhere.
- Phone Home misses Brief and Split in its module list, shows Jobs as "soon", has no clock, never re-polls.
- Nothing can be reordered or hidden.

## The idea

Home answers three questions in order — **what is happening now, what needs me, how is my day and money** — with
every item actionable in place, always current, and arranged the way the person wants. In the evening it turns
to **tomorrow**.

## A. `/home` (API)

- All sources run in parallel (`Promise.allSettled`), each with a 4 s budget; a source that misses it is returned
  from the last good value (per-person cache, 10 min) and marked `stale`. GitHub/ClickUp/inbox are skipped when not
  connected. A person's `HomeView` is cached 60 s and dropped on any sync write of theirs.
- **Living line** computed at request time from current facts (no AI, `brief.compose` rules):
  `3 things need you · next: Design review at 11:00` / `Clear day — 5 h free` / evening
  `Tomorrow starts with Standup at 10:00`.
- **Weather** live when a place is set (Brief settings or Home settings), cached 30 min — no longer needs the
  Brief to be on.
- New blocks: `day` (tasks left, done, your three with ids, free time, next event), `money` (in hand, spent today,
  month spent, pace vs last month, to check, next due with bill id), `tomorrow` (after 18:00: first event, tasks
  planned, bills due), `generatedAt`, per-block `stale`.
- Stable ids for every item (`due` uses the bill/recurring id); every item has `at` (time it is about) and an
  `acts` list (see B).
- **Snooze / dismiss**: `POST /home/items/:id/snooze {until}` and `/dismiss`; stored per person
  (`home_item_state`: owner, item id, snoozed_until, dismissed_at; kept 30 days).
- `GET/PUT /home/settings`: card order and hidden cards, place, evening switch time (default 18:00).

## B. Needs you, actionable

One list, sorted by urgency then time. Each row: place-colour icon tile, title, line, age/time, and up to two
actions in place; swipe (phone) or hover menu (web): **Snooze till tomorrow · Dismiss**.

| Kind             | In-place actions                                                          |
| ---------------- | ------------------------------------------------------------------------- |
| mail             | Done · Make a task                                                        |
| overdue          | Move all to today · Open                                                  |
| payments         | the top payment's suggested category chips (Money v2 review) · Open Money |
| bill / due       | Mark paid · Remind tomorrow                                               |
| drop             | Confirm (the proposal's kind) · Open                                      |
| ipo              | I'll apply / Applied                                                      |
| expiring         | Remind me (task) · Open                                                   |
| reviews (GitHub) | Open                                                                      |

`more` is reachable: **See all N** expands the list in place.

## C. The screen

Default order (each a card the person can move or hide via **Edit Home**):

1. **Hero** — date, greeting, live clock (phone too), weather chip, the living line. A slim **Add, ask or find…**
   field opens Capture (0028) — it replaces Home's own quick add card.
2. **Now & next** — the current meeting (Join, time left) and the next event or task.
3. **Needs you** — §B.
4. **Your day** — progress ring, your three with check-off, free time, a mini ribbon of the day (meetings as
   blocks with a minimum width and labels when they fit; short ones as dots — fixes the slivers), **Plan it**
   (runs Today's plan-my-day preview).
5. **Money** — in hand, spent today, month vs pace bar, next due (Mark paid), `N to check` only when Needs you
   does not already show payments.
6. **Week** — seven day columns (load bars); tapping a day opens Today on that day.
7. **Live** — markets and open IPOs (only the ones not already in Needs you); hidden when the person has neither.
8. **Spaces** — a grid of every module the person has (Brief and Split included, nothing marked "soon" that
   exists), with a badge for counts.

**Evening** (after the switch time): Now & next becomes **Tomorrow** (first event, tasks planned, bills due,
weather tomorrow) and Your day becomes **Today, done** (done count, spent, streak) with **Plan tomorrow**.

Web ≥1024 px: hero full width; left column Now & next, Needs you, Your day; right column Money, Week, Live; Spaces
grid below. Phone: one column, the order above; pull to refresh and a quiet re-fetch every 2 min while visible.

Removed: the inbox preview card (its mail rows are in Needs you with **All mail**), duplicate counts, dead cards
(`DropCard`, `ExpiringCard`, notification `NeedsYouCard`, unused `BriefCard`, `_Pulse`).

## D. Everywhere else

- **Android:** a second home-screen widget **Glance** (4×2): the living line, next event (Join), Needs you count,
  in hand. Tapping opens Home.
- **Extension:** a **Now** tab, first in the popup: the living line, next meeting with Join, the top three Needs
  you with their first action, to-check count.
- **Windows tray:** the tray tooltip and a menu header show the living line and next event; a toast when a meeting
  starts in 5 min stays as today.

## Data changes

- `HomeView` gains `line`, `day`, `money`, `tomorrow`, `generatedAt`, `stale[]`; `AttentionItem` gains `at`,
  `acts[]` (replacing the single `act`; the old field is kept one release for old clients) and stable ids.
- Tables `home_item_state`, `home_settings`.

## Acceptance

- [ ] AC1 `/home` answers in < 600 ms with a slow fake source (it is returned stale), and in parallel.
- [ ] AC2 With the Brief off, Home still shows the living line and weather; at 21:00 it shows Tomorrow.
- [ ] AC3 Every Needs-you kind's actions work in place on web and phone; snooze hides an item until the time.
- [ ] AC4 Edit Home reorders and hides cards, kept across devices.
- [ ] AC5 No item appears in two cards.
- [ ] AC6 Light and dark screenshots of phone and web Home (morning and evening), the Glance widget and the
      extension Now tab.
