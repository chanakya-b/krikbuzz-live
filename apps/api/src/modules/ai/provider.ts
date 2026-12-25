import type { Env } from '../../config/env';
import { logger } from '../../config/logger';

export interface CompletionRequest {
  system: string;
  user: string;
  timeoutMs: number;
}
export interface AiProvider {
  /** False while the circuit breaker is open. */
  readonly available: boolean;
  /** Resolves with JSON text. Rejects on any failure; callers always have a fallback. */
  complete(req: CompletionRequest): Promise<string>;
}
/** The provider refused the content itself, which is different from being unavailable. */
export class AiBlockedError extends Error {}

const DEFAULTS = {
  gemini: { model: 'gemini-flash-lite-latest', base: 'https://generativelanguage.googleapis.com/v1beta' },
  openai: { model: 'gpt-4o-mini', base: 'https://api.openai.com/v1' },
};
const MAX_FAILURES = 3;
const COOL_DOWN_MS = 60_000;

export function extractJson(text: string): unknown {
  const body = text.replace(/^\s*```(?:json)?|```\s*$/g, '').trim();
  return JSON.parse(body);
}

export function createProvider(env: Env): AiProvider | null {
  const { AI_PROVIDER: kind, AI_API_KEY: key } = env;
  if (!kind || !key) {
    logger.info('No AI provider configured: using labelled fallbacks');
    return null;
  }
  const model = env.AI_MODEL ?? DEFAULTS[kind].model;
  const base = (env.AI_BASE_URL ?? DEFAULTS[kind].base).replace(/\/$/, '');
  let failures = 0;
  let openUntil = 0;

  const call = kind === 'gemini' ? gemini : openai;
  logger.info({ provider: kind, model }, 'AI provider configured');
  return {
    get available() { return Date.now() >= openUntil; },
    async complete(req) {
      try {
        const text = await call(base, model, key, req);
        failures = 0;
        return text;
      } catch (err) {
        if (err instanceof AiBlockedError) throw err;
        const rateLimited = (err as { status?: number }).status === 429;
        if (rateLimited || ++failures >= MAX_FAILURES) {
          failures = 0;
          openUntil = Date.now() + COOL_DOWN_MS;
          logger.warn({ coolDownMs: COOL_DOWN_MS, rateLimited }, 'AI provider paused');
        }
        throw err;
      }
    },
  };
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
  });
  // The body may echo the request, so only the status is reported.
  if (!res.ok) throw Object.assign(new Error(`AI provider returned HTTP ${res.status}`), { status: res.status });
  return res.json() as Promise<any>;
}

async function gemini(base: string, model: string, key: string, r: CompletionRequest) {
  const data = await post(`${base}/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, {
    systemInstruction: { parts: [{ text: r.system }] },
    contents: [{ role: 'user', parts: [{ text: r.user }] }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 2048, responseMimeType: 'application/json' },
  }, r.timeoutMs);
  const candidate = data.candidates?.[0];
  if (data.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new AiBlockedError('Content blocked by provider');
  const text = candidate?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('');
  if (!text) throw new Error('AI provider returned no text');
  return text as string;
}

async function openai(base: string, model: string, key: string, r: CompletionRequest) {
  const data = await post(`${base}/chat/completions`, { authorization: `Bearer ${key}` }, {
    model, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.user }],
  }, r.timeoutMs);
  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'content_filter') throw new AiBlockedError('Content blocked by provider');
  const text = choice?.message?.content;
  if (!text) throw new Error('AI provider returned no text');
  return text as string;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const numbersIn = (s: string): string[] => [
  ...(s.match(/\d+(?:\.\d+)?/g) ?? []),
  ...(s.toLowerCase().match(new RegExp(`\\b(${WORDS.slice(2).join('|')})\\b`, 'g')) ?? []).map((w) => String(WORDS.indexOf(w))),
];
/** True when every figure in the text also appears in the facts it was written from. */
export function numbersAreGrounded(text: string, facts: string): boolean {
  const known = new Set(numbersIn(facts).map(Number));
  return numbersIn(text).every((n) => known.has(Number(n)));
}
