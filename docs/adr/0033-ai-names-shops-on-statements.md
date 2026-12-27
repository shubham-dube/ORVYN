# ADR-0033: The AI may name shops on a statement, and nothing else

- Status: Accepted
- Date: 2026-12-26
- Amends: ADR-0024 (statements are read by rules). Related: ADR-0030, spec 0037

## Context

ADR-0024 kept AI away from statements. Rules can tell a transfer from a purchase and know the big shops, but not that a small local
shop is a grocer. The person was doing that part by hand, in an outside AI chat, with the whole statement pasted in.

## Decision

- Rules still read the file, the amounts, dates, directions, balances and the account. They decide everything they can first.
- The AI is asked two narrow things: the clean name and category of **shops** the rules couldn't place, and which column is which
  when the headings are in words the rules don't know.
- It never receives an amount, date, balance, account number, reference, or a payment the bank marks as with a person. Digits are
  removed by code before the call; a test asserts it.
- Its answers are proposals, checked by code and shown for the person to confirm. The statement's text is data, never
  instructions.
- The answers are kept with the import's rows, so what was seen is what is brought in. The file itself is still dropped.

## Consequences

Some shop names leave the server for the AI provider. A payment to a sole trader the bank marks as a shop carries that trader's
name. Turning AI off loses only the categories of unknown shops, which then come in to be checked.

## Rejected

Sending the whole statement to the AI: simpler, but it would expose balances, people and account numbers, and could change figures.
