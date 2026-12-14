# 0025 — Flood: the new look on every app

Status: **Building** · 2026-12-14 · ADR-0020 · Canvas: https://claude.ai/artifact/JUd4TycdJ5JYJ8EdG2wi7h (private)

## Goal

Replace Aurora Glass everywhere (web, Windows app, Chrome extension, Android app and widget) with Flood:
clean, compact, small corners, light and dark, each place recognisable by its colour, and the best way to do
the common thing one tap or one key away. Functions stay as they are.

## The system

See ADR-0020 for the rules. Every value lives in `packages/design-tokens/tokens.json`; the mark in
`brand/build.mjs`.

## Navigation

| Width    | Navigation                                                                               | Primary action                                                |
| -------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| < 600    | Bottom bar: Home, Today, Money, current space (Spaces sheet: search + grid, hold to pin) | Contextual button, bottom right, in the screen's colour       |
| 600–1024 | Rail with the same places and the Spaces list                                            | Contextual button                                             |
| ≥ 1024   | Sidebar: search/ask ⌘K, +, Spaces with counts, More, Pinned, account + sync              | Top-bar actions with key hints; ⌘K palette; `C` new; J/K move |

On Home the contextual button opens: Ask Orvyn, Task, Spend, Note to Drop, Scan a bill, Say it.

## Each place: its flood

| Place     | Colour | Hero (big number)                  | Underneath                                    | Primary action |
| --------- | ------ | ---------------------------------- | --------------------------------------------- | -------------- |
| Home      | ink    | what needs you now                 | next event, spend today, IPO deadlines, inbox | the menu above |
| Today     | blue   | tasks left today                   | timeline, overdue, calendar                   | Task           |
| Money     | lime   | spent this month vs budget         | categories, transactions, upcoming            | Spend          |
| IPO       | tomato | open IPOs / days to the next close | applications, allotments, pool rounds         | Apply          |
| Mail      | green  | unread that need a reply           | threads                                       | Compose        |
| Chat      | pink   | unread                             | conversations                                 | New            |
| Drop      | yellow | items this week                    | notes, links, files                           | Drop           |
| Library   | brown  | reading now                        | shelves                                       | Add            |
| Vault     | ink    | items (locked state shows a lock)  | entries                                       | Add            |
| Split     | mint   | you owe / you are owed             | groups, balances                              | Expense        |
| Brief     | orange | today's brief                      | sections                                      | Refresh        |
| Assistant | teal   | —                                  | the conversation                              | Ask            |
| My Day    | sky    | time in use today                  | devices, categories                           | —              |
| My PC     | slate  | online / offline                   | sessions, commands                            | Connect        |

## Feedback

- Toasts: dark with Undo (4 s), progress, red error that stays until fixed, yellow offline.
- In-app push: a card in the module's colour drops over the flood with up to three actions.
- Notification centre: "Needs you" and "Earlier", filter by place.
- Loading: skeletons shaped like the content; the Notch ring spins for anything longer than a moment.
- Android: notifications keep their actions; the home widget shows Today on the blue flood.

## Out of scope

Behaviour changes. API additions only where a hero number needs one (none so far).

## Open questions

- None: the founder approved the direction and asked not to be asked. Choices made while building are noted
  in `tasks.md`.
