# 0039 — Pilot: say it, and the PC does it

Status: **Approved** 2026-12-25 · steps 1 to 4 built · Builds on spec 0021 step 3, ADR-0019, ADR-0036 and ADR-0035

## Goal

I write or say what I want, on the PC or the phone, and the PC does it: opens apps, clicks, types, reads, codes. Working
the mouse from a phone by hand is not the point any more.

## The idea

Asking the AI is slow (seconds); clicking is instant (milliseconds). So ask as rarely as possible.

| Part    | What it does                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Reflex  | "open Chrome", "click Save", "press ctrl+s", "volume 40": done without AI                                                       |
| Planner | One answer from the AI is a batch of steps, each with what must be on the screen after it                                       |
| Hands   | The best route: a command, an app or link opened directly, a control found by name, and last a point on a picture               |
| Eyes    | The window's controls as Windows lists them (name, kind, value). A picture only when that list is not enough                    |
| Checker | Finds each target again just before using it, waits for it, checks the result. On a surprise the batch stops and the AI is told |
| Guard   | Approvals, stop, pause when I touch the mouse, daily limit, log                                                                 |

## Rules

- **My own words stay:** replacing a document that was there before asks first, like deleting.
- **Without asking:** open, click, type, read, scroll, harmless commands, building and testing code.
- **Asks first, each time:** pay, send or submit, delete, install, change security, and any command not on the harmless list.
- **Never:** type a password, look at a password manager or the Vault, get around a no.
- Esc or Stop ends it. Touching the mouse or keyboard pauses it until Continue.
- Steps, never contents, go to the log on the PC.

## With Apply (spec 0036)

Apply is the better hand for job forms. "Apply to these: <links>" goes to `POST /apply/batches` after one yes; Pilot never
sends an application. Other web pages Pilot works through Windows' own list of their controls (D-0039-8).

## Order

1. **Core on the PC**: everything above, a box on the PC (Ctrl+Alt+P), and from my phone and the web inside My PC, by voice too.
2. **Live screen**: hardware video over WebRTC straight from the PC, set up inside the sealed session; the steps drawn over it.
3. **Skills**: a task that worked is kept and done again without AI; the AI repairs it when an app changed. Web hand in Chrome.
4. **Long work**: coding agents in a terminal, schedules, "tell me when done".

## Acceptance criteria (step 1)

- [x] AC1 A known command starts within 300 ms without AI (measured: click 56 ms, type 98 ms, start to end; the first after a cold start 840 ms).
- [x] AC2 Several steps run from one AI answer; a missing target stops the batch and is reported (test).
- [x] AC3 Pay, send, delete, install, security and unknown commands wait for my yes even when the model calls them harmless (test).
- [x] AC4 A password field is never typed into; a password manager's window is never read (test).
- [x] AC5 Stop ends it within 200 ms, also while the AI is thinking (test).
- [x] AC6 When one provider fails, the next goes on with the task (test).
- [x] AC7 The daily limit stops it before the next question to the AI (test).
- [x] AC8 From a phone: start, see each step, approve, stop, only inside a session with the PIN (test).
- [x] AC9 At least 24 of 30 of my real tasks work (measured: 24 of 30, on 2026-12-28; see "The trial").

## Acceptance criteria (step 2)

- [x] B1 The offer and answer travel only inside the sealed session, after the PIN (test).
- [x] B2 Pictures show at once; the video takes over; without a way, or when it breaks, the pictures go on (test, web and phone).
- [ ] B3 At least 30 new pictures a second at 1080p while something moves; a tap is on the PC within 50 ms on the same network.
      Measured with a browser on the PC itself: 56 to 58 a second; from tap to picture 30 ms (median), 47 ms (95 %) in Chrome, 46
      and 51 ms in Edge. Not yet over a real network.
- [x] B4 A tap on the video pauses Pilot and is logged, as before.
- [x] B5 The control Pilot is working on is marked on the picture.
- [ ] B6 Seen on a real phone.

## Acceptance criteria (step 3)

- [x] C1 A task that worked is done again without AI, also with other words in the same place ("search youtube for …") (test).
- [x] C2 Each step is checked and asks again as the first time; when it gets stuck, the AI goes on (test).
- [x] C3 "Not right" forgets it and asks the AI; the list can be seen and emptied; readable only by my Windows user (test).
- [x] C4 Job links go to Apply after one yes (test; not yet tried against the real queue).

## Acceptance criteria (step 4)

- [x] E1 "in 20 minutes …", "every day at 9 …" are understood without AI, only at the start of a wish (test).
- [x] E2 A planned task waits for a quiet moment, keeps all approvals, and is told as missed when the PC was off or locked for an
      hour (test).
- [x] E3 "Tell me when …" runs a command that only reads, every 20 seconds, for a day at most (test).
- [x] E4 What the AI wants to put off, and a coding job, wait for my yes (test).
- [x] E5 Claude Code does a job in a terminal of My PC, with no more than reading, editing, building and testing there
      (`a_real_coding_job`, with the real program: 10 s).
- [x] E6 My devices hear when it is done, failed, needs me or was missed. The server learns only which of these (test).

## The trial (AC9)

30 tasks on a real desktop, 2026-12-28, `examples/pilot_tasks.json`. Only Gemini answered: the Anthropic key had no credit and the
OpenRouter key was at its limit, so nothing here says how Claude does. All of it $0.28.

- 24 worked. 2 were skipped, because a Paint window of an earlier task was still open.
- 4 were counted as failed. One was right and the check too strict ("D drive" for "D:"). Three were real, and are mended since:
  a guessed home folder with a save nobody checked, "signed in" with the password missing, and `git branch --show-current`
  that asked for a yes.
- The six that failed or were skipped were run again after that, one by one, and worked. The whole list was not run again.
  "Close paint" first reached for a hard kill; it is a step of its own now, without AI, and lets the program offer to save.
- "Tell me when …" and "every day at 9 …" were tried with the real AI as well, up to being put on the list.
- Median about 6 s a task. The slowest, "open file explorer on drive D", took 60 s.
- Notepad was left out on purpose: it opens my unsaved notes.

## As built (step 1)

- `apps/desktop/src-tauri/src/pilot`; the box is `ui/pilot.*`; the web and phone reach it through the sealed My PC session
  (`{t:"pilot", do, …}`), and only when the PC's `hello` says it has Pilot.
- Checked on a real Windows desktop: find, click and type in a window by name, and the picture (`works_a_real_window`).
  In the real app: Ctrl+Alt+P shows the box in about 0.2 s; “open calculator”, typed and sent, has Calculator open in 0.7 s.
- Speaking: Windows' own dictation on the PC, the browser's or the phone's recogniser elsewhere.
- Claude Opus 5.6 needs 30-day data retention at Anthropic. When its safety check declines, Anthropic's own fallback answers.
- Windows of programs run as administrator, and the sign-in screen, can't be worked: Windows blocks it.
