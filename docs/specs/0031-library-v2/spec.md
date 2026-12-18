# 0031 — Library v2: find anything, ask anything, never miss a renewal

Status: **Building** · 2026-12-18 · builds on 0004, 0027 (bills), 0028 (Capture), 0030 (Mail) · design ADR-0020
Surfaces: API, web, Android, Chrome extension.
Tasks: [tasks.md](tasks.md)

## Why

The Library reads what you keep (photos, PDFs, notes) and reminds you before things expire. But search is a
substring match over a 6,000-character excerpt, so most of a long PDF is unsearchable; the Assistant only sees
summaries, so "what's my policy number?" fails; Word/Excel files are never read; there are no collections, sort,
pins or bulk actions; one document holds one file (no front + back of an ID); there is no "renewed" flow and no
expired section; "Add to Money" makes a payment dated today instead of a bill on the due date; deleting leaves the
file behind and has no undo; the web page ignores `?doc=`/`?q=` links; on the phone you cannot edit tags or a
note's body.

## A. Reading everything

- Full text is kept, in **chunks** (`library_chunks`: doc, index, text ~1,500 chars, `tsvector`), not a 6,000
  excerpt. PDFs: text layer extracted on the server (`unpdf`); scanned pages/images read by the AI as today
  (its `text` output raised to the whole page set, chunked). Word (`.docx`, `mammoth`), Excel/CSV (`xlsx`, sheets
  as text tables), plain text/markdown read directly. The AI still writes title, category, summary, dates and
  amounts from the first pages + the extracted text.
- **Several files per document** (`files[]`: front/back, all pages of a policy); the phone's **Scan** uses the
  ML Kit document scanner (edges, crop, multiple pages → one PDF).
- Thumbnails: images and the first page of PDFs, made on the server at read time (`sharp`, `unpdf` render),
  stored as a small encrypted file.

## B. Finding and asking

- **Search** on the server with Postgres full text + trigram similarity (typos), ranked: title › tags/collection ›
  summary › body; with filters `category`, `collection`, `expiring`, `has amount`, file type, year. Local search on
  devices stays for offline (titles/summary/tags), now folding accents on the phone too.
- **Ask the Library** (`POST /library/ask`): the question retrieves the best chunks (full text + trigram), the AI
  (`library.ask`) answers **only from them** and cites the documents (`From: Car insurance 2026, page 2`); "I
  couldn't find that" when the chunks don't contain it. Same tool for the Assistant (`find_documents` returns
  chunks with ids) and Capture's ask (0028).
- The web command bar and the phone Capture sheet search documents too.

## C. Organising

- **Collections**: an AI-suggested path at read time (`Bills / Electricity / 2026`, `IDs`, `Car`), editable; the
  person can create, rename and move. The list can be shown **by collection** (default), **recent**, **expiring**,
  or **A–Z**.
- **Pin** (favourites on top), **bulk select** (move, tag, delete).
- **Trash**: delete moves to Trash for 30 days (restore, delete now); purge deletes the files too.

## D. Life of a document

- **Expiring and expired**: `Running out` (next 60 days) and `Expired` sections; a reminder the day after expiry
  (`expired yesterday — renewed?`).
- **Renewed**: on a document, `Renewed` takes the new file(s), keeps the old as a **version** (`library_versions`),
  reads the new one and rolls the expiry forward.
- **Dates** in a document: `Remind me` (Today task) or `Add to calendar`.
- **Amounts**: per amount — `Add as a bill` when it has a due date (0027 `money.bill`, source `library`), else
  `Add as a payment`; state per amount.
- **Share a copy**: a view-only link that expires (1 day / 7 days / 30 days) and can be revoked, with an optional
  PIN; opened on a public page that streams the file (`library_shares`). Views are counted.

## E. Sources

- Mail reader (0030): `Save to Library` on attachments.
- Capture/share sheet (0028): PDFs and files land here.
- Extension: Recall page notes get `Save to Library`; the omnibox and `?doc=`/`?q=` links work.

## F. The screen

- **Web:** header (`N kept`, search, `Add`, `Scan` hidden on desktop, `New note`), drag-and-drop anywhere on the
  page; left column (240 px): views `All · Pinned · Running out · Expired · Trash` and collections tree; main:
  results as a grid of cards with thumbnails (or a list toggle), each with title, collection, expiry badge,
  summary; the **Ask** bar on top answers in a card above results. Detail opens as a right panel: preview
  (thumbnail strip for pages), fields, tags, dates, amounts, versions, share links, Delete (to Trash, with Undo).
- **Phone:** search/ask field on top, view chips, collections as rows with counts, documents as rows with
  thumbnails; detail as a full screen with page swipe; editing tags and a note's body; Scan in the add sheet.
- Keyboard (web): `/` search, `a` ask, `n` new note, `u` upload, `Delete` to Trash.

## Data changes

`library_docs`: `collection text`, `files jsonb` (replaces the single file fields, migrated), `pinned`,
`thumb_file_id`, `trashed_at`, `money` per-amount state (jsonb). New `library_chunks`, `library_versions`,
`library_shares`. Extensions: `pg_trgm`.

## Acceptance

- [ ] AC1 A 30-page fake PDF is searchable by a word on page 27; a typo still finds it.
- [ ] AC2 Ask "what is my policy number?" answers from a fake policy with the source; a question not covered says so.
- [ ] AC3 A `.docx` and an `.xlsx` are read.
- [ ] AC4 Renewed keeps the old version and moves the expiry; Trash restores; purge removes files.
- [ ] AC5 A share link opens the file, expires, and stops after revoke.
- [ ] AC6 Light and dark screenshots of web and phone Library, detail and Ask.
