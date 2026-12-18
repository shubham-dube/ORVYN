# 0028 — Capture v2: say it, snap it, share it — once

Status: **Building** · 2026-12-18 · builds on 0003 (Drop), 0005 (Assistant), 0012 (quick add), 0025 (Capture sheet)
· design ADR-0020
Surfaces: Android (sheet, share sheet, shortcuts, quick-settings tile, widget), web (command bar), Chrome extension
(popup, context menus), Windows companion (quick-add box), API (Drop).
Tasks: [tasks.md](tasks.md)

## Why

There are about nine ways to put something into ORVYN and each understands it differently: the phone's Capture
sheet, the Drop composer, Today's quick add, Home's quick add card, Library's add sheet, the Assistant, the web
command bar, the extension popup and the Windows box. The same words become a task for today in one, an Inbox
task in another, and raw unparsed text in a third. Only the extension and Windows can add a payment directly.
Dropped items always need a second visit to confirm, even when rules understood them. Phone parsing needs the
network; photos and shared files fail offline; voice stops after 30 s without showing words; the share sheet
takes one text or image and jumps to Drop; PDFs dropped are not read; a Drop note stays in Drop.

## The idea

**One capture brain, one sheet, everywhere.** Whatever you type, say, snap or share is routed by the same rules
to what it most likely is: a task, a payment, an event, a note, a link to keep, a question, or something to find.
The sheet shows exactly what will be created **before** you press Add, you can switch it in one tap, it is
created at once with Undo, and the sheet stays ready for the next thing. Files and photos are read in place and
confirmed in place. Drop remains the inbox for what still needs a look.

## A. The router (`packages/capture`)

`routeCapture(text, ctx) → Candidate[]`, ranked, on the device on every surface (TS for web, extension and
Windows; a Dart port on the phone sharing `fixtures/route.json`). `ctx`: now, time zone, the person's features,
categories, accounts, recent captures.

- Candidate kinds: `task` (today-parse), `expense` (parseSpend), `income`, `event` (time + meeting word, or a
  duration), `note`, `link` (a URL; with words → task "Read …" or note), `ask` (a question), `find` (Vault,
  tasks, Library, payments), `go` (navigation commands).
- **Many at once:** lines, or `;`, or ", " between items that each parse as something
  (`milk, eggs; call mom at 5; paid 240 lunch`) → several candidates, previewed as a list, added together.
- **Undated tasks** go to the **Inbox** everywhere (spec 0012 A5), with a one-tap `Today` chip to plan them now.
- When nothing is sure (`looksUnread`), the phone/web may ask the server (`POST /today/parse` with `ai:true`) on
  Add; offline it adds what the rules read.
- Fixtures: ≥ 60 sentences with the expected first candidate(s), shared by TS and Dart.

## B. The sheet (phone) and the bar (web)

Top to bottom:

1. **Field** with live highlighted spans (date, time, amount, category, account, person, repeat).
2. **Becomes** row: kind chips `Task · Payment · Event · Note · Ask` with the router's pick selected; tapping
   another switches the preview.
3. **Preview card**: exactly what will be made — task (title, day chip, time chip, repeat, project, priority),
   payment (amount in `title`, merchant, category chip, account chip, today/time), event (time range, calendar),
   note (goes to Library), ask (the answer streams in place, §E). Several items show as a compact list with
   per-row switch and remove.
4. **Add** (Enter). The item is created immediately, a toast with **Undo**, the field clears and keeps focus
   ("Add another"). A small `Keep open` toggle (remembered) closes the sheet after one add when off.
5. **Empty state**: tiles `Camera · Photo · Scan bill · File · Voice note · Paste`; when the clipboard holds a link
   or an amount, one chip `Paste amazon.in/…` (never reads codes: OTP-like clipboard text is skipped);
   suggestions (one shared list, by time of day); **Just captured** (last 3, each with Undo/open).
