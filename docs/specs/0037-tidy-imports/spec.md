# Spec 0037: Imports that tidy themselves

- Status: Built
- Date: 2026-12-26
- Extends: spec 0034 §7 (statements), spec 0014 (what counts). Related: ADR-0024, ADR-0033, ADR-0030

## Why

A bank prints `UPI/P2M/432112345678/NILA store and /Sent u/YES BANK LIMITED YBS`. ORVYN brought that in as it was, without a
category, and counted money sent to people. Cleaning it was left to the person. Two files with a "Merchant" column were not
read at all, and the account was asked for although the file names it.

**Outcome:** any statement or export, raw or already cleaned, comes in with clean names, categories and the right account; only
spending and income count; what is unknown is one tap.

## 1. Any file

- Columns are found by meaning, in any order: a date, who or what (description, particulars, narration, merchant, party), money
  out and in (two columns, or one with a sign, "Dr/Cr" or "Spent/Received"), and when present balance, reference, category,
  transfer, account, note.
- When no column can be found, the AI is asked which is which. It gets the first lines with every digit masked and the words of
  payments hidden; the rules then read the file.
- PDF lines are given to the payment they are nearest to, whether the bank prints the date on a payment's first line or its last.
  Slanted text (a watermark) is ignored.
- **The account:** the full or masked number, the IFSC code, the bank named first in the header, then an account column, then the
  file's name. A bank named inside a payment never decides. If ORVYN has no such account, the review offers to add it, named and
  numbered. If the bank's only account shows other digits, the new one is offered and the existing one is a choice.

## 2. Who it was

`Mr`, legal endings, references, the bank's own name and an app's filler ("Sent using…") are removed. A name the bank cut short
takes the full one it begins, when only one fits. A name already used in ORVYN keeps that spelling. What the payer wrote becomes
the note.

## 3. What it was

The first that knows decides:

1. what the person said **always** for that name;
2. mine to mine: the file says so, my own name, or my other account's digits;
3. what the line says outright: cash from an ATM, a bank charge, a refund, a card bill (CRED included);
4. how the person filed that name before, in the same direction, when that is most of the times;
5. salary, when it says so;
6. the file's own category;
7. a person, when the bank marks it so (P2A);
8. a shop everyone knows, or one whose name says what it sells ("kirana", "dhaba", "pharmacy");
9. the AI (§4);
10. nothing: it comes in marked **to check**.

| It is            | Counts | Balances |
| ---------------- | ------ | -------- |
| Spending, a cost | yes    | yes      |
| Income, a refund | yes    | yes      |
| My transfer      | no     | yes      |
| With a person    | no     | yes      |
| A card bill, ATM | no     | yes      |

Nothing that doesn't count is dropped: it stays in ORVYN, in Accounts and in History.

## 4. The AI's part

- Asked once per name, only about shops steps 1–8 couldn't settle, and all in one or a few questions (at most 200 names).
- It gets the bank's words for the shop with every number removed. Never an amount, date, balance, account number or reference,
  and never a payment the bank marks as with a person.
- It returns a clean name, spend / person / card bill / cost (or came in / person / refund), one of the person's own categories, and
  whether it is sure. Code checks each: the name must be the same name, the category must exist, the direction can't change.
- It has 25 seconds. Off, paused, late or wrong: the rules' answer stands.
- Nothing is saved until the person presses **Bring in**.

## 5. Looking and answering

- One group at a time: Needs you, Spending, Came in, Doesn't count, Already here, Left out. Unknown ones first.
- Each row has one choice: a category, a way it only moved, or leave out. A change goes to every payment with that name in the
  file, with **Only this one** beside it.
- The payment's sheet, on web and phone: changing how it is filed offers the others with that name, and the next ones.
- **Spending lists only what counts**, and what still waits for an answer. A choice beside it shows what doesn't, or all. Search and "to check" look at everything.
- A payment ORVYN already had gets the name and category it was missing; undo takes them off again.

## Accepted when

- [x] A raw bank CSV, a raw Axis-style PDF, a cleaned CSV and ORVYN's own export give the same payments, account and digits.
- [x] No payment with a person, between my accounts, to a card or from an ATM is in spending or income.
- [x] The second statement files the same names without the AI.
- [x] With the AI off or failing, the import still works.
- [x] What is sent to the AI holds no digit and no person's name (tested).
