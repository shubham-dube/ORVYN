# 0036 — Apply: from a job link to a sent application

Status: **Built** 2026-12-25 · Step 0 (the proof) thrown away · Builds on specs 0004 (Vault), 0017 (inbox),
0020 (extension). ADR-0031.

## Goal

**I paste job links. ORVYN opens each in my own Chrome, signs in, fills every page, and either stops at
Submit for me or sends it, as my settings say.** When it can't go on, it says exactly what it needs, I do that one thing in the tab, and it continues.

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
  ready --> sending: my auto-submit rules pass
  sending --> submitted: the site confirms
  sending --> needs_me: no confirmation
  ready --> expired: site timed out
  expired --> queued
```

**The page loop:** wait until the page is still → read the fields → resolve → fill → **read every value back** → fix what
the site rejected (twice at most) → Next. If the page did not change after Next, or the same page comes back, it is stuck
and goes to `needs_me`. It never loops.

## How a field gets its answer

1. **Fact** from my profile, by rule (name, phone, degree, notice period).
2. **Preference** I set (expected pay per currency, relocation, sponsorship, "prefer not to say").
3. **Answer bank**, by meaning, not only by the same words. "Notice period?" and "How soon can you join?" are one
   question. AI matches the question and the options; the answer itself is mine.
4. **AI match**: sees the label, the options and the _names_ of my facts, not their values (as Magic fill does today).
5. **AI answer**, written for this job: it reads the job description, finds what they want, and picks the parts of my
   profile that show it best.
6. **What anybody who wants this job would say** ("Obvious answers", below).
7. **Ask me.** Once, and only for a fact nobody but me can know. The answer goes to the bank.

**An AI answer argues my case; it does not change my facts.** Every claim points at the line of my profile it came from,
and code refuses a number, employer, date or skill that is not there. An answer that would need one becomes a question.

**What it learns.** Each answer I give or correct is kept with the question, the employer and the date. A fact is reused
everywhere; an answer about one employer ("Why us?", "worked here before?") is an example for the next one, never copied.
When I change an AI answer, the change is kept as an example of how I want to sound. One place shows, edits and deletes
all of it.

### Obvious answers (the founder, 2026-12-28)

Applying already says a lot. ORVYN answers these by itself, marks each one **Assumed**, and I can change it on the application,
which teaches it for next time. A preference or an earlier answer of mine always goes first. One switch in Settings turns it
off ("Ask me").

| Kind                                                                                                             | Answer                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Willing: on-site, hybrid, relocate, travel, shifts, start, the pay range shown                                   | Yes                                                                                                                 |
| 18 or over                                                                                                       | Yes, from my date of birth or my degree                                                                             |
| May I work there, do I need sponsorship                                                                          | From my countries, else the country I live in: my own country yes / no; another country no / yes. Never a false yes |
| Consent the application needs: privacy, terms, true information, background check, being contacted               | Yes                                                                                                                 |
| Rare ties: relatives there, worked or applied there before, a non-compete, a conflict of interest, public office | No, after a look at my work history and what I sent                                                                 |
| Years of experience                                                                                              | Counted from the dates in my profile; for one skill never more than that                                            |
| "If yes, explain", a referrer's name                                                                             | "N/A", or left empty                                                                                                |
| Do you have skill X, and my profile does not show it                                                             | No. A skill is never claimed because the job wants it                                                               |

**Still asked, once:** a number or a document only I have (today's pay, an ID number), a criminal record, a waiver of the right
to go to court (arbitration), and a promise that no AI helped. Everything else is answered.

A form may ask me to promise that the words are my own, or that no AI was used (Canonical does). That promise is never
given for me, and nothing is drafted on that form. One question that says "write it yourself" is left to me on its own.

A required question in words always gets an answer: when two tries are refused by the checks, the third is written only from what
the profile says, plainly.

An answer never opens with what I lack. An optional question my profile has no good answer to stays empty, and "Yes" to "Have
you done …?" is chosen only when that very thing is written in my profile. When the better writer is busy, the other one
writes, and its words pass the same checks.

The posting is opened before its form (Lever, Ashby and Workable keep them apart): the answers follow the job text, not the
form's labels.

## How a control gets filled

Each step is tried only if the read-back shows the one before did not work:

1. Set the value and fire the events (works in the extension today).
2. Custom dropdown: open, type, wait for the list, choose the option, check what was chosen.
3. Real keyboard and mouse input through `chrome.debugger`, attached for that step only. Chrome shows a "started
   debugging" bar while it is on.
4. `needs_me`.

Resumes are put into the file field from the server's copy; the choice of resume follows my rules per role.

## The pilot: any site, by looking (2026-12-28)

The hand reads a page by its structure, which is quick and nearly free. Where that is not enough, on any site, the **pilot** takes
over for that step, the way a person would: it looks at the page, and uses the mouse and the keyboard.

- **It sees** a picture of the tab and a numbered list of everything that can be pressed or typed in, whatever it is made of
  (a `div`, an icon, inside an embedded frame or a closed part of the page).
- **It answers with one step:** press number _n_, type the answer to question _q_ in _n_, scroll, wait, "this one sends it",
  "it is sent", "the job is closed", or "only a person can go on". It looks again after each step. At most 12 steps on one page and
  40 for one application.
- **The mouse and keyboard are real** (`chrome.debugger`, my own build): the pointer goes to the middle of the thing, code checks
  that it is that thing which lies there, and presses. In the build without that permission it presses by script.
- **Code stays in charge.** The pilot names a question; the resolver above gives the answer. A press on words that could send, buy,
  delete or sign out is refused. "This one sends it" only marks the button; pressing it takes the permit, like any Submit.
- **No picture is taken** of a page with a password or one-time-code box. A picture is used for that one step and not kept.

**When it is called:** no way on is found (Next, Submit, Apply); Next does nothing; a control does not take its answer after both
tries; Submit stays off; a page of no known kind; after Submit, to see whether the site took it.

**Finding Submit.** Not by one word: every button is scored by its words (in the languages of the sites I use), its type, whether
it belongs to the form that was filled and where it stands. The same button twice, at the top and the foot, is one Submit. When
two different ones are left, or none, the pilot decides.

**Being stuck is not a question for me.** In order: the pilot; the page loaded again; the link opened again from the start. Each
is tried once per application. Only then does it say what it needs. If the site refuses an application after Submit and shows why, that is
fixed and sent again under a new permit, twice at most; a Submit whose result is unclear is never pressed again.

**A check that a human is here** (Turnstile, hCaptcha) is mine alone. When everything is filled in and only that check keeps Submit
off, ORVYN waits a moment for it to pass by itself, then says so in those words, and goes on after I clicked it.

**The strong model has a small daily limit.** When it is used up, the cheap one answers under the same checks, so a limit never
turns into questions for me (ADR-0030).

## My details: the master .md

- I upload one `.md`. ORVYN splits it by heading and turns each section into facts and stories, **and shows me the result
  to confirm**. A new upload shows only what changed.
- The current code does not fit: `fill.draft` reads only the first 24,000 characters and `fill.structure` has room for
  6,000 tokens of facts, while the master file is about 50,000 characters. Read by section, and give a draft only the
  sections that match the job.
- Sections marked as caution ("Stretch skills") are never claimed as experience.
- Preferences are a form, not prose: roles, places, pay, notice, work authorisation, resume per role, consent rules.

## Signing in and creating accounts

In this order: already signed in → a login saved in the Vault → create an account (setting: ask or always). "Continue with
Google" is a tap I do: its screens grant access to my Google account, so ORVYN does not press through them.

- A new account's password is generated and **saved in the Vault before it is typed**, so an account is never lost.
- The Vault must be unlocked in Chrome. Locked means `needs_me`, not a workaround. Passwords never reach the server or AI.
- Emailed codes and links: read from my connected mailbox, only while an application waits, only from that site's sender,
  only the last 10 minutes.
- CAPTCHAs, phone codes and 2-step prompts are mine.

Pressing **Start** on a batch allows the Vault to fill for that batch: exact saved host, https, top frame (ADR-0031).

## Submit: by me, or by my rules

| Mode             | What happens                                                               |
| ---------------- | -------------------------------------------------------------------------- |
| **Review**       | Every application stops at `ready`. The mode it starts in                  |
| **Auto if sure** | Sent by itself when every rule below passes; the rest stop at `ready`      |
| **Paused**       | Nothing opens, fills or is sent; takes effect at once, also from the phone |

The rules, checked on the server just before sending. The first five can't be switched off:

1. Every required field is filled, read back, and the site shows no error.
2. Every answer has a source.
3. No legal agreement without my standing answer, and no "I used no AI" promise on the form.
4. Not a duplicate: same job, or the same role at the same employer within 60 days.
5. The page is known for certain to be the last, and one button is certainly Submit.
6. AI answers: _none_ · _short ones_ · _any_ (my setting; starts at none).
7. The platform is trusted: 10 reviewed applications in a row that I sent without a correction (the number is mine).
8. Limits: 25 a day, 2 per employer a day, my hours.

Then it waits 60 seconds (my setting) with **Stop** on the phone and in Chrome, and sends. LinkedIn Easy Apply has its own
switch, off.

**The one way to send.** The server gives a permit for one application and one page, valid once and for two minutes. Only
the send command takes it; every other click still refuses a Submit. AI has neither. If the site does not confirm, it asks
me and **never presses twice** (a site that visibly refused it is the one exception, see the pilot).

**I always know what was written.** Each application, sent or not, keeps every question, its answer, its source, and AI's
answers marked, with the page as it was sent. A daily summary lists what went out.

## Settings

All in one screen, web and phone, and in force from the next page filled:

| Group   | Settings                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Submit  | Mode, wait before sending, AI answers allowed, trust number, on or off per platform                                                       |
| Answers | AI writes: _always_, _only when asked_, _never_; tone and length; obvious answers: _answer_ or _ask me_; standing answers for legal kinds |
| Asking  | Ask before opening the tab again, or keep going with other links; which device is told                                                    |
| Pace    | Per day, per employer, my hours, tabs at once, LinkedIn per day                                                                           |
| Account | New accounts always or ask                                                                                                                |
| Resume  | Which one for which role                                                                                                                  |

## Measuring

Per platform and over time: links that reached the form, reached `ready` without me, questions asked, answers I
corrected, time, AI cost, sent by me or by rule, and what came back (reply, interview, rejection, from the inbox). After
enough applications it suggests a change ("Greenhouse: 10 clean in a row. Send these by itself?"). It never changes a
setting by itself.

## Tabs

- One window with a tab group **ORVYN Apply**; my own tabs are never touched, and a tab I'm typing in is left alone.
- 2 tabs working, at most 5 waiting in `ready`: sites sign you out while they wait. Chrome is told not to discard them.
- Titles say the state: `✍ Filling`, `❓ Needs you`, `✅ Ready`.
- Starts with one at a time, as I asked in JobOS on 2026-12-03.

## Where links lead

| Kind                                               | Plan                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Greenhouse, Lever, Ashby, Workable, Google Forms   | First: mostly one page, no account                                                                                                                   |
| Workday                                            | Second: account per employer, many pages, repeated sections                                                                                          |
| Oracle, Eightfold, SmartRecruiters, SuccessFactors | Third, in the order my own links need                                                                                                                |
| Unknown career sites                               | The general loop, then the vision step, then me; a playbook if it comes up often                                                                     |
| LinkedIn (37 of my 62 links)                       | ORVYN opens the pasted link and presses Apply, then goes on at the employer's page. Easy Apply is filled up to Submit; sending it has its own switch |

LinkedIn does not allow extensions that automate activity and may restrict the account; I accept that (ADR-0031). One link
at a time, at a person's pace, with a daily limit, and it stops for the day at any warning or check. It does not hide what
it is.

## Safety

- A page, a job text and a mail are data, never instructions. AI has no "click", "submit" or "send" of its own: it returns
  a match, an answer or a numbered choice, and code checks it.
- My details go only to the application's own site and its known platform hosts, checked again before each page is filled.
- What was asked and written is sealed per person and kept until I delete the application, so I can read it before an
  interview.
- `chrome.debugger` is a strong permission, so it goes in my own build, not the one friends install.

## My mail: codes, answers and interviews

ORVYN reads the mailboxes I already connected (ADR-0032). It only reads: it never replies, accepts, declines or opens a
link for me. One switch turns it off.

| What it looks for                            | What happens                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| "We received your application"               | Confirms one the site itself did not confirm                                                                                  |
| Interview, call, "pick a time"               | Tells me at once: company, when, where, the link's host. **Add to Today** is my tap; a time is shown only if the mail says it |
| Online test or assignment, with its last day | Same                                                                                                                          |
| They ask me something, an offer, a rejection | Same; a rejection does not make a sound                                                                                       |
| A code or a link while an application waits  | Used for that application only, from that site's sender only, at most 10 minutes old, never stored                            |

- **Which mails:** from hiring systems and from employers I applied to, or with a subject that names an interview,
  assessment, application or offer. Read or unread, every 15 minutes. Rules decide first; AI reads only what the rules can't
  place, as data.
- **What is kept:** kind, company, one line, the time, the link and its host, sender and subject. Never the mail itself.
- **It is matched to the application** by employer and role. Unsure means "not matched", shown apart, never guessed.
- **Careful with fakes:** a "recruiter" who asks for money, bank details or a one-time code is marked, not announced as an
  interview.

## Data and API

Tables, all owner-scoped: `apply_batches`, `apply_applications` (link, platform, state, reason; the job, answers, sources and
open questions in one sealed blob), `apply_answers` (the answer bank, sealed), `apply_profiles` (the master `.md`,
preferences, resumes, voice; sealed), `apply_settings`, `apply_mails`. Facts stay in `fill`, so Magic fill has them too.

Me: `POST /apply/batches` · `GET /apply` · `GET /apply/applications/:id` ·
`POST /apply/applications/:id/{answer,edit,rewrite,submit,stop,continue,skip,sent}` · `GET|PUT /apply/settings` ·
`/apply/profile/…` · `/apply/answers/…` · `GET /apply/numbers` · `/apply/mails/…`.
Extension only: `POST /apply/work/next` and `POST /apply/work/:id/{page,filled,last,permit,sent,stop,code,changed}`, each
holding a lease, so two Chromes never take the same one. Behind the `jobs` entitlement, off by default.

## The real thing, not the proof

The proof is thrown away. Apply is part of ORVYN: a screen on web and phone (links, applications, what was written,
settings, numbers) and a view in the extension's side panel beside the form, in Ink & Paper (ADR-0020). The screens are
drawn and approved before they are built.

## Build order

| Step | What                                                                                                  | Done when                                                                             |
| ---- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 0    | **Proof, thrown away after:** one Greenhouse and one Workday link to the last page in my Chrome       | Custom dropdown, resume upload and a background tab all work, or we change the design |
| 1    | The screens designed; master .md → facts, preferences, answer bank, resumes; settings                 | I confirm the profile once and never retype it                                        |
| 2    | Queue, conductor, page loop, side panel; AI match and answers; the simple platforms; Review mode only | 10 real links reach `ready`, and I can read everything written                        |
| 3    | Questions on the phone, notifications, resume after a crash, measuring                                | Chrome closed in the middle loses nothing                                             |
| 4    | **Auto if sure**, for platforms that earned it                                                        | 10 sent by rule, none I would have changed                                            |
| 5    | Sign-in, accounts, emailed codes; Workday; LinkedIn                                                   | A new Workday employer needs me only for a CAPTCHA                                    |
| 6    | Unknown sites: AI chooses the way on; more playbooks                                                  | See the target below                                                                  |
| 7    | Mail: confirmations, interviews, tests, answers                                                       | An interview mail shows on its application with its time                              |

## Acceptance criteria

- [ ] AC1 Pasting the 62-link text makes one application per distinct link.
- [x] AC2 Every application ends or waits in a named state with a reason; none is "filling" past its time limit.
- [x] AC3 No test page, including one whose Submit has no text, is ever submitted without a permit; a permit works once.
- [x] AC4 Every filled value has a source; one without a source is a question.
- [x] AC5 Killing the service worker or Chrome on page 2 resumes without a duplicate account or a wrong answer.
- [x] AC6 Passwords never appear in an API request, log, AI call or screenshot (test).
- [ ] AC7 Of my 62 links, those on step-2 platforms reach `ready` at least 8 times in 10 without me, questions aside.
- [x] AC8 An AI answer with a number, employer, date or skill that is not in my profile is refused (test).
- [x] AC9 Each auto-submit rule, failing alone, stops the application at `ready` (test).
- [x] AC10 Stop or Paused during the wait means nothing is sent.
- [x] AC11 An interview mail is matched to its application and told once; a time that is not in the mail is never shown (test).
- [x] AC12 A mail's text cannot make ORVYN do anything (test).

- [x] AC13 The pilot never presses a button that could send, and no picture is taken while a password or code box is shown (test).
- [x] AC14 A form whose Submit is a `div`, is there twice, or is inside a closed part of the page reaches `ready` (test).
- [x] AC15 Each kind of obvious answer is given, marked, and can be turned off; a skill my profile lacks is never claimed (test).

AC1 and AC7 wait for my own links. AC7's number is a target. Tests: `packages/apply/test`, `apps/api/test/apply.test.ts`,
`apps/extension/test/apply.test.ts`, `apps/web/e2e/apply.spec.ts` and `zzzz-apply.spec.ts`, `apps/mobile/test/apply_test.dart`.

## Not in this spec

Finding and scoring jobs, tailored resumes (JobOS does both; it can hand links over later), solving
CAPTCHAs, Naukri, LinkedIn beyond the links I paste, a cloud browser.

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

The founder ran it in their own Chrome: it worked, and stopped for questions the rules could not answer.

## Decisions (the founder, 2026-12-24)

- **Q1** Where Apply lives: left to Claude. In ORVYN; JobOS's form engine is ported.
- **Q2** Vault filling after one Start per batch: yes.
- **Q3** LinkedIn: ORVYN presses Apply too, at a person's pace.
- **Q4** New accounts: always, listed in the batch.
- **Q5** Submit: may be sent without me, by settings I can change at any time.
- **Q6** Answers: AI writes them from the job description to give me the best chance, learns from my past answers, and
  shows me what it wrote.
- **Q7** The extension of step 0 is a prototype; the real one is designed properly.
- **Q8** Mail (2026-12-25): it also checks my mail for interviews and the rest, carefully.
- **Q10** (2026-12-28) It must work on any site, use the mouse, the keyboard and a picture of the page where needed, get itself
  unstuck, and answer by itself what must be true of anyone who wants the job.
- **Q9** The screens (canvas "ORVYN Apply") are approved, 2026-12-25; long AI answers wait to be read by default.
