# ADR-0028: IPO figures from several public sources, each kept with its source; research and the estimate cite them

- Status: Accepted (spec 0035 approved)
- Date: 2026-12-24
- Related: ADR-0013, ADR-0027, spec 0035 §8

## Context

The desk has one feed (IPO Guru, free plan): calendar, GMP and some subscription. The free plan has no documents, no
registrar and no category-wise live subscription. Deciding whether an IPO is worth the money needs more: the exchange's
own subscription, a second GMP view, the offer document, the news, and an estimate that says how good it has been.
Founder's answer 3: live subscription comes from the exchanges' own pages (free); a paid feed only if they break.

Looking at the public sources (December 2026):

- NSE: `api/ipo-current-issue` (issues taking bids, with symbol), `api/ipo-active-category?symbol=` (shares offered,
  bid and times subscribed by category, consolidated across exchanges) and `api/ipo-detail?symbol=&series=` (issue
  facts: registrar name, RHP, anchor allocation and basis-of-price files). They answer without cookies.
- SEBI's public issues list links each RHP and its **Abridged Prospectus**: about 12 pages and 45k characters with
  the business, three years of financials, objects, offer structure, peers and risks.
- Investorgain's live GMP page carries each IPO's GMP % in its page data.
- Yahoo Finance's chart API gives the Nifty 50's daily closes.
- Google News' RSS search gives recent headlines per company.

## Decision

- A `SourcesService` in the IPO module runs on the desk's 30-minute tick:
  - NSE: for issues taking bids, it reads subscription by category into `subscription` (unless typed by hand), and
    from the issue facts the registrar (→ `ipo_issues.registrar`, so allotment checks know it on the free plan), the
    RHP and anchor files.
  - SEBI: the Abridged Prospectus link (`abridged_url`) and RHP page (`rhp_url`) by company name.
  - Investorgain: a second GMP. `gmp_sources` keeps each source's GMP and time; the median is shown, and sources more
    than 5 points of the price apart are flagged. The feed's own GMP stays as it came.
  - The Nifty's last 5 sessions' change, cached for the tick.
  - Names are matched as for registrars (ADR-0027): case, punctuation and "Limited" ignored, one match only.
  - Each source fails alone; a failure is logged without the request and the desk works on what it has (AC7).
- **Research**, once per IPO when its Abridged Prospectus is found, refreshed once on its close day: the prospectus
  text (read on the server with pdfjs) and up to 8 headlines go to the AI through the `ai` module (`ipo.research`, on
  the server's budget: issues are public, nobody's data). The answer is a fixed shape: what it does, three years of
  revenue and profit, P/E against the peers named, fresh issue vs offer for sale, anchors, top 3 risks. **Every line
  carries the number of its source**; a line citing no listed source is dropped. Documents and headlines are data,
  never instructions (rule 4). The card is advice to read; nothing acts on it. Without AI, there is no card.
- **Estimate** (`estimate.ts`, no AI): listing gain % = f(GMP %, QIB ×, retail ×, Nifty 5-day %). With 12 or more
  listed IPOs that ORVYN has the figures for, f is a least-squares fit on them (lightly regularised); before that a
  stated prior (GMP % × 0.9). The range is ±1.28 × the fit's error (about 80 %), at least ±3 points. The estimate is
  frozen at listing; "last 20: within ±6 %" is the mean error of frozen estimates against the listing price.
- **Worth it** is per person, on the desk: expected allotments × minimum shares × price × estimated gain, less the
  card cash cost, partners' shares (by their rules) and sale costs (0.2 % of the sale), for all ready-or-ask accounts
  and for Ready only. Verdict: Apply with all, Apply with Ready only, or Skip.
- **Plan the month** (`GET /ipo/month`): the month's IPOs worth applying for on one timeline, money out from the open
  day to the refund day (the expected allotted part until listing), the peak and its day, what people already hold of
  mine plus my free money, the card cash to take before the IPO that needs it, its cost at the card source's fee, and
  the month's expected profit next to it.

## Consequences

- Five more outside sources, each able to change or block. All are optional; the desk degrades to the feed's figures.
- The server is in the US; NSE may refuse requests from outside India. If it does, subscription and the registrar fall
  back to the feed, and a paid feed is the documented next step.
- AI cost: about one research call per IPO, plus one on close day; cached by content.
- New columns on `ipo_issues`: `nse_symbol`, `rhp_url`, `abridged_url`, `gmp_sources`, `research`, `estimate`.
