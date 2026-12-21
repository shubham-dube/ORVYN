# 0026 — Today v2: the day as one timeline

Status: **Superseded in part by [0033](../0033-today-v3/spec.md)** (header, week strip, Day view) · 2026-12-18 · builds on 0002, 0012, 0024 · design system ADR-0020 / spec 0025
Surfaces: web, Android (app + home widget), Chrome extension (Today tab), Windows companion (quick add).
Tasks: [tasks.md](tasks.md)

## Why

Today already does a lot (spec 0012): quick add that understands plain sentences, meetings in the list, ClickUp and
GitHub work, a board, a calendar, select mode, done by day, swipe to finish or move to tomorrow, plan my day. What it
lacks is a single picture of the day: meetings sit in a Schedule group, timed tasks in a Today group, free time is
invisible, "Plan my day" hides inside the calendar view, and other days are reachable only through Upcoming. Quick
add sits at the top of the phone, far from the thumb.

v2 keeps every feature and every data rule. It changes how the day is shown and reached. **No API change.**

## The name

Still **Today** (it is where the day is run); the week strip makes other days one tap away.

## 1. Header

- Overline: the full date (`Thursday, 18 December`); title `Today` (`Tomorrow`, or `Fri, 19 Dec` when another day
  is picked, with a **Back to today** chip).
- **Summary line** under it, computed: `4 tasks · 2 events left · 3 h 10 m free` (free = gaps ≥ 15 min between now
  and the end of the working day from Today settings). On another day: `5 tasks · 1 event · 6 h free`.
- **Progress**: a thin segmented bar, one segment per task planned for the day, filled for done ones
  (`3 of 7 done`). Hidden when nothing is planned.
- Actions, right side: **Plan my day** (sparkle icon; runs the existing `planDay` preview, as in the calendar
  view: proposes times for untimed tasks in free gaps; nothing changes until "Apply"), Schedule a meeting, and the
  view switch.

## 2. Week strip

- Seven days (Mon–Sun of the shown week), each a 58 high tile: weekday, date number (tabular), and up to three dots
  for load (planned tasks + events, 1 dot per ~3 items). The picked day is filled `inverse`; today without being
  picked has an accent date number.
- Swipe/arrow to the previous/next week. Picking a day shows that day in every view (Day, List, Board) using the
  same data: tasks whose `dueDate` is that day (and done that day), events that day. Overdue, Inbox, Working on and
  From your tools appear only on today.

## 3. Views

`Day · List · Board · Calendar` (a segmented control). **Day** is new and the default; the choice is remembered.

### Day (new)

One timeline for the picked day, top to bottom:

1. **Overdue** (today only): a `warningSoft` banner card listing overdue tasks (max 3 rows, then `+ n more`), with
   **Move all to today** and per-row done/swipe.
2. **Timeline**: events and timed tasks merged and sorted by start, each row: time column (52 px, tabular,
   `text2`), a marker (event: a 4 px bar in the calendar's colour; task: the checkbox), title, meta
   (`30 min · Google Calendar`, `₹1,840 · from SMS`, project dot + name, deadline flag), and on the right a Join
   button for meetings with a link, or the priority flag. Past rows fade to 55 %. Meeting states from 0012 M
   (starting soon, now with progress, ended) stay.
   - **Now line** (today only): an accent line with a dot and the time, placed between rows by time.
   - **Free gaps** ≥ 30 min between rows show as a slim dashed row `Free · 2 h 15 m` with a **+** that opens quick
     add pre-filled with that start time (`at 3pm`).
3. **Anytime**: tasks planned for the day without a time, sorted by priority then order. Drag (web) or long-press
   then drag (phone) onto the timeline to give it a time.
4. **Working on** (ClickUp / GitHub, today only) and **Done today** (collapsed, count) as in 0012.
5. Empty day: a calm illustration-free state: `Nothing planned. Add something, or plan from your Inbox (4).`
   All done: `All done for today` with the count and a subtle check.

### List

The 0012 grouped list (Schedule, Overdue, Today, Working on, Upcoming, Inbox, Done today, From your tools) with the
scope chips (All, Today, Upcoming, Inbox, Done) — restyled only.

### Board and Calendar

As 0012 / 0002, restyled. The board's schedule strip stays.

## 4. Rows (every view)

- Height ≥ 48 on the phone, 44 on the web. Checkbox 20 px, radius 6, `lineStrong` border; done: filled `text2`
  with a white check, title struck and faded.
- Meta line in `callout`/`text2`, joined by `·`. Priority: a small flag in warning/danger colour, never a coloured
  row. Project: a 7 px dot in the project's label colour + its name.
- Phone gestures (unchanged): swipe right = done (green reveal with a check), swipe left = tomorrow (accent reveal),
  long-press = select mode. Web: hover shows inline actions (done, tomorrow, ⋯).
- Keyboard (web): `J/K` move, `X` done, `T` tomorrow, `E` or `Enter` open, `C` new task, `1–4` switch view, `[`
  and `]` previous/next day, `.` back to today, `P` plan my day.

## 5. Quick add

- **Phone:** pinned at the bottom, 48 high, radius 14, just above the dock (it rises with the keyboard). Placeholder
  rotates through real examples (`dentist fri 11 for 45m`). As you type, the words it understood are highlighted
  and their chips appear in a row above the field (as 0012 A5); ⤢ opens the full sheet; the mic speaks. On another
  day, a task without a date goes to that day.
- **Web:** at the top of the centre column, full width, 48 high, with the chips below and `⇧Enter` for the sheet.
- The parser, AI fallback and chip behaviour are unchanged (0012 A4/A5).

## 6. Web layout (≥ 1024 px)

Three columns inside the app shell: the **day** (centre, max 760) and a **right panel** (340): when nothing is
open it shows _Up next_ (the next three items), a small month calendar (picks the day), and the Inbox count with
**Plan from Inbox**; when a task or event is open, the panel is its sheet (the existing task sheet as a side panel).
Below 1024 the panel becomes a sheet.

## 7. Elsewhere

- **Android home widget:** Today on Ink & Paper: date, `n left`, the next three items with times, a **+** that
  opens Today ready to type (as now), light and dark from the tokens.
- **Chrome extension Today tab:** the summary line, the next items as rows (done by click), and the quick add field
  with understood chips.
- **Windows quick add:** the same field and chips, Ink & Paper.

## Out of scope

New task fields, API changes, notification changes.

## Open questions

- None blocking. Choices made while building go in `tasks.md`.
