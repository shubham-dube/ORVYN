# ADR-0029: The IPO Book: one table from the Pool; Excel import is a preview that never overwrites

- Status: Accepted (spec 0035 approved)
- Date: 2026-12-24
- Related: ADR-0013, ADR-0024, ADR-0026, spec 0035 §10, §11

## Context

People run their IPO pooling in an Excel sheet: IPO, person, lots, allotted, sold at, gain, their share, settled. The
Book replaces that sheet, so it must show the same columns from ORVYN's own records, bring an existing sheet in, and
give it back as Excel. A sheet is somebody's own private records with partner names in it; a wrong import would mix
history with live balances.

## Decision

- **The Book is computed, not stored.** One row per partner application that was applied for (applied, mandate,
  allotted, not allotted, sold, settled), from `ipo_applications`, rounds and issues. Gain and their share come from
  the same `outcome` the rounds use. A round's costs (fees and its part of card cash) are split evenly over its applied
  rows, so the rows add up to the round. My own application is a row too ("Me", added after
  v0.2.23): its figures live on my decision (`ipo_decisions`: lots, allotted lots, sale), with lots and allotment
  filled from the bank block and the registrar check when I haven't typed them; it has no share, and it counts in the
  even split of the IPO's costs.
- **Import is a preview first (rule 4).**
  - The file is read in memory with exceljs (as statements are, ADR-0024); only the parsed rows are kept, in
    `ipo_book_imports` (owner-scoped), until confirmed or discarded.
  - Columns are mapped by their headers first (the Book's own export headers and common names). Only if IPO or
    person is still unmapped is the `ai` module asked (`ipo.book.map`), and it sees the **headers and each column's
    shape** (number, date, text, yes/no), never the cells: no partner names reach the AI.
  - The person can change the mapping; the preview is made again.
  - Each row shows its IPO and person, found or new, and what confirming would do: Add, Already in the Book, or Skip
    with the reason. Nothing is written before **Confirm**.
  - Confirm never overwrites. A row whose IPO and person already have an application is left alone, even if its
    figures differ (it says so). New people are added as Quiet partners; unknown IPOs are added as listed IPOs that only
    their owner sees (`private_owner_id`), so text from one person's sheet never reaches another's desk. Imported rows land settled (or sold, when not marked settled) and write nothing to the ledger, so balances
    with people don't change.
  - A gain typed in the sheet is kept on the application (`imported_gain_minor`) and used only when there is no sold
    price to compute it from.
- **Export** writes the same columns (with Price and Lot size, so an IPO the Book doesn't know comes back exactly).
  Importing an export finds every row already in the Book: export round-trips.
- **The partner's link** gains Yes, Can't and Applying myself while bidding is open: Yes → Will apply, Can't →
  declined, Applying myself → a new status `on_own` (out of this round, not counted as missed). They can change it
  until they've applied. Each answer pings me. The link still shows only that partner's own items.

## Consequences

- No second copy of history to drift: the Book always equals the rounds.
- Imported history can be read but not mixed into who-holds-what; ledger entries stay for real money movements.
- The AI sees column names, not people.
