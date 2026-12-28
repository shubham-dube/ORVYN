import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Model, ModelHttpError } from '../src/modules/ai/model';
import {
  AnthropicModel,
  GeminiModel,
  priced,
  providersFrom,
  RouterModel,
  type Provider,
} from '../src/modules/ai/providers';

/** The providers behind the AI module (ADR-0030), against a local stand-in: no real key, no network. */

let server: Server;
let base = '';
const seen: { path: string; headers: Record<string, unknown>; body: any }[] = [];
let answer: (path: string) => { status: number; body: unknown } = () => ({ status: 500, body: {} });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null });
      const a = answer(req.url ?? '');
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const call = (
  model: string,
  parts: Parameters<Model['chat']>[0]['parts'] = [{ type: 'text', text: 'Payee: X' }],
) => ({
  model,
  system: 'Answer in JSON.',
  parts,
  maxTokens: 40,
  task: 'test',
});
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const PDF = 'data:application/pdf;base64,JVBERi0x';

describe('Claude, through Anthropic’s own API', () => {
  it('cheap: Haiku 5.5, thinking off at low effort, the asked budget; images and PDFs as base64 blocks', async () => {
    answer = () => ({
      status: 200,
      body: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: '{"pick":1}' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1000, output_tokens: 10 },
      },
    });
    const m = new AnthropicModel('sk-ant-test', base);
    const r = await m.chat(
      call(AnthropicModel.tiers.cheap, [
        { type: 'text', text: 'hi' },
        { type: 'image', dataUrl: PNG },
        { type: 'file', dataUrl: PDF, name: 'bill.pdf' },
      ]),
    );
    expect(r).toMatchObject({
      text: '{"pick":1}',
      inputTokens: 1000,
      outputTokens: 10,
      model: 'claude-haiku-5-5',
    });
    expect(r.costUsd).toBeCloseTo(0.000105, 9);
    const sent = seen.at(-1)!;
    expect(sent.path).toBe('/v1/messages');
    expect(sent.headers.authorization).toBe('Bearer sk-ant-test');
    expect(sent.body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 40,
      system: 'Answer in JSON.',
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
    });
    expect(sent.body.temperature).toBeUndefined();
    expect(sent.body.fallbacks).toBeUndefined();
    expect(sent.body.messages[0].content).toEqual([
      { type: 'text', text: 'hi' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      {
        type: 'document',
        title: 'bill.pdf',
        source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0x' },
      },
    ]);
  });

  it('strong: Fable 5.2 thinks (room for it), medium effort, with Anthropic’s refusal fallback; a refusal reads as no answer', async () => {
    answer = () => ({
      status: 200,
      body: {
        id: 'msg_2',
        type: 'message',
        role: 'assistant',
        model: 'claude-fable-5-2',
        content: [{ type: 'text', text: 'no' }],
        stop_reason: 'refusal',
        usage: { input_tokens: 10, output_tokens: 10 },
      },
    });
    const r = await new AnthropicModel('sk-ant-test', base).chat(call(AnthropicModel.tiers.strong));
    expect(r.text).toBe('');
    const sent = seen.at(-1)!;
    expect(sent.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(sent.body).toMatchObject({
      model: 'claude-fable-5-2',
      max_tokens: 16_040,
      output_config: { effort: 'medium' },
      fallbacks: 'default',
    });
    expect(sent.body.thinking).toBeUndefined();
  });

  it('an error keeps its status and words (to tell "out of credit" apart)', async () => {
    answer = () => ({
      status: 400,
      body: {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Your credit balance is too low' },
      },
    });
    const e = await new AnthropicModel('sk-ant-test', base).chat(call('claude-haiku-5-5')).catch((x) => x);
    expect(e).toBeInstanceOf(ModelHttpError);
    expect(e.status).toBe(400);
    expect(e.detail).toMatch(/credit balance/);
  });
});

describe('Gemini, through the Interactions API', () => {
  it('cheap: 3.5 Flash-Lite at minimal thinking; nothing stored; thought tokens count', async () => {
    answer = () => ({
      status: 200,
      body: {
        id: 'i1',
        model: 'gemini-3.5-flash-lite',
        status: 'completed',
        steps: [
          { type: 'thought', content: [] },
          { type: 'model_output', content: [{ type: 'text', text: '{"pick":2}' }] },
        ],
        usage: { total_input_tokens: 100, total_output_tokens: 5, total_thought_tokens: 20 },
      },
    });
    const r = await new GeminiModel(base, 'g-key').chat(
      call(GeminiModel.tiers.cheap, [
        { type: 'text', text: 'hi' },
        { type: 'image', dataUrl: PNG },
        { type: 'file', dataUrl: PDF, name: 'bill.pdf' },
      ]),
    );
    expect(r).toMatchObject({ text: '{"pick":2}', inputTokens: 100, outputTokens: 25 });
    expect(r.costUsd).toBeCloseTo((100 * 0.3 + 25 * 2.5) / 1e6, 12);
    const sent = seen.at(-1)!;
    expect(sent.path).toBe('/interactions');
    expect(sent.headers['x-goog-api-key']).toBe('g-key');
    expect(sent.body).toMatchObject({
      model: 'gemini-3.5-flash-lite',
      system_instruction: 'Answer in JSON.',
      store: false,
      generation_config: { max_output_tokens: 40 + 1024, thinking_level: 'minimal' },
    });
    expect(sent.body.input).toEqual([
      { type: 'text', text: 'hi' },
      { type: 'image', data: 'iVBORw0KGgo=', mime_type: 'image/png' },
      { type: 'document', data: 'JVBERi0x', mime_type: 'application/pdf' },
    ]);
  });

  it('strong: Helium at medium thinking, with room for it', async () => {
    answer = () => ({ status: 200, body: { steps: [], usage: {} } });
    await new GeminiModel(base, 'g-key').chat(call(GeminiModel.tiers.strong));
    expect(seen.at(-1)!.body.generation_config).toEqual({
      max_output_tokens: 40 + 8192,
      thinking_level: 'medium',
    });
  });
});

