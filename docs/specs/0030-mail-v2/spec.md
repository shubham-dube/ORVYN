# 0030 — Mail v2: read, decide, reply — without leaving ORVYN

Status: **Building** · 2026-12-18 · builds on 0008, 0017 B (smart inbox), 0027 (bank mails, bills), 0029 (Home)
· design ADR-0020
Surfaces: API (inbox, calendar/Google, connections), web, Android, Chrome extension.
Tasks: [tasks.md](tasks.md)

## Why

The smart inbox triages well but stops there. Mail is read-only everywhere: no reading the mail itself, no reply,
archive, mark read, search, unsubscribe or snooze; tapping a row leaves ORVYN. The AI's suggested action (`reply`,
`pay`, `track`, `calendar`) and its `why` are stored and never shown. There is no settings screen. And there are
bugs: with more than 25 unread mails the older ones vanish as if read; links to a second Google account open the
first; Gmail reads only the Primary tab while IMAP reads everything; `GET /inbox` can run a full IMAP + AI refresh
inside the request; a load error shows "Connect your mailboxes"; Done has no undo; bank alerts sit in Important
with no link to the payment Money already recorded.

## A. Reading (fixes first)

- **Which mail:** Gmail reads the whole inbox (`in:inbox newer_than:7d`, every tab, read or unread); the tab
  becomes a signal for triage (Promotions/Social lean to Everything else). IMAP unchanged (INBOX, 7 days).
- **Unread state is real:** each refresh lists unread **ids** (cheap: Gmail ids list up to 500; IMAP `SEARCH
  UNSEEN`) and fetches metadata only for new ids; an item becomes `seen` only when its id is no longer unread.
  Fixes the 25-limit bug. Gmail uses `historyId` to skip unchanged boxes.
- **No refresh inside reads:** `GET /inbox` and `/inbox/counts` read the database only; the 15-min job (and
  **Check now**) refresh. Mailbox state (unread counts, problems, `refreshedAt`) is stored, not in memory.
  The view shows `Updated 4 min ago`.
- **Links:** Gmail links carry `authuser=<account email>`; IMAP links open the provider's search for the
  Message-ID where the provider supports it, else webmail.
- **Errors** show as errors (`Couldn't reach ORVYN — Try again`), not as "no mailboxes".

## B. The reader

Open any mail inside ORVYN: the **thread**, fetched on demand from the mailbox and **not stored** (kept in memory
for 10 min), with sender, to/cc, time, attachments (name, size; download streams through the API on tap).

- Web: HTML is sanitised on the server (scripts, forms, event handlers, remote fonts removed) and shown in a
  sandboxed frame; **remote images are blocked** until `Show images` (per sender: always).
- Phone: the text version with links and quoted parts collapsed; `Show original` renders the sanitised HTML in a
  web view with images blocked the same way.
- Above the message: the AI line (summary + `why`), and **smart actions** from the triage `action`:
  `Pay → Add to Money as a bill` (0027 C), `Track → tracking card` (carrier + number + link, rules), `Calendar → Add
  event` (proposal sheet), `Reply → Draft a reply`, `Task → Make a task`.

## C. Acting

**Allow actions** — a per-account upgrade the person turns on (Gmail: adds `gmail.modify` and `gmail.send` through
the existing consent flow with `include_granted_scopes`; IMAP: the same app password, mailbox opened read-write,
SMTP for sending with presets for Zoho, Outlook, Yahoo, iCloud, custom). Without it everything stays read-only and
the action buttons say what they need.

With actions allowed:

- **Mark read** when opened (setting, on by default), **Mark unread**.
- **Done** = archive in the mailbox (setting: archive, or only mark done in ORVYN). **Trash**.
- **Snooze** until a time (later today, tonight, tomorrow morning, next week, pick): archived (Gmail: plus an
  `ORVYN/Snoozed` label) and brought back to the inbox + ORVYN's list at the time, with a ping.
- **Reply / reply all / forward:** a composer with To/Cc, subject, body. **Draft a reply** asks the AI (the
  `ai` module, task `mail.draft`) for three one-line options and one full draft from the thread's text; the person
  edits and presses Send — nothing is ever sent without that press (AGENTS rule 4). **Undo send** for 10 s.
- **Unsubscribe:** from `List-Unsubscribe` (one-click POST per RFC 8058 when offered, else the link/mailto) — one
  tap, then the sender is muted in ORVYN.
