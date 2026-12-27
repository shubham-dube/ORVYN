# 0038 — Pilot: say it, and the PC does it

Status: **Approved** 2026-12-25 · steps 1 and 2 building · Builds on spec 0021 step 3, ADR-0019, ADR-0034 and ADR-0035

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

Apply is the better hand for job forms. Pilot doesn't copy it and doesn't wait for it. Once Apply is on `main`: job links go to
`POST /apply/batches`; then `hand.ts` is made general and serves Pilot on other pages. Pilot never sends an application.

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
- [ ] AC9 At least 24 of 30 of my real tasks work (measured with real keys).

## Acceptance criteria (step 2)

- [x] B1 The offer and answer travel only inside the sealed session, after the PIN (test).
- [x] B2 Pictures show at once; the video takes over; without a way, or when it breaks, the pictures go on (test, web and phone).
- [ ] B3 At least 30 new pictures a second at 1080p while something moves; a tap is on the PC within 50 ms on the same network.
- [x] B4 A tap on the video pauses Pilot and is logged, as before.
- [x] B5 The control Pilot is working on is marked on the picture.
- [ ] B6 Seen on a real phone.

## As built (step 1)

- `apps/desktop/src-tauri/src/pilot`; the box is `ui/pilot.*`; the web and phone reach it through the sealed My PC session
  (`{t:"pilot", do, …}`), and only when the PC's `hello` says it has Pilot.
- Checked on a real Windows desktop: find, click and type in a window by name, and the picture (`works_a_real_window`).
  In the real app: Ctrl+Alt+P shows the box in about 0.2 s; “open calculator”, typed and sent, has Calculator open in 0.7 s.
  The AI side is tested against stand-in servers only; no real key has been used yet (AC9).
- Speaking: Windows' own dictation on the PC, the browser's or the phone's recogniser elsewhere.
- Claude Opus 5.6 needs 30-day data retention at Anthropic. When its safety check declines, Anthropic's own fallback answers.
- Windows of programs run as administrator, and the sign-in screen, can't be worked: Windows blocks it.
