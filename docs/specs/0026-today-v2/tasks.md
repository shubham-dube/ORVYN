# 0026 — tasks

- [x] W1 Web: header (summary, progress, Plan my day, view switch), week strip and day picking, Day view
      (overdue banner, merged timeline with now line and free gaps, Anytime, Working on, Done today), rows,
      quick add with chips, right panel (Up next, month, Inbox), keyboard shortcuts; List/Board/Calendar restyled.
- [ ] A1 Android: the same header, week strip, Day view and rows; quick add pinned above the dock; gestures kept.
- [ ] A2 Android home widget on Ink & Paper.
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
