# ADR-0024: Statements are read on the server, in memory, by rules

- Status: Accepted, amended by ADR-0033 (the AI may name unknown shops) (D-0034-1)
- Date: 2026-12-22
- Related: ADR-0004, ADR-0011, ADR-0021, spec 0034 §7

## Context

People need to bring in PDF, Excel and CSV statements on web and phone. A statement holds the name, address, full account
number and every payment. Indian banks usually lock PDFs with a password. Today only CSV is read, in the browser.

## Options

- Read on the device: most private, but needs a second PDF reader in Dart that must give the same rows, and each new bank
  layout waits for an app release.
- Send it to an AI model: handles any layout, but sends the most personal file there is to a third party, and can make up rows.
- **Read on our server, in memory, by rules, and drop the file.**

## Decision

The third. The file goes over TLS to one endpoint, is read in a worker with limits on size (15 MB), pages, time and memory,
and is dropped when the rows are out. It never touches disk, queue payloads or logs. Its password is used once and is
never stored by the server; keeping it means the Vault, encrypted on the device. The person may keep the file, encrypted as
in ADR-0011.

- PDF: `pdfjs-dist`, text only, scripts off. Excel: `exceljs`, no macros or links. CSV: the existing reader.
- Layouts are data in `packages/money/src/statement`, tested with made-up statements only.
- Account numbers are cut to the last 4 digits before a row is stored.
- The balance proof (opening + rows = closing) decides if a reading can be trusted, not a guess.

## Consequences

- The server sees a statement for some seconds. The import screen says so.
- Works the same on web and phone. Reading needs a connection.
- Old `.xls` files need their own reader, chosen when Excel is built; until then the screen asks to save as `.xlsx`.
- Scanned statements aren't read in the first version.
- Reading on the device stays possible later: the rules are pure functions.
