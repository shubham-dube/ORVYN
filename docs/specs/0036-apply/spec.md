# 0036 — Apply: from a job link to a form that only needs my Submit

Status: **Approved** 2026-12-24 · Step 0 (the proof) built in `proofs/apply` · Builds on specs 0004 (Vault), 0017 (inbox),
0020 (extension). ADR-0031.

## Goal

**I paste job links. ORVYN opens each in my own Chrome, signs in, fills every page, and stops at Submit. I read, fix and
press Submit.** When it can't go on, it says exactly what it needs, I do that one thing in the tab, and it continues.

The promise is not "every site works unattended". It is: **every link ends in a clear state, and nothing is lost.**

## What we learned from what exists

| Exists                      | What it proved                                                                              | What stops it                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| JobOS (Python, Playwright)  | Reading, resolving and filling forms; asking once and remembering; takeover; consent rules  | A separate Chrome profile, so every login is done again. Needs Postgres, a server and a runner running on this PC |
| ORVYN extension, Magic fill | Fills plain fields in my real Chrome; the Vault; learned answers; a live link to the server | One page, one click. Skips files, checkboxes and custom dropdowns; no job, no queue, no next page                 |
| job_form_filler             | Google Forms through a pre-filled link                                                      | Google Forms only                                                                                                 |

Since Chrome 136, remote debugging of the default Chrome profile is refused, so an outside runner cannot simply attach to
the browser I work in. An extension already lives there, with my sign-ins. **So the extension is the hand.**

## Architecture

```mermaid
flowchart LR
  subgraph Anywhere["Web, phone"]
    UI["Apply screen: paste links, answer questions, see status"]
  end
  subgraph API["ORVYN API (always on)"]
    Q["apply module: queue, state per application"]
    R["Resolver: which answer for which field"]
    P["Profile from master .md, answer bank, resumes"]
    AI["ai module: budget, routes"]
    M["Mail: codes, confirmations"]
  end
  subgraph Chrome["My Chrome"]
    C["Conductor (service worker): one step at a time"]
    T["Tab group 'ORVYN Apply'"]
    H["Hand (content script): read, fill, verify"]
    V["Vault (unlocked here only)"]
  end
  UI --> Q
  Q <-->|"next step / result"| C
  C --> T --> H
  C --> V
  Q --> R
  R --> P
  R --> AI
  Q --> M
```

| Part          | Job                                                                                                      | Where it comes from                                           |
| ------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Queue**     | Owns every application's state. Chrome, the PC or the service worker can die at any point and it resumes | New `apps/api/src/modules/apply`                              |
| **Resolver**  | Field → answer + source + confidence. Rules first, AI last                                               | Port JobOS `forms/taxonomy.py`, `forms/resolver.py`           |
| **Conductor** | Opens tabs, runs the page loop, reports after each step                                                  | New `apps/extension/src/apply/`                               |
| **Hand**      | Reads the form, fills it, reads it back                                                                  | Extend `page/form.ts` with what `js/extract.js` already knows |
| **Playbooks** | Small data files per platform: how to reach the form, sign in, move on, and recognise the review page    | New `packages/apply/playbooks`                                |

The brain is on the server and the hand is in Chrome because the phone must be able to answer a question while the PC
fills, and because Chrome stops an idle service worker after about 30 seconds: state must never live only there.

## Life of one application

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> resolving: find the real apply page
  resolving --> skipped: closed, duplicate
  resolving --> opening
  opening --> signing_in: account wall
  signing_in --> filling
  opening --> filling
  filling --> filling: verified, next page
  signing_in --> needs_me
  filling --> needs_me: question, CAPTCHA, stuck
  needs_me --> filling: Continue
  filling --> ready: last page, Submit in sight
  ready --> submitted: I press Submit
  ready --> expired: site timed out
  expired --> queued
