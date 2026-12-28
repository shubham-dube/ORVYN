import Anthropic from '@anthropic-ai/sdk';
import { Logger } from '@nestjs/common';
import type { Model, ModelReply } from './model';
import { ModelHttpError, MODEL_TIMEOUT_MS } from './model';

/**
 * The model providers ORVYN can talk to (ADR-0030). A task asks for a tier: `cheap` (the everyday reader: short,
 * structured answers) or `strong` (the second look when the cheap answer doesn't fit or is unsure). Each provider
 * names its own model for each tier. Providers are tried in order; one that fails (out of credit, down, over its
 * limit) hands the call to the next, and one out of credit is skipped for a while.
 */
export type Tier = 'cheap' | 'strong';
export type ProviderName = 'anthropic' | 'gemini' | 'openrouter';
type Call = Parameters<Model['chat']>[0];

/** USD per million tokens, [input, output], by model-ID prefix (first match wins). List prices, so the cap errs safe. */
const PRICES: [string, number, number][] = [
  ['claude-fable-5', 8, 40],
  ['claude-mythos-5', 8, 40],
  ['claude-opus-5', 4, 20],
  ['claude-opus-4', 5, 25],
  ['claude-sonnet-5', 2, 10],
  ['claude-sonnet-4', 3, 15],
  ['claude-haiku-5', 0.1, 0.5],
  ['claude-haiku-4', 1, 5],
  ['gemini-3.5-flash-lite', 0.3, 2.5],
  ['gemini-3.1-flash-lite', 0.25, 1.5],
  ['gemini-helium', 1.5, 7.5],
  ['gemini-4-hydrogen', 1.5, 7.5],
  ['gemini-4-neon', 3, 15],
  ['gemini-4-carbon', 4, 20],
  ['gemini-3.8-flash', 0.75, 3.75],
  ['gemini-3.6-flash', 0.75, 3.75],
];
export function priced(model: string, input: number, output: number): number {
  const p = PRICES.find(([prefix]) => model.startsWith(prefix));
  const [i, o] = p ? [p[1], p[2]] : [15, 15]; // unknown: the conservative $15/M
  return (input * i + output * o) / 1_000_000;
}

const dataOf = (dataUrl: string) => {
  const m = /^data:([^;,]+)(?:;[^,]*)?,(.*)$/s.exec(dataUrl);
  return { mime: m?.[1] ?? 'application/octet-stream', data: m?.[2] ?? '' };
};

/**
 * Claude, through Anthropic's own SDK.
 * - cheap: Claude Haiku 5.5. Thinking off at low effort: these are one-line structured answers, and thinking would
 *   eat a 40-token budget.
 * - strong: Claude Fable 5.2 (D13: Fable for Drop's second look). Thinking is always on there, so the output budget
 *   gets room for it; medium effort keeps a hard document read inside the daily cap. A refusal on Fable falls back
 *   server-side to the model Anthropic picks.
 */
export class AnthropicModel implements Model {
  static readonly tiers: Record<Tier, string> = { cheap: 'claude-haiku-5-5', strong: 'claude-fable-5-2' };
  private readonly client: Anthropic;

  constructor(key: string, baseURL?: string) {
    // our own retry and failover sit above this, so the SDK doesn't retry on its own
    this.client = new Anthropic({ apiKey: key, maxRetries: 0, ...(baseURL ? { baseURL } : {}) });
  }

