# 0035 — IPO v3: people, money and allotments, without the chasing

Status: **Shipped** (steps 1–6, v0.2.18–v0.2.23) · replaces 0010 part B, 0016 part A and 0018 where they differ · builds on 0034 (Money v3)
Surfaces: web, Android. Design: the "ORVYN IPO redesign" canvas. All names, PANs and amounts here are invented.

## Why

I apply to IPOs through friends' and family's accounts. Today it takes four places and a lot of chasing:

| What hurts                                                                  | What fixes it                                   |
| --------------------------------------------------------------------------- | ----------------------------------------------- |
| Asking each partner, not knowing who is ready, who applies on their own     | People with a **way of working**; one Ask       |
| Checking allotment PAN by PAN on registrar sites                            | **Allotment checks** for everyone at once       |
| Who holds how much of my money; sending ₹15,000 again and again             | **Money with people**, in Money, read from SMS  |
| Money someone gave me to apply for them; my brother paying from his account | **On behalf of** and **paid by** on each entry  |
| Card cash taken for IPOs: is it a cost or a debt?                           | Cash from a card **for IPOs**: both, kept apart |
| Is this IPO worth card cash, and how much this month?                       | **Estimate** and **Plan the month**             |
| An Excel sheet of who got what and what it made                             | The **Book**                                    |
| No live subscription; GMP stops; no research                                | More sources, and **Research** from the RHP     |
| Nothing says that I applied myself, or that money is blocked                | **My application** read from bank SMS           |

## 1. Words

- **Person**: anyone in IPO: name, phone, PAN, application numbers per IPO, UPI, relation. One person can be:
  - a **partner** (applies for me),
  - **checked only** (family whose allotment I check),
  - a **backer** (gives me money to apply for them).
- **Way of working**, per partner:
  - **Ready**: just tell them;
  - **Ask first**;
  - **Quiet**: rarely replies, kept at the bottom, never asked automatically;
  - **Archived**: hidden.
- **Round**: one IPO and the people in it. **Me** is always a row.
- **Application**: one person in one round, moving through
  To ask → Asked → Will apply → Money ok → Applied → Allotted / Not → Sold → Settled.
  Off the path: Can't, Applying themselves, No reply, Missed. The 0018 statuses and history stay.
- **Money with people**: what each person holds of mine (+) or I hold of theirs (−). It is Money's, not IPO's (§3).

## 2. The journeys

1. **An IPO opens.** The Desk card shows the estimate and the verdict. One tap: **Plan it**.
2. **Plan it.** The round fills itself:
   - Ready partners → Will apply.
   - Ask-first partners → To ask.
   - Quiet partners are left out unless added.
   - Each row says what to send: "holds ₹15,000, nothing to send" or "send ₹15,000".
3. **Ask and tell.** One button opens a WhatsApp queue in my words (0018 templates):
   - Ready partners get **Apply now**.
   - The others get **Ask**, with their link.
   - On the link they answer **Yes**, **Can't**, or **Applying myself** (they're out, no chasing).
4. **Send money.** **Send ₹15,000** opens the UPI app with the amount and their UPI ID. The bank SMS that follows is
   matched (§4) and the row moves to Money ok.
5. **Apply.**
   - Partners tap **Applied** on their link, or I set it.
   - My own application is seen from my bank's ASBA/mandate SMS (§6).
   - The last-day nudge and the closing summary stay (0018).
6. **Allotment day.**
   - ORVYN checks every PAN and application number at the registrar (§5).
   - "Nexa: 3 of 9 got it: Ravi, Priya, Me."
   - Anything it couldn't check waits in Needs you.
7. **Listing and selling.**
   - Sold at ₹… (listing price suggested).
   - The profit, their share by their rule, and what comes back.