- **Bulk:** select rows → Done, Read, Snooze, Mute sender.
- **Undo** (toast, 6 s) for Done, Trash, Snooze, Mute.

## D. Clean up (new)

A **Clean up** view: senders grouped by volume in the last 30 days of what ORVYN has seen (newsletters,
promotions, social, updates), each with count, last mail, open rate (from read state), and **Unsubscribe**,
**Mute**, **Archive all from them**. Top line: `12 senders sent 214 mails you never opened`.

## E. Search

`Search all mail` across every mailbox: Gmail `q` and IMAP `SEARCH TEXT`, results merged by date, opened in the
reader. Operators passed through for Gmail (`from:`, `has:attachment`); plain words for IMAP.

## F. The screen

- **Web (≥1024 px): three panes.** Left (220 px): mailboxes with counts, then views `Important · Updates ·
  Everything else · Snoozed · Done today · Clean up`, category filters as chips. Middle: the list (rows: sender
  avatar tile, name, time, **summary** as the main line, category/amount/due chips; actions on hover only: Done,
  Snooze, more). Right: the reader. Keyboard: `j/k` move, `o`/Enter open, `e` done, `#` trash, `s` snooze,
  `r` reply, `a` reply all, `f` forward, `x` select, `/` search, `u` back to list, `Shift+I`/`Shift+U` read/unread.
- **Phone:** list → reader screen. Swipe right = Done (with Undo), swipe left = Snooze sheet. Long-press =
  select. Header: search, Check now, settings. Catch-up card on top, time-aware (`Since 9:40 pm: …`).
- **Ordering:** Important by urgency (due dates first, security, needs-reply, then score); pins expire after
  7 days unless renewed.
- **Bank alerts** that Money recorded (0027) show `Recorded in Money · ₹412` with a link and sit in Updates.
- **Settings → Mail** (web sheet, phone screen): pings on/off, per-category pings, max per day, quiet senders
  (VIP/muted lists), mark read on open, Done archives, per-mailbox include/exclude, Allow actions per account.
- **Extension:** a **Mail** tab: Important list with Done, Open in ORVYN, and the reader for short mails.

## Privacy and rules

- Bodies are fetched on demand, never stored, never logged (D-0017-2 unchanged for storage).
- The AI reads a thread only for triage (as today) and when the person taps **Draft a reply** (D-0030-2).
- Sending, archiving, trashing and unsubscribing happen only on the person's press.

## Data changes

- `inbox_items`: `thread_id`, `labels text[]`, `snoozed_until`, `money_tx_id`, `unsubscribe` (json: url/mailto/
  one-click), `pinned_at`.
- `inbox_boxes` (stored mailbox state: owner, connection id, unread, problem, refreshed_at, history_id).
- `InboxSettings` gains `categories` (ping on/off per category), `markReadOnOpen`, `doneArchives`, `exclude[]`.
- Connections: `meta.smtp` for IMAP; Google accounts expose `canRead/canModify/canSend` (a capability helper —
  `modify` implies read).
- Endpoints: `GET /inbox/items/:id/thread`, `GET /inbox/items/:id/attachments/:aid`, `POST /inbox/items/:id/act`
  gains `read|unread|archive|trash|snooze|unsubscribe`, `POST /inbox/bulk`, `POST /inbox/items/:id/draft`,
  `POST /inbox/send` (reply/forward/new), `GET /inbox/search?q=`, `GET /inbox/cleanup`.

## Acceptance

- [ ] AC1 With 40 unread fake mails, all 40 stay listed until read in the fake mailbox.
- [ ] AC2 Opening a mail shows the thread; nothing of the body is stored in the database.
- [ ] AC3 With actions allowed (fake Gmail + fake IMAP/SMTP): read, archive, snooze and its return, trash,
      unsubscribe one-click, reply with an AI draft edited before Send; without the upgrade the actions are offered
      as `Allow actions`.
- [ ] AC4 Search returns merged results from two fake mailboxes.
- [ ] AC5 A bank alert recorded by Money shows the link and sits in Updates.
- [ ] AC6 Light and dark screenshots: web three panes with reader, phone list and reader, Clean up, settings.

## Out of scope

Composing new mail from scratch outside reply/forward (kept for later), shared mailboxes, push (Gmail watch) —
polling stays.
