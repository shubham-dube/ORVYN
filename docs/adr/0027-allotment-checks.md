# ADR-0027: Allotment checks ask the registrars' own status endpoints, with PANs sealed on the server

- Status: Accepted (spec 0035 approved; captcha rule changed by the founder, 2026-12-24; typed captchas added
  2026-12-25)
- Date: 2026-12-24
- Related: ADR-0004, ADR-0011, spec 0035 §5

## Context

After an IPO's allotment, each person in a round has to be looked up on the registrar's page: pick the company, type
the PAN, sometimes a captcha, read the result. With ten partners that is ten lookups per IPO, done by hand today. The
registrar changes from IPO to IPO (KFin, MUFG Intime, Bigshare, Skyline, Purva, Maashitla, Cameo). BSE also shows
applications and allotted quantities for issues listed there, whoever the registrar.

The spec said a captcha is never solved by machine. The founder changed that: captchas may be solved automatically, and
ORVYN should use whatever the registrars' own pages use.

Looking at each page (December 2026):

- MUFG Intime: the page calls `IPO.aspx/GetDetails` (open issues), `generateToken` and `SearchOnPan`. Its captcha is
  drawn and checked in the browser only; the token is AES-encrypted with a key written in the page's own script.
- KFin: a React page calling a query API with the PAN and the issue's client id in headers. The issue list is in the
  page's script. No captcha.
- Bigshare: `Data.aspx/FetchIpodetails` with the company and PAN (its own code: "No captcha").
- Maashitla: a JSON API (`company-directory`, then a check by company slug and PAN or application number).
- Skyline and Purva: HTML forms with a CSRF token and no captcha.
- BSE: `GETIPOAPPLSTATUS_EQ_Live_ng` by issue and PAN; its captcha is drawn in the browser and never sent.
- Cameo's status site didn't answer from outside India in testing.

So today no registrar needs a captcha solved on the server's side.

## Options

- Open the registrar's page for each person and let them read it (the spec's first idea): still ten lookups.
- A captcha-solving service or OCR: nothing to solve today, and it sends the page (with the PAN) to a third party.
- **Speak to the same endpoints the pages call, one adapter per registrar, with BSE as the fallback.**

## Decision

The third.

- `apps/api/src/modules/ipo/registrars.ts` has one adapter per registrar plus BSE, each the request its page makes, in
  a session that keeps cookies, fetches each registrar's company list once per run and spaces requests 1.2 s apart.
  Company names are matched with "Limited/Ltd", case and punctuation ignored, and only when one company fits.
- The IPO's registrar is the one named in its details (`registrarOf`); `ipo_issues.registrar` can override it. The
  registrar is asked first; when it doesn't list the issue, can't be read or fails, BSE is asked. With no registrar
  known, BSE alone. Cameo has no adapter: BSE covers it.
- Answers: found (applied and allotted shares), no record, not listed yet, unreadable (a captcha or a new page: the
  row says to open the registrar's page, **Needs you**), failed (tried again). A result sets the application to
  Allotted (lots = shares ÷ lot size) or Not allotted, written as `auto` in its history; "no record" changes nothing.
  BSE shows 0 allotted while bids are counted, so a 0 from BSE counts only after the allotment day.
- When: from the allotment day at 18:00 IST, then every 2 hours (the IPO worker's 30-minute tick), for 7 days, while
  someone ORVYN can ask still has no result. **Check now** on the round asks at once (6 an hour). A result set by hand
  is not asked again.
- Captchas: none is solved today because none is checked by a server. If Skyline's or Purva's form starts asking for
  one, its picture (from the registrar's own site only) is shown and the owner types the letters. The form and the
  site's cookies wait in Redis for ten minutes, under the owner, without the PAN, and are used once; a wrong answer
  brings the next picture. Another registrar's new captcha reads "unreadable" and the person is asked to look. Solving
  one automatically (the founder allows it) would be a new adapter step, without a third-party service.
- MUFG's token encryption mirrors the page's own script with Node's `crypto` (AES-128-CBC). It is not ORVYN's
  cryptography and protects nothing of ours; rule 3 is about protecting our data.

PANs:

- Kept on the server so checks run by themselves (founder's answer 4): sealed with libsodium's secretbox under
  `IPO_PAN_KEY` (32 bytes, `.env`), a fresh nonce each time, the same construction as the calendar tokens. Without the
  key in production, PANs can't be saved.
- Shown only as `ABCDE····F` (`pan_mask`). The sealed value is left out of every partner query except the checks'.
- Opened only to make the request to the registrar or BSE. Never in a log line, an error, `ipo_checks`, a
  notification or an AI call. Errors become bare kinds, so a URL carrying a PAN can't reach a log.
- **Vault only** per person: nothing of the PAN is kept here and ORVYN never checks them by itself.

## Consequences

- Allotment results for a whole round arrive as one push ("2 of 5 allotted"), and the round fills itself.
- The adapters break when a registrar changes its page. A broken adapter shows "Couldn't reach" or "needs you", never a
  wrong result, and BSE often still answers. The fake-registrar tests pin each request and answer shape.
- The PAN goes to the registrar and BSE, the same as when a person types it there, and is sent nowhere else.
- New: `ipo_checks` (a log without PANs), `ipo_applications.application_no`, `registrar_result` and `checked_at`,
  `ipo_issues.registrar`, `pan_enc`, `pan_mask` and `pan_vault_only` on partners and pool settings.
