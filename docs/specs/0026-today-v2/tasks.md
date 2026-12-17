# 0026 — tasks

- [x] W1 Web: header (summary, progress, Plan my day, view switch), week strip and day picking, Day view
      (overdue banner, merged timeline with now line and free gaps, Anytime, Working on, Done today), rows,
      quick add with chips, right panel (Up next, month, Inbox), keyboard shortcuts; List/Board/Calendar restyled.
- [x] A1 Android: the same header, week strip, Day view and rows; quick add pinned above the dock; gestures kept.
- [x] A2 Android home widget on Ink & Paper.
- [ ] E1 Chrome extension Today tab.
- [ ] D1 Windows quick add.
- [ ] Q1 Tests: day timeline merge and free-gap maths (unit, web and Dart), week-strip day filter, view memory;
      existing Today tests pass.

## Choices made while building

- Web: the right panel shows only in Day and List views at ≥1024 px; Board and Calendar take the full width. Below
  1024 px there is no overview panel and the task/event sheets are modals.
- Web: with no working hours set, the summary's free time counts 09:00–18:00. Free gaps also run from the start of
  work to the first item and from the last item to the end of work; on today they start at now.
- Web: "Move to tomorrow" keeps a timed task's time of day, and offers Undo in the toast.
- Web: dropping an Anytime task on a free gap sets `scheduledStart` (rounded to 5 min), keeps its duration or
  uses 30 min, and clears the due date.
- Web: week-strip load dots count one-off events and dated tasks; repeating events are not expanded for the dots.
- Web: the List view's "Earlier today" meeting group is now "Earlier", since it also shows on other days.
- Web: the view is remembered under `orvyn.today.mode`; Day is the default. The e2e suites switch to List first.
- Android: the day maths live in `apps/mobile/lib/app/day_timeline.dart` (the web's rules, unit-tested in
  `test/day_timeline_test.dart`); the view is remembered under `orvyn.today.mode`, Day by default.
- Android: Anytime → timeline is long-press-then-drag onto a free-gap row (the gap lights up, "Drop to plan it at
  3:00 PM"); it sets `scheduledStart` rounded to 5 min, keeps the duration or uses 30 min, clears the due date. A
  hold without moving starts select mode, as on every other row. No "Set time" menu item was added.
- Android: free gaps use the working hours from Today settings; with none saved, 09:00–18:00 (a saved day off has
  none). Past days show no gaps. A gap's + puts `at 3pm ` in quick add and focuses it.
- Android: on another day, quick add files a task without a written date (or with only a time) on that day; the
  List view shows that day's Schedule, its tasks and what was done that day; the Board shows that day's tasks.
- Android: Day on today also shows "From your tools" after Working on (as the List does), so nothing from 0012 is
  only one view away. The Calendar view lost its own Plan my day (it's in the header) and its own date arrows now
  move the picked day.
- Android widget: shows the date, `n left` (lines ahead plus what didn't fit; "All clear" at zero) and the next
  three lines; rows 3–4 stay in the layout for their ids but aren't filled.
