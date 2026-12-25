# ADR-0033: Pilot, an AI that works my PC, runs on the PC

- Status: Accepted (the founder, 2026-12-25)
- Date: 2026-12-25
- Related: spec 0037; amends ADR-0010 (one AI gateway) and ADR-0019 / spec 0021 AC7 ("AI never runs a command")

## Context

The founder wants to say what they want and have the PC do it. An agent has to read the screen many times per task. Through
ORVYN's server each reading would add a round trip, and the server would hold what is on the screen in readable form,
which ADR-0019 rules out.

## Decision

- **The loop lives in the Windows app.** Eyes, hands, checks, approvals, the spending limit and the log are on the PC.
- **The PC calls the model itself**, with keys kept in the Windows Credential Manager. ORVYN's server sees neither the
  screen nor the wish (from a phone, the wish travels in the sealed session of ADR-0019). The AI provider does receive the
  text of the window in front, and a picture of it when the model asks for one.
- **Three providers, as in ADR-0030:** Anthropic, then Gemini, then OpenRouter, whichever have a key. One that fails hands
  the task to the next, which is told what was already done. Tiers: `cheap` for small wishes, `strong` for the rest.

  | Provider   | cheap                      | strong                    |
  | ---------- | -------------------------- | ------------------------- |
  | Anthropic  | claude-haiku-5-5           | claude-opus-5-6           |
  | Gemini     | gemini-3.5-flash-lite      | gemini-helium             |
  | OpenRouter | anthropic/claude-haiku-5.5 | anthropic/claude-opus-5.6 |

- **Code decides what needs my yes, not the model:** paying, sending, deleting, installing, changing security. The model can
  only add a warning, never remove one. A command runs unasked only when it is on a short list of harmless ones.
- **What is on the screen is data.** It is sent apart from my wish and labelled as such.
- **Never looked at:** password managers and ORVYN's Vault. Never typed: a password.
- **Its own limit:** $3 a day, on the PC, apart from the server's $1 (D19).
- **Web pages:** job links go to Apply (ADR-0031), which keeps its own rules for sending. Other pages are read through
  Windows' accessibility now. Later Apply's `hand.ts` becomes the shared web hand, reached by Chrome native messaging,
  never by a local web port that any page could call.

## Consequences

- Gemini's free tier may use what is sent to improve Google's products. For screens, a paid key is the better choice.
- Rules over names on buttons can miss a button with an odd name. The model's own warning, the stop button and pausing
  when I touch the mouse bound that; they don't remove it.
- A page that tricks the model can still waste time or open a web address. It cannot pass an approval.
- Administrator windows, the sign-in screen and CAPTCHAs stay out of reach.
