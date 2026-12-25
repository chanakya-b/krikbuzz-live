import type { Env } from '../../config/env';
import { logger } from '../../config/logger';

export interface CompletionRequest {
  system: string;
  user: string;
  timeoutMs: number;
  /** Background work may not use the share of the budget kept for people waiting on a reply. */
  background?: boolean;
}
export interface AiProvider {
  /** False while the provider is paused or this minute's request budget is spent. */
  readonly available: boolean;
  /** False while the provider is paused. Background work can wait for budget, but not for this. */
  readonly paused: boolean;
  /** Whether background work may make a call now. */
  readonly availableInBackground: boolean;
  /** Resolves with JSON text. Rejects on any failure; callers always have a fallback. */
  complete(req: CompletionRequest): Promise<string>;
}
/** The provider refused the content itself, which is different from being unavailable. */
export class AiBlockedError extends Error {}

const DEFAULTS = {
  gemini: { model: 'gemini-3.1-flash-lite', fallback: 'gemini-flash-lite-latest', base: 'https://generativelanguage.googleapis.com/v1beta' },
  openai: { model: 'gpt-4o-mini', fallback: undefined, base: 'https://api.openai.com/v1' },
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
  const fallback = env.AI_FALLBACK_MODEL ?? DEFAULTS[kind].fallback;
  const base = (env.AI_BASE_URL ?? DEFAULTS[kind].base).replace(/\/$/, '');
  let failures = 0;
  let openUntil = 0;
  const limit = env.AI_REQUESTS_PER_MINUTE;
  const backgroundLimit = Math.max(1, Math.floor(limit / 2));
  let recent: { at: number; background: boolean }[] = [];
  /** Background work has its own cap, so it can neither crowd out people nor be starved by them. */
  const hasBudget = (background: boolean) => {
    const cutoff = Date.now() - 60_000;
    recent = recent.filter((r) => r.at > cutoff);
    return recent.length < limit && (!background || recent.filter((r) => r.background).length < backgroundLimit);
  };
  const isPaused = () => Date.now() < openUntil;

  const call = kind === 'gemini' ? gemini : openai;
  /** A busy or rate-limited model gets one quick retry on a second model, which has its own quota. */
  const attempt = async (req: CompletionRequest) => {
    try {
      return await call(base, model, key, req);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0;
      if (!fallback || fallback === model || !(status === 429 || status >= 500)) throw err;
      logger.info({ status, model, fallback }, 'AI model busy, trying the fallback model');
      return call(base, fallback, key, req);
    }
  };
  logger.info({ provider: kind, model, fallback }, 'AI provider configured');
  return {
    get paused() { return isPaused(); },
    get available() { return !isPaused() && hasBudget(false); },
    get availableInBackground() { return !isPaused() && hasBudget(true); },
    async complete(req) {
      if (isPaused() || !hasBudget(!!req.background)) throw new Error('AI request budget is spent for now');
      recent.push({ at: Date.now(), background: !!req.background });
      try {
        const text = await attempt(req);
        failures = 0;
        return text;
      } catch (err) {
        if (err instanceof AiBlockedError) throw err;
        const { status, retryAfterMs } = err as { status?: number; retryAfterMs?: number };
        const rateLimited = status === 429;
        if (rateLimited || ++failures >= MAX_FAILURES) {
          failures = 0;
          const pauseMs = rateLimited && retryAfterMs ? Math.min(Math.max(retryAfterMs, 1000), 10 * COOL_DOWN_MS) : COOL_DOWN_MS;
          openUntil = Date.now() + pauseMs;
          logger.warn({ pauseMs, rateLimited }, 'AI provider paused');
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
  if (!res.ok) {
    throw Object.assign(new Error(`AI provider returned HTTP ${res.status}`), { status: res.status, retryAfterMs: await retryDelay(res) });
  }
  return res.json() as Promise<any>;
}

/** Gemini puts the wait in the error body ("37s"); most others use a Retry-After header. */
async function retryDelay(res: Response): Promise<number | undefined> {
  const header = Number(res.headers.get('retry-after'));
  if (header > 0) return header * 1000;
  const body = (await res.json().catch(() => null)) as { error?: { details?: { retryDelay?: string }[] } } | null;
  const seconds = parseFloat(body?.error?.details?.find((d) => d.retryDelay)?.retryDelay ?? '');
  return seconds > 0 ? seconds * 1000 : undefined;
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
