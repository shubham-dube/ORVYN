# ADR-0026: Money with people is one ledger, owned by Money

- Status: Accepted (spec 0035 approved)
- Date: 2026-12-24
- Related: ADR-0023, spec 0034 §1, spec 0035 §3–§4

## Context

Money given to friends and family to apply for IPOs, money they return, money someone gave me to apply for them: today
it lives only in IPO's own journal (`ipo_ledger`), so Money's "In hand" can't see it and the same person can't carry a
balance outside IPO. The founder wants one figure per person, the same in IPO and in Money, and the bank messages that
move it read automatically.

## Options

- Keep it in IPO and let Money read IPO's tables: Money would reach into another module's tables (forbidden) and the
  devices, which are local-first, would have nothing to show offline.
- Move IPO's journal into Money and delete it: IPO's journal also carries sources, card fees and kinds that Money has
  no use for; a one-shot move of every row is risky.
- **A Money ledger of people and entries, synced like the rest of Money. IPO keeps its journal and mirrors every
  movement with a person (and each sale's gain or loss) into it through Money's service, rebuilt from the journal
  after every change.**

## Decision

The third.

- `money_people` and `money_people_entries` belong to Money and sync to the devices (`money.person`,
  `money.person_entry`). A balance is the sum of a person's entries; it is never stored or typed.
- Plus means they hold mine; minus means they gave back, or I hold theirs. "On behalf of" is `forPersonId`; "paid by"
  is a note and never changes my money.
- IPO-written entries carry `tag = 'ipo'` and `ipoEntryId`; only the server writes or removes them. The mirror is
  recomputed from IPO's journal for the owner after every IPO change and once at start-up, so nothing drifts.
- A bank payment to or from someone who looks like a person is **asked about**, never filed silently (rule 4). "Always
  for this person" makes a rule that files the next one with an Undo.

## Consequences

- Money's In hand gains "With people" and "I hold for others"; IPO's partner positions start from the same entries.
- Two writers of one table: the server for IPO, the devices for everything else; the sync layer refuses a device
  writing an IPO entry.
- Tests hold AC1 (balance = sum, same in both places, on-behalf chains settle to zero) and owner scoping.
