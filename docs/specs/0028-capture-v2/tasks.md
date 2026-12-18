# 0028 — tasks

- [x] R1 `packages/capture`: `routeCapture`, multi-item split, suggestions list, fixtures (≥ 60), tests.
- [x] S1 API: Drop `hint`, PDF/text reading via the Library reader, `file` proposal, note → Library, `drop.proposed`
      notification with Add/Open; tests.
- [ ] W1 Web: command bar as the Capture sheet (Becomes row, preview, multi-item, Undo, keep open, media tiles,
      paste/drag anywhere, voice, find results, ask in place).
- [ ] A1 Android: Dart port of the router; Capture sheet v2; in-place reading; offline upload queue; voice with live
      words; Home/Today quick add on the router; fixes (G).
- [ ] A2 Android: share sheet v2 (multiple, any type, Share to ORVYN sheet), app shortcuts, Quick Settings tile,
      widget + → Capture.
- [ ] E1 Extension popup + context menus on the router. D1 Windows box on the router.
- [ ] Q1 Visual pass, phone and web, light and dark.

## Choices made while building

- **R1 router shape.** `routeCapture(text, ctx)` returns `{ items: [{ text, candidates }] }`; each candidate has a
  `score` (0–1) and the list is sorted by it, so the first is the pick and the rest feed the Becomes chips. Features
  gate kinds: task/event need `today`, expense/income `money`, note `library`, ask `assistant`; `find` is always
  offered (Vault titles are searched on the device); `go` follows each command's feature.
- **Money vs. time.** A number the task reader used as a time ("call mom at 5", "dinner with Riya at 8") is never a
  payment unless a money word says so; a to-do verb ("pay rent on the 1st") is a task. Same cues as Drop's rules.
- **Events.** A time plus a meeting word, or a time plus a duration ("standup 10am for 30m"), is an event first;
  any other timed task still offers Event as an alternative (1 h by default).
- **Links.** A URL (bare domains too) is a `link` with `suggested: 'task'` when the words start with read/watch/buy…
  or carry a date, else `'note'`; a "Read …" task and a note are the alternatives.
- **Explicit prefixes** `note:`, `idea:`, `task:`, `todo:`, `ask:`, `find:` force the kind.
- **Splitting** (rules in `split.ts`): lines, `;`, and `, ` only when every piece stands alone (own date/time, money
  word, or to-do verb) or every piece is a 1–2-word list entry with no dates; text over 280 chars (or a line over 120) is never split; text with `?`, a link or a prefix is never split on commas.
- **Accounts.** The router also picks the account named in the words (`card 1234`, the bank's name, `cash`) — only
  when exactly one account matches.
- **Suggestions.** `CAPTURE_SUGGESTIONS(now, timeZone?, features?)`: four per time of day (morning 5–12, afternoon
  12–17, evening 17–22, night), each routing to its own kind (tested).
- **S1 hint.** `drop_items.hint` (migration `0034_drop_hint`). The rules read the hinted kind first without the usual
  cues (`call 500 plumber` + expense → ₹500); `note` is taken as a note at any length; `event` without a time goes
  to the model. The model's prompt says "The person said this is …", and for a hinted photo/file "a bill or receipt
  they scanned".
- **Files.** One helper (`files/file-parts.ts`) turns a file into model parts for both Library and Drop; Library keeps
  `text/plain` only, Drop reads any text-like type (`text/*`, JSON, XML, YAML). A `file`-kind item the model can't
  read (zip, Office, audio without words) becomes a `file` proposal with no AI spent; voice items still go to the
  model with their transcript. `file` is offered only with Library.
- **Confirming on the server.** `DropService.add(ownerId, itemId)` makes the proposal through the Assistant's
  `apply()` (now public, with `{ id, extra }`): the created object's id is a UUIDv5 of the item id, so repeats land
  on the same object. A `file` becomes a `library.doc` (status `new`, then Library reads it). Expenses from a photo or
  file keep the receipt (`source: 'receipt'`, `receiptFileId`, `dropItemId`).
- **Note confirm.** Devices confirm a note or file with `status: 'done'` and no `resultRef` (today they send `kept`
  for notes — W1/A1 switch that); the server then files it in Library (the correction if any) and writes
  `resultRef: 'library.doc:<id>'`. Without Library the item gets a plain `problem`.
- **`drop.proposed`.** Sent one minute after a photo/file is read if the item is still `proposed` (a delayed `nudge`
  job — the person reading it in the sheet never gets it); one per item (`drop:proposed:<id>`); actions `add`
  (`Keep` for a file) and `open` (`/drop?item=<id>`). Looking at the item on any device clears it.
