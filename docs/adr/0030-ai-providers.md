# ADR-0030: More than one AI provider, tried in order

- Status: Accepted
- Date: 2026-12-24
- Related: ADR-0010 (one AI gateway), D13 (Fable for Drop), D19 ($1/day cap)

## Context

ADR-0010 sent every call through OpenRouter. When that account ran out of credit, every AI feature stopped,
from Drop to guessing a garbled payee name. One account is a single point of failure, and each vendor's own API
is cheaper and has features OpenRouter passes through badly (Anthropic's refusal fallback, Gemini's free tier).

## Decision

- Tasks name a **tier**, not a model: `cheap` (the everyday reader: short, structured answers) or `strong` (the
  second look when the cheap answer doesn't fit or is unsure, per ADR-0010's escalation). Each provider names
  its own model for each tier:

  | Provider                                  | cheap                                      | strong                                                                 |
  | ----------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------- |
  | Anthropic (own API, official SDK)         | Claude Haiku 5.5, thinking off, low effort | Claude Fable 5.2 (D13), medium effort, Anthropic's refusal fallback on |
  | Gemini (Interactions API, `store: false`) | gemini-3.5-flash-lite, minimal thinking    | gemini-helium, medium thinking                                         |
  | OpenRouter                                | anthropic/claude-haiku-5.5                 | anthropic/claude-fable-5.2                                             |

  Why: the cheap tier answers one-line JSON (a category, a pick from a list), where thinking only costs tokens
  and can eat a 40-token budget. The strong tier reads hard documents and photos, so it thinks; medium effort
  keeps one read well inside the daily cap. Gemini's picks are stable models with a free tier.

- Every provider with a key is used, in the order **Anthropic, Gemini, OpenRouter** (`AI_PROVIDER` names one to
  put first; `fake` and `off` work as before). A provider that fails hands the call to the next. One that is out
  of credit or refuses the key (401/402/403, or a 400 about credit or billing) is skipped for 10 minutes; one over
  its rate limit, for a minute.
- _Amended 2026-12-28:_ a rate limit rests only the model that hit it, for as long as the provider says (Gemini's strong model
  has 20 free calls a day). When no strong model is free, the cheap one answers: the callers' checks are the same.
- `AI_ROUTES` can still pin a task to a model as `provider:model` (e.g. `anthropic:claude-opus-5-6`); an old
  `vendor/model` value goes to OpenRouter.
- Cost is computed from each provider's token counts at list prices (OpenRouter reports its own), so the daily
  cap stays conservative even on a free tier. The ledger records the model that actually answered.
- Keys live only in `.env` / `.env.prod` (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`).

## Consequences

AI keeps working while any one account has credit. The fake model and every rule of ADR-0010 (structured output
only, content as data, the cap, the per-person share) are unchanged; only what sits behind `Model` changed.