describe('the order providers are tried in', () => {
  const stub = (
    name: Provider['name'],
    run: (model: string) => string | Error,
  ): Provider & { asked: string[] } => {
    const asked: string[] = [];
    return {
      name,
      tiers: { cheap: `${name}-cheap`, strong: `${name}-strong` },
      asked,
      model: {
        chat: async (o) => {
          asked.push(o.model);
          const r = run(o.model);
          if (r instanceof Error) throw r;
          return { text: r, inputTokens: 1, outputTokens: 1, costUsd: 0, model: o.model };
        },
      },
    };
  };

  it('a provider out of credit hands the call on, and is left alone for a while', async () => {
    const a = stub('anthropic', () => new ModelHttpError(400, 'Your credit balance is too low'));
    const g = stub('gemini', () => '{"ok":true}');
    const router = new RouterModel([a, g]);
    let t = 0;
    router.now = () => t;
    expect((await router.chat(call('cheap'))).model).toBe('gemini-cheap');
    expect(a.asked).toEqual(['anthropic-cheap']);
    await router.chat(call('strong'));
    expect(a.asked).toHaveLength(1); // resting
    expect(g.asked).toEqual(['gemini-cheap', 'gemini-strong']);
    t = 11 * 60_000;
    await router.chat(call('cheap'));
    expect(a.asked).toHaveLength(2); // tried again later
  });

  it('when every provider fails, the last failure is what the caller sees (so a timeout is still retried once)', async () => {
    const router = new RouterModel([
      stub('anthropic', () => new ModelHttpError(503)),
      stub('gemini', () => new ModelHttpError(429)),
    ]);
    const e = await router.chat(call('cheap')).catch((x) => x);
    expect(e.status).toBe(429);
  });

  it('a rate limit rests one model for as long as it says; the cheap one answers for the strong one', async () => {
    const day = 'Rate limit exceeded (limit: 20 requests per day). Please retry in 11h27m51s or upgrade';
    const g = stub('gemini', (m) => (m.endsWith('strong') ? new ModelHttpError(429, day) : 'x'));
    const router = new RouterModel([g]);
    let t = 0;
    router.now = () => t;
    expect((await router.chat(call('strong'))).model).toBe('gemini-cheap');
    expect(router.up('strong')).toBe(false);
    expect(router.up('cheap')).toBe(true);
    t = 3 * 3_600_000;
    await router.chat(call('strong'));
    expect(g.asked).toEqual(['gemini-strong', 'gemini-cheap', 'gemini-cheap']);
    t = 12 * 3_600_000;
    expect(router.up('strong')).toBe(true);
    expect(new ModelHttpError(429, day).retryMs).toBe(41_271_000);
    expect(new ModelHttpError(429, 'Please retry in 8.5s.').retryMs).toBe(8500);
    expect(new ModelHttpError(429, 'busy').retryMs).toBeNull();
  });

  it('a limit that passes in seconds is what the caller sees, not the empty purse after it', async () => {
    const router = new RouterModel([
      stub('gemini', () => new ModelHttpError(429, 'Please retry in 8s')),
      stub('anthropic', () => new ModelHttpError(402)),
    ]);
    const e = await router.chat(call('cheap')).catch((x) => x);
    expect(e.retryMs).toBe(8000);
  });

  it('a pinned route goes only to its provider; an old "vendor/model" route to OpenRouter', async () => {
    const a = stub('anthropic', () => 'x');
    const o = stub('openrouter', () => 'x');
    const router = new RouterModel([a, o]);
    await router.chat(call('anthropic:claude-opus-5-6'));
    await router.chat(call('anthropic/claude-haiku-5.5'));
    expect(a.asked).toEqual(['claude-opus-5-6']);
    expect(o.asked).toEqual(['anthropic/claude-haiku-5.5']);
    await expect(router.chat(call('gemini:gemini-4-carbon'))).rejects.toBeInstanceOf(ModelHttpError);
  });

  it('every provider with a key, Anthropic first unless one is named', () => {
    const env = {
      ANTHROPIC_API_KEY: 'a',
      GEMINI_API_KEY: 'g',
      GEMINI_URL: base,
      OPENROUTER_API_KEY: 'o',
      OPENROUTER_URL: base,
    };
    expect(providersFrom(env).map((p) => p.name)).toEqual(['anthropic', 'gemini', 'openrouter']);
    expect(providersFrom(env, 'gemini').map((p) => p.name)).toEqual(['gemini', 'anthropic', 'openrouter']);
    expect(
      providersFrom({ ...env, ANTHROPIC_API_KEY: '', OPENROUTER_API_KEY: '' }).map((p) => p.name),
    ).toEqual(['gemini']);
  });

  it('prices by model, and an unknown model at the safe $15 a million', () => {
    expect(priced('claude-fable-5-2', 1e6, 0)).toBe(8);
    expect(priced('claude-haiku-5-5', 0, 1e6)).toBe(0.5);
    expect(priced('gemini-helium', 1e6, 1e6)).toBe(9);
    expect(priced('mystery', 1e6, 0)).toBe(15);
  });
});