6. **Find** results under the field when the words look like a search (Vault titles with unlock, tasks, Library,
   payments), on phone and web.

Web: the command bar (⌘K, `C`) is this sheet in a centred panel; it gains the media tiles, paste/drag of files
anywhere in the app (opens the bar with the file), and voice (browser speech).

## C. Photos, files and bills read in place

- Photo, file, scan bill and shared files create a Drop item and the sheet shows it **in place**: `Reading…`, then
  the proposal card (same editor as Drop) with Confirm. Leaving the sheet is fine: the proposal waits in Drop and a
  notification says `Read your bill: ₹2,340 to Airtel` with **Add** and **Open**.
- **Scan bill** sends a hint (`hint: 'expense'`) so the reader proposes a payment with the receipt attached.
- Drop reads **PDFs** (the Library reader) and text-like files; others become a Library file proposal.
- A confirmed **note** becomes a Library note (as the Assistant's `save_note`), not a Drop item.
- **Auto-file:** typed or spoken text that the rules read with certainty is created directly (not a Drop item).
- **Offline:** photos and files are kept on the device in an upload queue and sent when back online; the sheet
  shows `Saved, will read when online`.

## D. Voice

- **Hold the +** (phone) or the mic: live words while speaking (partial results), the device language (not a fixed
  `en_IN`), up to 60 s, stops after 2 s of silence; the words land in the field and route like typing.
- **Voice note** tile: records audio (the existing recorder) as a Drop item kept with its transcript from the
  device recogniser when available.

## E. Ask in place

A question is answered **inside the sheet** (`POST /assistant/ask`, the existing endpoint; streamed when the
endpoint supports it, otherwise a short wait state), with proposals confirmable in place and **Open in Assistant**
to continue the thread. The Assistant screen gains the mic.

## F. Everywhere

- **Android share sheet:** one or many items, any type (`text/*`, `image/*`, `application/pdf`, other files);
  opens a **Share to ORVYN** sheet with a preview, the router's pick (`Auto · Task · Payment · Library · Drop`) and
  a note field; queued offline; no forced jump to Drop.
- **Android:** app shortcuts `Capture`, `Scan a bill`, `Voice`; a Quick Settings tile `Capture`; the Today
  widget's + opens Capture.
- **Home's quick add card** and **Today's quick add** use the router (same chips and rules, Undo).
- **Extension popup and context menus** and the **Windows box** use `routeCapture` (Windows bundles it into
  `understood.js`), so a payment, event or note can be added from both.

## G. Fixes

- Mobile `dropVoice` uses a valid source (`orb`); mobile Drop confirm sets `timeZone`.
- Capture's Enter always adds the previewed item (no "last item if Task" rule).
- One suggestions list shared by Capture and Assistant.

## Data changes

- `DropItemFields`: `hint?: 'task' | 'expense' | 'event' | 'note'`; source enum unchanged (`orb` used).
- Drop proposal kind `file` (keep in Library) added; `note` confirm writes `library.doc`.
- Notification type `drop.proposed` (with Add / Open).

## Acceptance

- [ ] AC1 Route fixtures pass in TS and Dart; the same sentence previews the same kind on phone, web, extension and
      Windows.
- [ ] AC2 `milk, eggs; call mom at 5; paid 240 lunch` adds `milk` and `eggs` as Inbox tasks, a task at 17:00
      today, and a ₹240 Food payment, with one Undo for all.
- [ ] AC3 A photo of a fake bill taken offline is read once online and offered as a payment with the receipt.
- [ ] AC4 A shared PDF becomes a Library document proposal; several shared photos become several Drop items.
- [ ] AC5 A question typed in Capture is answered in the sheet.
- [ ] AC6 Light and dark screenshots of the sheet (empty, typing, several items, reading a photo, answer) on phone
      and web.

## Out of scope

Server-side speech-to-text, capturing from other apps' screens, iPhone share extension.
