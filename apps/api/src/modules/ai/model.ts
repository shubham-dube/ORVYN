/** What the AI module and its providers share (kept apart so providers.ts and ai.service.ts don't import each other). */

/** A part of what is sent: text, or an image (data URL). */
export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; dataUrl: string; name?: string }
  /** a document the model reads itself (a PDF) */
  | { type: 'file'; dataUrl: string; name: string };

export interface ModelReply {
  text: string;
  /** the model that actually answered (a provider may fall back to another) */
  model?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface Model {
  chat(o: {
    model: string;
    system: string;
    parts: Part[];
    maxTokens: number;
    task: string;
  }): Promise<ModelReply>;
  /** Is a model for this route free to answer now? Not said = yes. */
  up?(route: string): boolean;
}

/** A model call that takes longer than this is given up on (and retried once if it looks transient). */
export const MODEL_TIMEOUT_MS = 45_000;

/** The provider answered with an error status. 408, 429 and 5xx are worth one more try; others are not. */
export class ModelHttpError extends Error {
  constructor(
    readonly status: number,
    /** the provider's words, for the log and to tell "out of credit" from a bad request (never shown to people) */
    readonly detail = '',
  ) {
    super(`model call failed: ${status}`);
  }
  get transient() {
    return this.status === 408 || this.status === 429 || this.status >= 500;
  }
  /** How long the provider says to wait ("Please retry in 11h27m51s", "in 8.2s"), in ms. */
  get retryMs(): number | null {
    const m = /retry (?:in|after) (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i.exec(this.detail);
    const ms = m ? (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) * 1000 : 0;
    return ms > 0 ? ms : null;
  }
}
