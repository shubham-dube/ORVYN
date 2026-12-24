# ADR-0031: Applying to jobs from my own browser

- Status: Accepted (the founder, 2026-12-24)
- Date: 2026-12-24
- Related: spec 0036; amends ADR-0017 and D3; replaces JobOS's Q2 (2026-12-03)

## Context

Job applications should be filled in the founder's own Chrome, sign-in included, up to a Submit only they press. JobOS did
the filling from a separate browser profile and a server on the PC. ADR-0017 asks for a click for every password filled.

## Decision

- **Apply lives in ORVYN.** The API holds the queue and the answers, the extension is the hand. JobOS's form knowledge is
  ported; JobOS keeps finding and scoring jobs (the founder left this choice to Claude).
- **Start on a batch is the click ADR-0017 asks for**, while that batch runs, for the exact saved host, over https, in the
  top frame. The Vault must be unlocked in that Chrome. New accounts are made without asking, each one listed in the batch;
  the password is saved in the Vault before it is typed.
- **LinkedIn: ORVYN opens the links I pasted and presses Apply too**, then goes on at the employer's site. An Easy Apply
  form is filled up to Submit. One link at a time, at a person's pace, with a daily limit, and it stops for the day at any
  warning or check. Nothing is done to hide the automation: no changed fingerprint, no evasion.
- **Submit is always mine.** The extension has no command that submits.

## Consequences

- LinkedIn's rules do not allow extensions that automate activity, and it may restrict the account. The founder knows this
  and accepts it. A slow pace lowers the load; it does not make it allowed.
- Someone at the unlocked Chrome can have a batch sign in to saved sites. The Vault's auto-lock bounds that.
- `chrome.debugger` is needed for the few controls that ignore scripts, so Apply ships in the founder's build only.
