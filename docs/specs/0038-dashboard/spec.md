# Spec 0038: The dashboard

- Status: Built
- Date: 2026-12-28
- Replaces: the Home page of spec 0017 A and 0029 §C, and the Brief page of specs 0009 and 0016 (their data, acts and
  notifications stay). Related: specs 0033 (tasks), 0034 (money), 0035 (IPO), ADR-0020 (tokens)
- Design: the "ORVYN Dashboard" canvas (web morning, phone morning, phone evening), approved 2026-12-28

## Why

Home and the Brief said the same things on two pages, in many words. One page now shows the day at a glance, and everything on
it can be done in place.

**Outcome:** one dashboard on the web and the phone, drawn from one answer of the server, that matches the canvas and fills its
grid whatever a person has switched on.

## 1. One answer

`GET /home` gains `dash` (`HomeDash` in contracts). Every figure in it is worked out on the server, once, so the web and the
phone show the same words and numbers. Times are minutes of the person's own day, so a client only adds the minutes since
`generatedAt`. The older fields stay for apps not yet updated.

Each source keeps its budget and last good value (spec 0029 §A); a slow or failing one never holds the page. Every part checks
its own module's entitlement.

| Part          | What it says                                           | How it is worked out                                                                                                       |
| ------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Safe to spend | what today can take, and what went                     | (monthly budget − spent before today) ÷ days left. No budget: the usual month in its place. Neither: today's spending only |
| Next          | the meeting on now or next, who is in it, Join         | today's calendar, else tomorrow's first event. People are the guests Google gives                                          |
| Tasks         | done of all, to go, overdue                            | tasks done today, open tasks due by today                                                                                  |
| IPO           | time left to the next close, how many applied          | the open IPO closing first (not skipped); its round, or my own answer                                                      |
| Your day      | 07 to 23: meetings, focus, pins                        | events; tasks with a time; an IPO closing today, a card due by tomorrow                                                    |
| Needs you     | one row per thing, one action each                     | the items of spec 0029 §B and those of §2                                                                                  |
| Money         | in hand, the month against the usual, categories       | spec 0034; the usual is the average of up to three months before, day by day. Transfers are never counted (spec 0037)      |
| IPO desk      | up to three IPOs with one next step                    | the desk of spec 0035 §12                                                                                                  |
| Week          | Monday to Sunday, the busiest named                    | minutes in events + 30 a task                                                                                              |
| With people   | the three largest balances, and the net                | Money's people; someone marked "not sure" is shown without a sign and left out of the net                                  |
| At a glance   | Nifty, unread chats, a document running out, Vault, PC | see §4 for the Vault                                                                                                       |

## 2. Needs you

New rows, besides those of spec 0029:

- **A card's due** (`due:card:<account>:<day>`), four days ahead. "Mark paid" hides it for that due date. It never makes a
  payment: the bank's message does (spec 0034: ORVYN never invents a payment). The account it is usually paid from is named.
- **Someone who said yes and hasn't applied** (`ipoapp:<application>`), for an open IPO. "Nudge" gives the WhatsApp message of
  spec 0018, which the person sends.
- **Do first:** a mandate not approved yet on the day an IPO closes (`mandate:<application>`), "Approved" marks it. Without one,
  the most urgent row takes the place.

Rows are filtered by All, Money, Mail, IPO, Docs (and Work when there is some). On the web J and K move, E does, S snoozes. On the
phone, right does and left snoozes. Snoozing and "Mark paid" can be undone (`POST /home/items/:id/restore`). "Open UPI app" and "Pay now" are on the phone only, and
only when it has a UPI app to open.

Overdue tasks are in the Tasks card and not repeated here.

## 3. The evening

From `eveningAt` the phone shows the evening board: done, spent and focus; **Close the day**; an allotment checked today; tomorrow.
What still needs me follows. The web shows the same parts in its own grid.

Closing the day keeps up to three things for tomorrow (`home_days`: one row per person and day). A picked task gets tomorrow's
date; a picked card, document or IPO becomes a task. A task left open can go to tomorrow or be let go (skipped, spec 0033). Nothing
moves without a tap. A closed day says so and can be opened again by picking anew.

## 4. Rules

- **The Vault** score is worked out on the device, only while the Vault is open there, and is never sent. Locked: the tile says so.
- Guests of an event (names only) are kept in `calendar_guests`, one row per event, owner-scoped, removed with the calendar.
- **No gaps.** A part with nothing to show is left out and its row is shared by the others; the longer column sets the height and
  the other fills it. Next, Tasks and Needs you always have something to say.
  A week with nothing in it is left out.
- **It belongs to the app.** The sidebar (or its folded rail, spec 0025), the icons, the title, card and button sizes are the
  ones every other page has; only the layout is the dashboard's own. Search, notifications and the account are in the sidebar,
  so the header keeps the weather and the light/dark switch; on a phone it has the account too.
- The columns follow the room beside the sidebar, not the window.
- On the phone a bell sits beside the avatar while something is unread; Notifications is always in Spaces.
- `/brief` opens the dashboard. The morning notification, nudges, the place for the weather and the evening time are in Settings,
  "Morning and evening".

## Acceptance

- [x] The web board and both phone boards match the canvas side by side, light and dark, with the canvas's own figures
- [x] A person with only Today, and one with nothing yet, sees a full grid without holes
- [x] Every act checks the item's owner and module; another person's id is refused
- [x] Mark paid makes no payment; Approved and Nudge touch only my own applications
- [x] The Vault's score is in no request