  async chat(o: Call): Promise<ModelReply> {
    const fable = o.model.startsWith('claude-fable') || o.model.startsWith('claude-mythos');
    const thinks = fable || !o.model.startsWith('claude-haiku');
    const content: Anthropic.Beta.BetaContentBlockParam[] = o.parts.map((p) => {
      if (p.type === 'text') return { type: 'text', text: p.text };
      const { mime, data } = dataOf(p.dataUrl);
      return p.type === 'file'
        ? { type: 'document', title: p.name, source: { type: 'base64', media_type: 'application/pdf', data } }
        : {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mime as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif',
              data,
            },
          };
    });
    try {
      const r = await this.client.beta.messages.create(
        {
          model: o.model,
          max_tokens: thinks ? o.maxTokens + 16_000 : o.maxTokens,
          system: o.system,
          messages: [{ role: 'user', content }],
          ...(thinks
            ? { output_config: { effort: 'medium' as const } }
            : { thinking: { type: 'disabled' as const }, output_config: { effort: 'low' as const } }),
          ...(fable ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { timeout: thinks ? 150_000 : MODEL_TIMEOUT_MS },
      );
      const text =
        r.stop_reason === 'refusal'
          ? ''
          : r.content
              .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
              .map((b) => b.text)
              .join('');
      const i =
        r.usage.input_tokens +
        (r.usage.cache_read_input_tokens ?? 0) +
        (r.usage.cache_creation_input_tokens ?? 0);
      const out = r.usage.output_tokens;
      return { text, inputTokens: i, outputTokens: out, costUsd: priced(r.model, i, out), model: r.model };
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw new ModelHttpError(e.status ?? 503, e.message);
      throw e;
    }
  }
}

/**
 * Gemini, through Google's Interactions API (generateContent is the legacy one). Nothing is stored on Google's side.
 * - cheap: gemini-3.5-flash-lite at minimal thinking (stable, the cheapest current Flash, free tier).
 * - strong: gemini-helium at medium thinking (the balanced Gemini 4 model, free tier).
 * Thought tokens count against the output budget, so it gets room for them.
 */
export class GeminiModel implements Model {
  static readonly tiers: Record<Tier, string> = { cheap: 'gemini-3.5-flash-lite', strong: 'gemini-helium' };

  constructor(
    private readonly url: string,
    private readonly key: string,
  ) {}

  async chat(o: Call): Promise<ModelReply> {
    const light = o.model.includes('flash-lite') || o.model.includes('helium');
    const strong = o.model === GeminiModel.tiers.strong || o.model.startsWith('gemini-4');
    const input = o.parts.map((p) => {
      if (p.type === 'text') return { type: 'text', text: p.text };
      const { mime, data } = dataOf(p.dataUrl);
      return p.type === 'file'
        ? { type: 'document', data, mime_type: 'application/pdf' }
        : { type: 'image', data, mime_type: mime };
    });
    const r = await fetch(`${this.url}/interactions`, {
      signal: AbortSignal.timeout(strong ? 150_000 : MODEL_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'x-goog-api-key': this.key,
        'content-type': 'application/json',
        'api-revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: o.model,
        system_instruction: o.system,
        input,
        store: false,
        generation_config: {
          max_output_tokens: o.maxTokens + (strong ? 8_192 : 1_024),
          thinking_level: strong ? 'medium' : light ? 'minimal' : 'low',
        },
      }),
    });
    if (!r.ok) throw new ModelHttpError(r.status, (await r.text().catch(() => '')).slice(0, 300));
    const j = (await r.json()) as {
      model?: string;
      steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
      usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number };
    };
    const text = (j.steps ?? [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('');
    const i = j.usage?.total_input_tokens ?? 0;
    const out = (j.usage?.total_output_tokens ?? 0) + (j.usage?.total_thought_tokens ?? 0);
    return {
      text,
      inputTokens: i,
      outputTokens: out,
      costUsd: priced(o.model, i, out),
      model: j.model ?? o.model,
    };
  }
}

/** OpenRouter (ADR-0010's first provider): the same two Claude models, through OpenRouter's key. */
export class OpenRouterModel implements Model {
  static readonly tiers: Record<Tier, string> = {
    cheap: 'anthropic/claude-haiku-5.5',
    strong: 'anthropic/claude-fable-5.2',
  };

  constructor(
    private readonly url: string,
    private readonly key: string,
  ) {}

