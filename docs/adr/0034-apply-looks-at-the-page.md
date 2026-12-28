# ADR-0034: Apply may look at the page, use the mouse, and assume the obvious

- Status: Accepted (the founder, 2026-12-28)
- Date: 2026-12-28
- Related: spec 0036; amends ADR-0031

## Context

Reading a page by its structure works on the common job sites and fails on the rest: a Submit that is not a button, a list
drawn by hand, a page nobody wrote a rule for. Each failure became a question for the founder, and so did many questions with only
one sensible answer ("Are you over 18?").

## Decision

- **The pilot.** When structure is not enough, AI gets a picture of the application's tab and a numbered list of its controls, and names
  one next step. Code does it, with a real mouse and keyboard through `chrome.debugger`.
- **AI still never sends.** It may point at the button that sends; pressing that takes the server's permit (ADR-0031). It
  never supplies an answer in a step: it names the question, and the resolver answers.
- **Pictures** are of the application's own tab only, never while a password or code box is on it, and are not stored.
- **Obvious answers** are given without asking, by rules first, and marked "Assumed". A fact is never bent: no skill, right
  to work or number is claimed because the job wants it. Criminal record, arbitration, ID numbers and the "no AI" promise
  stay the person's.
- **Background checks and contact about other jobs** are agreed to by default when the form requires it; Settings can change that.

## Consequences

- A picture can show my details to the AI provider. The profile it writes from already does.
- Each looked-at step costs a fraction of a cent and a few seconds, so structure is still tried first.
- Chrome shows "ORVYN started debugging this browser" while an application is being filled. That is honest, and Cancel stops it.
- An assumed answer can be wrong. It is marked, can be changed, and the change is learned.
