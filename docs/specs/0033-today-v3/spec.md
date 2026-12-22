# 0033 — Today v3: the day arc, skipping, and the Review

Status: **Building** · 2026-12-22 · supersedes the header, week strip and Day view of [0026](../0026-today-v2/spec.md);
builds on 0002, 0012, 0019 · design system ADR-0020
Surfaces: web, Android, notifications on every device. Approved design: the "Today" canvas (22 Dec 2026).

## Why

The top of Today was taken by things that are not tasks (week strip, progress bar, summary), overdue work looked like
an alarm, the Day tab and the List told the same story twice, and there was no honest way to say "I didn't do it".
A task could only be done, moved or left to rot, so nothing could be learned from it either.

## Decisions (docs/DECISIONS.md D-0033-1 to 4)

- **On time means any time on its day.** A 9:00 task done at 23:00 the same day is on time.
- **Skipping closes a task.** It is not a kind of done, and it says so everywhere.
- **Moving a task is free.** It never lowers the on-time share; it is counted on its own.
- **No Day view.** The List starts with today, and the arc is the timeline.

## 1. What a task can end as

| Ending  | When                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------- |
| On time | done on its day or before it, or it had no day. Its day: time block, due time, due date, deadline |
| Late    | done on a later day                                                                               |
| Skipped | closed without doing it, with an optional reason: No time, Not needed, Waiting on someone, Forgot |

- `skipped`, `skipReason` and `moves` are task fields. `completedAt` is set on a skip too, so every list, reminder and
  older app already treats it as closed. Anything that counts _done_ leaves skipped tasks out (Home, Brief, assistant).
- Clearing `completedAt` clears the skip, whichever app does it.
- **Repeating tasks**: skipping closes only this occurrence; the next one still comes, and "last done" does not change.
- **Moves**: the server adds one when an open task goes to a later day. Sooner, or another time that day, is not a move.
  It restarts at 0 with each occurrence.
- **History**: `today_outcomes`, one row per closed task and per occurrence, written only by the server. Reopening (or
  Undo) removes it. Deleting a task keeps the numbers but not its name.

## 2. The day arc

An ink card with the day as a half circle, 7 AM to 11 PM: meetings and timed tasks on it, a white dot for now, the
next thing in the middle ("in 36 min"), and one button: **Join** when it has a link, else **Done**. Tapping a piece of
the arc shows that piece. Phone: top of the List; once scrolled away it folds into one slim bar. Web: the right panel,
with what's next below it.

## 3. List

Overdue (a warning **border**, no fill, same rows as everything else), Today (meetings with Join, then tasks), then
Upcoming, Inbox and Closed today.

- Web, the list column: Overdue, Today, Upcoming, one card each at one width.
- Web, the side panel under the arc: Inbox (compact rows, `Do today` and `Skip` as icons), Working on, Closed today,
  From your tools, then the skip trend. With no panel, or a task open in it, they follow Upcoming in that order.
- Every row starts with its checkbox, so boxes line up down the page; in a day's list the time follows it ("Any
  time", quieter, when there is none). A meeting has its camera where the checkbox would be.
- Upcoming is grouped by day: a quiet heading per day ("Tomorrow · Wed 23 Dec", "Friday · 25 Dec",
  "Mon 4 Jan · in 13 days") and that day's rows with the time in Today's column, so no row repeats its day. The first
  days show until there are about eight tasks; the rest is behind "Show N more, through …".
- Find (web): the search field is always in the header (`/`). Filters sits inside it (`F`, with a count when any is
  on) and opens chips for When, Priority, Project and Tag, with how many open tasks match. Under the header, only when
  there is something to show: saved filters, a removable chip for each filter that is on, Save this filter, Clear all.
  Selecting is its own header button.
- Phone: the same order as the web on a narrow screen (Overdue, Today, Upcoming by day, Inbox, Working on, Closed
  today, From your tools). Under the arc: the search field with Filters inside it and Select beside it, then
  List · Board · Calendar · Review, then the row of saved and active filter chips. Filters opens a sheet with the
  same chip groups as the web panel and a count of the open tasks that match. An empty Upcoming or Inbox isn't shown.

- Phone: swipe right = done, swipe left = Move or skip. Every row also has a button for it.
- Web: `Tomorrow` / `Do today` and `Skip` on every row; keyboard `S` opens Move or skip.
- Quick add and the task sheet keep their design. The sheet docks in the panel, wide enough that nothing is cut off.

## 4. Move or skip

One sheet (phone) or popover (web). Move: Tonight, Tomorrow, Saturday, Next week, Pick a day, Someday (Inbox), each
saying how full it is. Skip: one tap on a reason. After two moves it says it's fine to let it go. Undo on both.

**Settle overdue**: the overdue tasks one at a time, full screen: I did it, Do today, Tomorrow, Skip, and a free time
tonight when there is one.

## 5. Board and Calendar

Board: To do, Doing, Done, Skipped (phone: four counts that switch the list). Calendar: the week, with overdue and
Inbox tasks beside it to drag in on the web; the week strip lives only here on the phone.

## 6. Review

`GET /today/review` returns 7, 28 and 56 days together. Computed on the server (`packages/today-plan/src/review.ts`), so
every device shows the same numbers; the phone keeps the last answer for offline.

Percentages of on time, late and skipped · one dot per closed task by day · how often I skip (per week, one in how
many, longest run of days without one, week by week) · when I skip (part of day × weekday) and a sentence when one
part of the day clearly loses more (at least 5 tasks on each side, 10% and 1.5 times the rest), offering to move
tonight's tasks to 6 PM · why · by project · what keeps getting moved.

## 7. Notifications

- A meeting's reminder: "Design sync in 10 minutes", its time, its link, **Join** (opens the call directly) and
  **Snooze 5 min**. The link is found in the place or the notes (Meet, Zoom, Teams).
- A task's reminder also has **Skip**.

## Acceptance

1. A 9:00 task done at 14:00 that day is on time; yesterday's done today is late; a skipped one is neither.
2. Skipping a daily task brings tomorrow's; Undo brings today's back and takes the skip out of the Review.
3. Moving a task twice and then doing it on its new day is on time, with 2 moves.
4. Nobody can read anyone else's Review; without Today it is refused.
5. No fixed maximum width on Today; at 1024 to 2560 px nothing overflows sideways, with a task open too.
6. A meeting reminder with a link opens the call in one tap on the phone, in Chrome and on Windows.