  async chat(o: Call): Promise<ModelReply> {
    const content = o.parts.map((p) =>
      p.type === 'text'
        ? { type: 'text', text: p.text }
        : p.type === 'file'
          ? { type: 'file', file: { filename: p.name, file_data: p.dataUrl } }
          : { type: 'image_url', image_url: { url: p.dataUrl } },
    );
    const r = await fetch(`${this.url}/chat/completions`, {
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.key}`,
        'content-type': 'application/json',
        'x-title': 'ORVYN',
      },
      body: JSON.stringify({
        model: o.model,
        max_tokens: o.maxTokens,
        usage: { include: true },
        messages: [
          { role: 'system', content: o.system },
          { role: 'user', content },
        ],
      }),
    });
    if (!r.ok) throw new ModelHttpError(r.status);
    const j = (await r.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    };
    const i = j.usage?.prompt_tokens ?? 0;
    const out = j.usage?.completion_tokens ?? 0;
    return {
      text: j.choices?.[0]?.message?.content ?? '',
      inputTokens: i,
      outputTokens: out,
      costUsd: j.usage?.cost ?? ((i + out) * 15) / 1_000_000,
      model: o.model,
    };
  }
}

export interface Provider {
  name: ProviderName;
  model: Model;
  tiers: Record<Tier, string>;
}

/** Out of credit or refused the key: skip it for a while. Over its rate limit: a short while. */
const NO_MONEY_MS = 10 * 60_000;
const BUSY_MS = 60_000;

/**
 * Tries the providers in order. A route is a tier (`cheap`, `strong`), which every provider answers with its own
 * model, or a pinned `provider:model` (from AI_ROUTES), which only that provider answers.
 */
export class RouterModel implements Model {
  private readonly log = new Logger('ai');
  /** a provider without credit rests as a whole; a rate limit is one model's ("gemini:gemini-helium") */
  private readonly resting = new Map<string, number>();
  now: () => number = Date.now;

  constructor(readonly providers: Provider[]) {}

  private plan(route: string): { p: Provider; model: string }[] {
    if (route === 'cheap' || route === 'strong')
      return this.providers.map((p) => ({ p, model: p.tiers[route] }));
    const at = route.indexOf(':');
    const name = at > 0 ? route.slice(0, at) : 'openrouter'; // an old OpenRouter-style "vendor/model" route
    const model = at > 0 ? route.slice(at + 1) : route;
    return this.providers.filter((p) => p.name === name).map((p) => ({ p, model }));
  }

  private awake({ p, model }: { p: Provider; model: string }): boolean {
    return [p.name, `${p.name}:${model}`].every((k) => (this.resting.get(k) ?? 0) <= this.now());
  }
  /** Is there a model for this route that is not resting? */
  up(route: string): boolean {
    return this.plan(route).some((x) => this.awake(x));
  }

  async chat(o: Call): Promise<ModelReply> {
    // the strong models have small daily limits: a cheaper one answers then, the caller's checks are the same
    const plan = [...this.plan(o.model), ...(o.model === 'strong' ? this.plan('cheap') : [])];
    if (!plan.length) throw new ModelHttpError(503, `no provider for ${o.model}`);
    const awake = plan.filter((x) => this.awake(x));
    let last: unknown;
    for (const { p, model } of awake.length ? awake : plan) {
      try {
        return await p.model.chat({ ...o, model });
      } catch (e) {
        // what the caller sees is the failure worth waiting for, if there is one
        if (!(last instanceof ModelHttpError && last.retryMs && last.retryMs < BUSY_MS)) last = e;
        const rest = restFor(e);
        if (rest)
          this.resting.set(
            (e as ModelHttpError).status === 429 ? `${p.name}:${model}` : p.name,
            this.now() + rest,
          );
        this.log.warn(
          `${p.name} failed (${(e as Error).message})${plan.length > 1 ? '; trying the next' : ''}`,
        );
      }
    }
    throw last;
  }
}

function restFor(e: unknown): number {
  if (!(e instanceof ModelHttpError)) return 0;
  if (e.status === 401 || e.status === 402 || e.status === 403) return NO_MONEY_MS;
  if (e.status === 400 && /credit|billing|balance|quota/i.test(e.detail)) return NO_MONEY_MS;
  if (e.status === 429) return Math.min(e.retryMs ?? BUSY_MS, 24 * 3_600_000);
  return 0;
}

/** The providers that have a key, `first` (if named) at the front. */
export function providersFrom(
  env: {
    ANTHROPIC_API_KEY: string;
    GEMINI_API_KEY: string;
    GEMINI_URL: string;
    OPENROUTER_API_KEY: string;
    OPENROUTER_URL: string;
  },
  first?: ProviderName,
): Provider[] {
  const all: Provider[] = [];
  if (env.ANTHROPIC_API_KEY)
    all.push({
      name: 'anthropic',
      model: new AnthropicModel(env.ANTHROPIC_API_KEY),
      tiers: AnthropicModel.tiers,
    });
  if (env.GEMINI_API_KEY)
    all.push({
      name: 'gemini',
      model: new GeminiModel(env.GEMINI_URL, env.GEMINI_API_KEY),
      tiers: GeminiModel.tiers,
    });
  if (env.OPENROUTER_API_KEY)
    all.push({
      name: 'openrouter',
      model: new OpenRouterModel(env.OPENROUTER_URL, env.OPENROUTER_API_KEY),
      tiers: OpenRouterModel.tiers,
    });
  return first ? [...all.filter((p) => p.name === first), ...all.filter((p) => p.name !== first)] : all;
}