8. **Settle.**
   - Money coming back is read from SMS and confirmed in one tap.
   - Or it stays with them for the next IPO (it's still mine, on their row).
9. **Month end.** The Book shows every IPO, person, allotment, sale and profit, and where the profit went.

## 3. Money with people, in Money (ADR-0026)

- **One ledger, owned by Money.** It is the Owe feature postponed in 0034, built now and general (not only IPO).
  - An entry has: person, amount ±, date, tag (`ipo` + round, or none), note, paid by, Money transaction link.
  - A balance is the sum of its entries; it is never typed.
  - IPO writes entries through Money's service. IPO keeps its own journal (`ipo_ledger`: sources, card fees, kinds),
    and every movement in it with a person is mirrored as a Money entry (`ipoEntryId` points back), as is each sold
    application's gain or loss. The mirror is rebuilt from the journal after every change, so the two never drift;
    devices can't write or remove an IPO entry. Each IPO partner is a Money person (`ipo_partners.person_id`).
  - Entries and people are synced to the devices like the rest of Money (`money.person`, `money.person_entry`).
- **Paid by** is a note: "Bhai sent it from his account". The money is still mine, so My money does not change.
- **On behalf of** (the indirect case):
  - Neha gives me ₹15,000 to apply for her: Neha −15,000 (I hold hers).
  - I send it to Ravi: Ravi +15,000.
  - The application is marked **for Neha**: her profit and her money come back to her.
  - ORVYN shows the chain ("Neha's ₹15,000 is with Ravi") and offers **Settle directly**: Ravi pays Neha, one tap
    closes both.
- **In Money:**
  - **With people** is a line under My money: what people hold of mine.
  - **I hold for others** is a line under what I owe.
  - A person can be marked **not sure** (a Quiet partner, say); their part then moves to "After what's coming".

  ```
  In hand = My money + With people (sure) + Stable debt − On cards − I hold for others
  ```

- **Quick amounts:** ₹15,000 is the default and is learnt per person. Send and Received are one tap each.

## 4. SMS and UPI matching (automation)

- Money already reads bank SMS. A UPI sent or received now also matches a person, by:
  - UPI ID, then phone, then name (AI for short or garbled names, like "RAVI K", "R KUMAR").
  - The AI is asked only when nothing else matched, the payee reads like a person's name (no shop or company
    word), no category rule covers it, and some people are loosely close. It sees only the printed payee and
    those people's names and nicknames: no UPI IDs, phones or amounts. Only a sure pick counts, and it is
    still asked ("… A guess from the name."). A Yes teaches the name, so the next one needs no AI.
- A match is asked, never filed silently:
  - "Received ₹15,000 from RAVI K: Ravi returned IPO money?" **Yes** · **Someone else** · **Not IPO**.
  - **Always for Ravi** makes it my rule: later matches file with an Undo toast.
- An outgoing match asks which round it's for, or **keep with them**.

## 5. Allotment checks (ADR-0027)

- **Adapters per registrar:**
  - KFin, MUFG Intime (Link Intime), Bigshare, Skyline, Purva and Maashitla, plus BSE's status API for any issue
    listed there (Cameo goes to BSE).
  - Each speaks to the endpoint the registrar's own status page calls, and takes a PAN or an application number.
  - The registrar comes from the IPO's details; it is asked first, then BSE.
- **When:**
  - From the allotment date at 18:00, then every 2 hours until all are known (7 days at most). **Check now** on the
    round asks at once.
  - Requests are spaced out (about 1 a second).
- **Captcha:** may be solved automatically (the founder, 2026-12-24; this replaced "never solved by machine").
  - Today none of these registrars checks a captcha on its server, so there is nothing to solve.
  - If a registrar's form starts asking for one, ORVYN shows its picture and the person types the letters: one person
    after another, no visit to the registrar's page (§12, Allotment). Nothing solves it by machine yet.
  - A page ORVYN can't read (a new layout) shows **needs you** on that person, with the registrar's page.
  - My own demat's CDSL/NSDL credit SMS confirms mine too.
- **Results:** found → Allotted (lots = shares ÷ lot size) or Not allotted, marked as ORVYN's; "no record for this
  PAN" changes nothing and says so. One push per round: "2 of 5 allotted".