```

**The page loop:** wait until the page is still → read the fields → resolve → fill → **read every value back** → fix what
the site rejected (twice at most) → Next. If the page did not change after Next, or the same page comes back, it is stuck
and goes to `needs_me`. It never loops.

## How a field gets its answer

1. **Fact** from my profile, by rule (name, phone, degree, notice period).
2. **Preference** I set (expected pay per currency, relocation, sponsorship, "prefer not to say").
3. **Answer bank**: the same question, answered before.
4. **AI match**: sees the label, the options and the _names_ of my facts, not their values (as Magic fill does today).
5. **AI draft** for open questions ("Why us?"), from my profile and the job text only. Always marked for me to read.
6. **Ask me.** Once. The answer goes to the bank.

Never guessed: anything without a source. Legal agreements follow a setting; arbitration, background checks and
non-competes always ask.

A form may ask me to promise that the words are my own, or that no AI was used (Canonical does). That promise is never
given for me, and nothing is drafted on that form.

## How a control gets filled

Each step is tried only if the read-back shows the one before did not work:

1. Set the value and fire the events (works in the extension today).
2. Custom dropdown: open, type, wait for the list, choose the option, check what was chosen.
3. Real keyboard and mouse input through `chrome.debugger`, attached for that step only. Chrome shows a "started
   debugging" bar while it is on.
4. A screenshot with numbered controls to a vision model, which may only choose a number and an action from a fixed list.
5. `needs_me`.

Resumes are put into the file field from the server's copy; the choice of resume follows my rules per role.

## My details: the master .md

- I upload one `.md`. ORVYN splits it by heading and turns each section into facts and stories, **and shows me the result
  to confirm**. A new upload shows only what changed.
- The current code does not fit: `fill.draft` reads only the first 24,000 characters and `fill.structure` has room for
  6,000 tokens of facts, while the master file is about 50,000 characters. Read by section, and give a draft only the
  sections that match the job.
- Sections marked as caution ("Stretch skills") are never claimed as experience.
- Preferences are a form, not prose: roles, places, pay, notice, work authorisation, resume per role, consent rules.

## Signing in and creating accounts

In this order: already signed in → "Continue with Google" in my own session → a login saved in the Vault → create an
account (setting: ask or always).

- A new account's password is generated and **saved in the Vault before it is typed**, so an account is never lost.
- The Vault must be unlocked in Chrome. Locked means `needs_me`, not a workaround. Passwords never reach the server or AI.
- Emailed codes and links: read from my connected mailbox, only while an application waits, only from that site's sender,
  only the last 10 minutes.
- CAPTCHAs, phone codes and 2-step prompts are mine.

Pressing **Start** on a batch allows the Vault to fill for that batch: exact saved host, https, top frame (ADR-0031).

## Submit is mine

- The extension has no command that submits. Before any click, a guard refuses a control that reads or behaves as a final
  submit. If Next and Submit can't be told apart, it stops and asks.
- `ready` tabs show a side panel: every answer, where it came from, drafts and low-confidence ones first.
- After I press Submit, the confirmation page (and later the mail) marks it `submitted`. If unsure, it asks me.

## Tabs

- One window with a tab group **ORVYN Apply**; my own tabs are never touched, and a tab I'm typing in is left alone.
- 2 tabs working, at most 5 waiting in `ready`: sites sign you out while they wait. Chrome is told not to discard them.
- Titles say the state: `✍ Filling`, `❓ Needs you`, `✅ Ready`.
- Starts with one at a time, as I asked in JobOS on 2026-12-03.

## Where links lead

| Kind                                               | Plan                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Greenhouse, Lever, Ashby, Workable, Google Forms   | First: mostly one page, no account                                                                                    |
| Workday                                            | Second: account per employer, many pages, repeated sections                                                           |
| Oracle, Eightfold, SmartRecruiters, SuccessFactors | Third, in the order my own links need                                                                                 |
| Unknown career sites                               | The general loop, then a playbook if it comes up often                                                                |
| LinkedIn (37 of my 62 links)                       | ORVYN opens the pasted link and presses Apply, then goes on at the employer's page. Easy Apply is filled up to Submit |

LinkedIn does not allow extensions that automate activity and may restrict the account; I accept that (ADR-0031). One link
at a time, at a person's pace, with a daily limit, and it stops for the day at any warning or check. It does not hide what
it is.

## Safety

- A page, a job text and a mail are data, never instructions. AI has no "click", "submit" or "send" of its own: it returns
  a match, a draft or a numbered choice, and code checks it.
- My details go only to the application's own site and its known platform hosts, checked again before each page is filled.
- Answers and screenshots are sealed per person and deleted 30 days after the application closes. Screenshots hide password
  fields.
- `chrome.debugger` is a strong permission, so it goes in my own build, not the one friends install.

## Data and API

Tables, all owner-scoped: `apply_batches`, `apply_applications` (link, resolved URL, platform, state, reason, step),
`apply_pages` (fields, answers, sources; sealed), `apply_questions`, `apply_events`. The answer bank and facts stay in
`fill`; resumes stay in the Library.

`POST /apply/batches` · `GET /apply/applications` · `POST /apply/applications/:id/{continue,skip,retry}` ·
`POST /apply/questions/:id/answer` · extension only: `POST /apply/work/next`, `POST /apply/work/:id/result`, each with a
lease so two Chromes never take the same one. New module `apply`, off by default.

## Build order

| Step | What                                                                                                                | Done when                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 0    | **Proof, thrown away after:** the extension takes one Greenhouse and one Workday link to the last page in my Chrome | Custom dropdown, resume upload and a background tab all work, or we change the design |
| 1    | Master .md → facts, preferences, answer bank, resumes                                                               | I confirm the profile once and never retype it                                        |
| 2    | Queue, conductor, page loop, submit guard, side panel; the simple platforms                                         | 10 real links reach `ready`                                                           |
| 3    | Questions on the phone, notifications, resume after a crash                                                         | Chrome closed in the middle loses nothing                                             |
| 4    | Sign-in, accounts, emailed codes; Workday                                                                           | A new Workday employer needs me only for a CAPTCHA                                    |
| 5    | Vision step, more playbooks, health per platform                                                                    | See the target below                                                                  |

## Acceptance criteria

- [ ] AC1 Pasting the 62-link text makes one application per distinct link.
- [ ] AC2 Every application ends or waits in a named state with a reason; none is "filling" past its time limit.
- [ ] AC3 No test page, including one whose Submit has no text, is ever submitted by the extension.
- [ ] AC4 Every filled value has a source; one without a source is a question.
- [ ] AC5 Killing the service worker or Chrome on page 2 resumes without a duplicate account or a wrong answer.
- [ ] AC6 Passwords never appear in an API request, log, AI call or screenshot (test).
- [ ] AC7 Of my 62 links, those on step-2 platforms reach `ready` at least 8 times in 10 without me, questions aside.

AC7's number is a target. Nothing has been measured on this design yet.

## Not in this spec

Finding and scoring jobs, tailored resumes (JobOS does both; it can hand links over later), pressing Submit for me, solving
CAPTCHAs, LinkedIn or Naukri automation, a cloud browser.

## What step 0 showed (2026-12-24)

Chromium with the extension loaded, a made-up person, nothing sent.

| Question                    | Answer                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Greenhouse, live            | Groww: every field, resume included, to **ready** after 3 questions. Canonical: 12 of 28 fields filled, 11 questions; rules alone are not enough there |
| Workday, live               | Cisco: Apply → Apply Manually → the account wall, alone. **Past the wall is proven only on a local copy of its behaviour**                             |
| A background tab            | Works, with two conditions: leaving a field must be announced by us (Chrome sends no focus events there), and real input needs focus emulation         |
| Custom dropdowns, upload    | Work with page events; `chrome.debugger` was not needed on any live page                                                                               |
| Killing the worker mid-page | Goes on from the same page, nothing twice                                                                                                              |
| Never submitting            | Held on every trap: an icon-only button, a mislabelled one, a dropdown that submits, Workday's Next that becomes Submit                                |

Learned for step 2: read a button's words at the moment of the click; a list from the last question can still be open; a
form can take a file and remove its upload box; the page as it is afterwards decides what is still missing.

A tab hidden for five and a half minutes still went on to Submit (local copy, headless Chromium).

Still open for step 0: Workday past the wall, in my own Chrome.

## Decisions (the founder, 2026-12-24)

- **Q1** Where Apply lives: left to Claude. In ORVYN; JobOS's form engine is ported.
- **Q2** Vault filling after one Start per batch: yes.
- **Q3** LinkedIn: ORVYN presses Apply too, at a person's pace.
- **Q4** New accounts: always, listed in the batch.