- **No PAN and no application number:** the row says so, with **Add PAN**. **Ask them** sends the Allotment template.
- **PAN storage:**
  - PANs are kept encrypted at rest (ADR-0011's envelope keys) and shown masked (ABCDE····F).
  - They never reach logs or the AI.
  - A person can be set **keep PAN in Vault only**: no automatic checks for them.

## 6. My application and blocked money

- Bank SMS for an ASBA block or UPI mandate ("₹14,964 blocked for IPO") becomes **My application** in that round,
  and **Blocked for IPO** on that account in Money.
  - Blocked money is still My money, but not free; Money shows it.
- An unblock SMS releases it (Not allotted). A debit plus the demat credit means Allotted.
- Without an SMS, **I applied** on the IPO card does the same by hand.

## 7. Cash from a card for IPOs

- **Cash from card** (0034 §5) gains a purpose: **For IPOs**.
- **The cost** (charge + GST) is a cost of that month's IPOs.
  - It is split over the rounds by the money sent while it was out.
  - It shows in each round's profit and in the Book.
- **The cash itself** is card debt, like any other, and counts in On cards until paid.
- **Idle IPO cash:** money taken for IPOs and not sent within 3 days → "₹30,000 is idle. Pay it back and save
  ₹600?"

## 8. Decide: estimate, research, plan

- **Sources (ADR-0028).** Each figure keeps its source and time.
  - **Calendar and GMP:** IPO Guru (free plan: 300 calls a day now) and Investorgain as the second GMP source. The
    median is shown, and sources that disagree by more than 5% of the price are flagged. GMP is kept after it stops updating (it's history, not a hole).
  - **Live subscription:** NSE's own bid pages, on the desk's 30-minute tick while bidding, by category. A paid feed
    is the fallback.
  - **Documents:** the RHP and the abridged prospectus from SEBI's public issues page; the registrar, RHP and
    anchors from NSE's issue page.
  - **News:** Google News headlines (RSS), read as data. The market's last 5 days: the Nifty from Yahoo.
- **Research (AI, through the `ai` module), once per IPO, refreshed on the day it closes.** It reads the RHP and the
  news and writes one card:
  - what the company does;
  - 3 years of revenue and profit;
  - price to earnings against the peers the RHP lists;
  - fresh issue vs offer for sale;
  - anchors;
  - the top 3 risks.
    Every line links its page or article. It is advice to read, never an action (rule 4).
- **Estimated listing gain** = GMP now, adjusted by subscription (QIB and retail) and the market's last 5 days,
  fitted to ORVYN's own past IPOs (once there are 12; until then 90% of the GMP, and it says so). It is frozen at
  listing so its error can be measured. It shows a range and how close past estimates were ("last 20: within ±6%").
- **Worth it?** For N accounts:
  - expected allotments (0010 model) × lot × estimated gain;
  - minus the card cash cost, partners' shares and sale costs;
  - gives expected profit. Verdict: Apply with all · Apply with Ready only · Skip.
- **Plan the month.**
  - Every IPO this month on one timeline. Money comes back after allotment, so it can be reused.
  - ORVYN finds the **peak** money needed.
  - Against what people already hold, it gives the card cash to take, when, and its cost.
  - The month's expected profit is shown next to that cost.

## 9. People

- **Add:**
  - From the phone's contacts: Android picker, several at once; name and phone filled.
  - On the web: type, or import a .vcf.
- **Order:** Ready, then Ask first, then Quiet. Archived is under a filter.
- **ORVYN suggests Quiet** after 3 asks with no reply in a row. One tap to agree.
- **A person's page:**
  - balance and its entries;
  - every application with its outcome and profit;
  - reply record ("answered 8 of 10, applied 7");
  - PAN, application numbers, UPI, their share rule;
  - buttons: Send, Received, Message, Quiet, Archive.

## 10. The Book (ADR-0029)

- **One table:** IPO · person · applied · allotted lots · sold at · gain · their share · my net · settled.
  - Filter by year, person, outcome.
  - Totals at the top: applied, allotted %, gross, costs, shares, net.
- **Import my Excel sheet** (.xlsx or .csv):
  - Columns are matched by their names; when the IPO or person column isn't clear, the AI maps them from the headers
    and each column's kind of values only, never the cells. I can change any column.
  - A preview shows rows matched to IPOs and people, and what each will do: Add, Already in the Book, or Skip (and
    why).
  - I confirm. Nothing is saved before that, and nothing already there is overwritten. New people come in as Quiet;
    IPOs ORVYN doesn't know come in as mine alone. Imported rows are history: balances with people don't move.
  - A confirmed import can be taken back.
- **Export** to Excel the same way (with price and lot size, so it comes back in unchanged).
- **My own application is a row too: Me.** Lots come from what my bank blocked, allotted lots from the registrar
  check (or Allotted / Not allotted), and the sale from **Record my sale** (on the round's Me card or my row in the
  Book). No share; the IPO's costs are split over its rows, mine included. A sheet row whose person is "Me",
  "Myself" or "Self" is my own application, never a new person.

## 11. The partner's link

- One page on their phone:
  - What to apply for: lots, amount, by when.
  - **Yes / Can't / Applying myself** while bidding is open, changeable until they've applied (Applying myself is
    `on_own`: out of this round, never counted as missed), then **Applied**. Each answer pings me.
  - What they hold of mine.
  - Their result and share once allotted.
- No sign-in. Revocable, it expires (0010).

## 12. The screens

Drawn first on the "ORVYN IPO redesign" canvas; both apps follow it, in light and dark. Three tabs, and the rest opens
from them.

| Screen            | Web                    | Phone                  | What it answers                                                      |
| ----------------- | ---------------------- | ---------------------- | -------------------------------------------------------------------- |
| Desk              | `/ipo`                 | `/ipo`                 | The open IPO and its round, **Needs you**, what is coming, money out |
| One IPO           | `/ipo/:id`             | `/ipo/:id`             | Estimate, Worth it by number of accounts, research, my round, dates  |
| Allotment         | `/ipo/:id/allotment`   | `/ipo/:id/allotment`   | Who got it, captchas to type, what happens to the money              |
| Money with people | `/ipo/settle`          | `/ipo/settle`          | Who holds what, bank SMS to file, who can pay whom directly          |
| Next 30 days      | `/ipo/month`           | `/ipo/month`           | Money needed each day, the card cash to take and if it is worth it   |
| People, a person  | `/ipo/people`          | `/ipo/people`, `/:id`  | Everyone by how they work; one person's money, IPOs, PAN and share   |
| Import contacts   | on People (.vcf)       | `/ipo/contacts`        | Pick several, say how each works; only the name and number come in   |
| The Book, import  | `/ipo/book`, `/import` | `/ipo/book`, `/import` | Every application, where the profit went, my own sheet               |
| All IPOs          | `/ipo/all`             | `/ipo/all`             | The whole list, as before                                            |
| The partner       | `/p/:token`            | the same page          | What to apply for, their answer, what they hold                      |

- **Needs you** is one list: captchas, bank SMS to file, someone applying on their own, someone who hasn't answered,
  a missing PAN. Each row has its one button.
- **Roles:** a person is a _partner_ (applies), a _backer_ (gives money, never asked to apply) or _checked only_ (their
  allotment is looked up; no round, no money, never in my figures).
- **Applying for someone else:** an application can be _for_ another person. Its money and its profit are theirs: it is
  left out of my figures, and I hold the profit for them until it is settled.
- **Someone applying themselves** asks me once: OK, or put someone else in their place.
- **Import asks:** a name the sheet has and ORVYN doesn't is asked (add, or pick who it is) before the rows come in.
- **UPI:** Send opens the phone's UPI app with the amount filled in; money is written down only when I say I sent it.
  The web has no such button.
- Old links keep working: `?tab=people`, `?tab=pool`, and a round's link opens its IPO.
- Person and company tiles take their colour from the name (`avatar` tokens); bars and ranges use the `chart` tokens.

## Data (new or changed)

| Table                    | What                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `money_people`           | person: name, phone, upi, relation, sure, archived (Money owns it)                                       |
| `money_people_entries`   | person, amount ±, on, tag, round, for_person, paid_by, note, tx_id                                       |
| `money_people_rules`     | "always this person" SMS rules                                                                           |
| `ipo_partners` → profile | way (ready, ask, quiet, archived), pan_enc, pan_mask, pan_vault_only, share rule, person                 |
| `ipo_applications`       | + application_no, registrar_result, checked_at, imported_gain_minor, import_id; `on_own`                 |
| `ipo_checks`             | IPO, application (null = mine), by, source, state, applied and allotted shares, at; no PAN               |
| `ipo_issues`             | + registrar, nse_symbol, rhp_url, abridged_url, research, estimate, gmp_sources, private_owner_id        |
| `ipo_decisions`          | + lots, allotted_lots, sold_price, sale_costs_minor, imported_gain_minor, import_id (my own application) |
| `money_groups`           | + purpose (`ipo`)                                                                                        |
| `money_holds`            | money blocked in an account for an IPO bid: account, amount, label, state, issue (synced)                |
| `ipo_book_imports`       | an Excel import: file name, columns, cells (until confirmed), mapping, state, result                     |

For the screens (§12): `ipo_partners.role`, `ipo_applications.for_partner_id` and `note`, `ipo_decisions.note`,
`ipo_book_imports.people` and `sheets`.

`ipo_ledger` and `ipo_sources` move into `money_people_entries` (sources become a note or a card cash group).

## API (summary)

- `/money/people` (list, balances, entries, Settle directly), `/money/people/matches` (SMS asks, rules).
- `/ipo/people` (profiles, way, PAN set or clear, contacts import).
- `/ipo/rounds/:id/plan`, `/ipo/rounds/:id/ask`, `/ipo/pool/rounds/:id/checks` (GET the registrar and my result,
  POST check now), `PUT /ipo/pool/partners/:id/pan`, `PUT /ipo/pool/me/pan`, `PUT /ipo/pool/applications/:id/number`.
- `POST /ipo/issues/:id/research` (the estimate and Worth it come with the issue), `PUT /ipo/issues/:id/mine` (my
  lots, allotment and sale), `GET /ipo/month?month=`, `GET /ipo/book` (filters),
  `GET /ipo/book/export`, `POST /ipo/book/imports` (the sheet's bytes → a preview), `PUT …/:id/mapping`,
  `POST …/:id/confirm`, `DELETE …/:id` (drop the preview or take the import back).
- One read per screen (§12): `GET /ipo/desk`, `/ipo/issues/:id/round`, `/ipo/issues/:id/allotment`, `/ipo/people`,
  `/ipo/people/:id`, `/ipo/settle`, `/ipo/book/imports/:id`.
- `POST /ipo/issues/:id/allotment` (check now), `POST …/captcha` (a new picture) and `…/captcha/answer`.
- `POST /ipo/pool/applications/:id/own-ok` and `…/instead`, `PUT …/for`, `PUT /ipo/book/imports/:id/person`.
- The partner's link (`/pool-links/:token`) gains the actions `yes`, `cant` and `own`.

## Build order (each step shipped)

1. Money with people (§3, §4), and IPO's ledger moved into it. **Shipped in v0.2.18**: IPO's ledger is mirrored
   into Money (not moved; ADR-0026), the With people panel is on Now on both apps, and In hand counts it. The AI
   fallback for garbled payee names (§4) shipped in v0.2.25.
2. People and ways of working, contacts, Quiet and Archive (§9); Plan it and Ask (§2). **Shipped in v0.2.19**:
   - `ipo_partners.way` (ready, ask, quiet, archived; `active` kept in step for older apps) and `quiet_asked_at`
     ("not now", asked again only after another no reply).
   - Reply record per partner: answered N of M asks, applied N of M rounds, and the run of no replies.
   - The Quiet suggestion is a push after a round closes (actions Move to Quiet / Not now) and a card on People.
   - Contacts: the Android picker reads names and numbers only when "Add from contacts" is tapped (READ_CONTACTS
     asked then); the web reads a .vcf in the browser. Both post `/ipo/pool/partners/import`; the same phone (last
     10 digits) or, with no phone, the same name is skipped.
   - `POST /ipo/pool/plan` (Plan it) and `POST /ipo/pool/rounds/:id/ask` (Ask and tell: Apply now for Will apply,
     Ask with the link for To ask; asking moves them to Asked). Pick by hand stays.
   - Can't / Applying myself on the partner's link came in step 6. Send ₹ opening the UPI app came in step 3.
3. My application and blocked money (§6); card cash for IPOs (§7). **Shipped in v0.2.20**:
   - The phone reads ASBA blocks, UPI-mandate approvals, releases and the allotment debit (rules only, IPO or ASBA in
     the text; the same fixtures for the TypeScript and Dart readers). A block or a release is not a payment; the
     debit is. Each becomes a synced Money hold (`money.hold`): blocked → released or used. Only the amount, the
     account digits and the company leave the phone.
   - IPO matches a hold to the IPO by the company the bank named, or with no name by the amount being whole lots of
     the one IPO taking bids that day. Then the desk decision follows: blocked → Applied, released after the close →
     Not allotted (before it: withdrawn), used → Allotted; it only moves forward. A notification says so, with
     **Not this IPO** (never matched to that IPO again). No clear IPO: "₹15,000 blocked for an IPO", tap I applied.
   - Money's account rows say "₹14,964 blocked for IPO". It stays in My money; In hand doesn't change (the bank's
     own available balance already leaves it out).
   - Me is a row on the round page, with the blocked money. "I applied" by hand still sets the decision; it makes no
     hold (no amount or account is known).
   - **For IPOs** on Cash from card (new and past ones, `POST /money/cash/:id/purpose`). The cost is split over the
     rounds by the money sent to each within 30 days of the charge; with nothing sent, by what the rounds open then
     asked for; with no round, it waits as "not split" in the Pool summary. Each round shows its card cash cost in
     costs and net. The cash stays card debt in On cards.
   - Idle IPO cash: arrived, 3 days on, at least ₹1,000 not sent (sends and my own blocks count) → "₹20,400 is idle.
     Pay it back and save ₹408?" (about 2 % a month of card cash interest), once per cash-out.
   - **Send ₹15,000** opens the UPI app (`upi://pay`) with their UPI ID, the amount and "IPO"; without a UPI ID only
     Record transfer shows.
4. Allotment checks (§5, ADR-0027). **Shipped in v0.2.21**:
   - Adapters for MUFG Intime, KFin, Bigshare, Maashitla, Skyline and Purva, and BSE as the fallback, each the request
     the registrar's own page makes; tried live against each (Cameo's site didn't answer, so BSE covers it).
   - PANs: set on a partner (People or the round) and for me, sealed with libsodium under `IPO_PAN_KEY`, shown as
     ABCDE····F, never logged or sent to the AI; Vault only keeps nothing and is never checked.
   - Each round has an Allotment card (registrar, when checks start or last ran, Check now, my PAN) and each person a
     line ("Bigshare: 150 of 300 shares allotted", "No PAN or application number", "needs you"). The application
     number can be added per person.
   - Not yet: solving a captcha by machine (none is needed today); the CDSL/NSDL credit SMS.
5. Sources, live subscription, research, estimate, Plan the month (§8, ADR-0028). **Shipped in v0.2.22**:
   - Each 30-minute tick reads NSE (subscription by category, registrar, RHP, anchors), SEBI (the abridged
     prospectus), Investorgain (a second GMP) and the Nifty; a source that fails is skipped, never blanks a figure.
   - Research: the abridged prospectus and headlines, through `ipo.research` in the `ai` module; a line that cites a
     source not given is dropped. Made once the document is filed and again on the closing day, or on Research it.
   - The estimate with its range and accuracy; Worth it (All, Ready only, Skip) with the numbers behind it; the
     GMP sources with the median.
   - This month (web `/ipo/month`, phone from the desk): each IPO with its verdict, money out by day, the peak, card
     cash and its cost, and the month's expected profit.
6. The Book, Excel import and export (§10, ADR-0029); the partner link (§11). **Shipped in v0.2.23**:
   - The Book on the web (`/ipo/book`) and the phone (from the desk): filters by year, person and outcome; totals;
     every row computed from the rounds, a round's costs split evenly over its rows.
   - Excel export; import as a preview with column mapping, then Confirm; Take it back.
   - The partner's link: Yes / Can't / Applying myself, changeable until they apply; each answer pings me.

7. The screens of §12 on the web, the phone and the partner's link, with roles, applying for someone else, typed
   captchas and the import's questions. **Shipped in v0.2.27**.

## Acceptance criteria

- [x] AC1 Every balance with a person equals the sum of its entries. IPO and Money show the same figure. On-behalf
      chains settle directly to zero (tests).
- [x] AC2 An SMS UPI to or from a known person is asked, never filed silently, unless I set "always" for them.
      Undo works (tests).
- [x] AC3 Plan it puts Ready partners at Will apply and Ask-first at To ask, leaves Quiet out, and works out what to
      send from what each holds.
- [x] AC4 Allotment checks fill results for every person with a PAN or application number. A page ORVYN can't read
      goes to me (captchas may be solved automatically; none needs it today). PANs never appear in logs, stored checks
      or AI calls (tests with fake registrars).
- [x] AC5 An ASBA block SMS makes My application and Blocked for IPO; unblock releases it.
- [x] AC6 Card cash for IPOs: its cost is split over the month's rounds, and its principal is counted as card debt.
- [x] AC7 Research and the estimate cite their sources. Without AI or sources, the desk still works on the figures.
- [x] AC8 Excel import changes nothing until confirmed. Export round-trips.
- [x] AC9 Owner-only; a partner link shows only that partner's own items (two-person tests).
- [x] AC10 The screens match the canvas, checked side by side from the same made-up data on both apps, light and dark.

## Answered by the founder (approved with the proposed defaults)

1. What people hold of mine counts in **My money** as "With people" (a person marked not sure moves to "After what's
   coming").
2. A new partner's share rule is **nothing** until set.
3. Live subscription comes from the **exchanges' own pages** (free); a paid feed only if they break.
4. PANs are kept **on the server, encrypted**, so checks run by themselves; "Vault only" is per person.
