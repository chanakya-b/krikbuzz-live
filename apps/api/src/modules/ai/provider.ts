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
  /** False while every model is paused or this minute's request budget is spent. */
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
/** Most answers take one to two seconds. Past this, a second model is likely to be quicker than waiting. */
const HEDGE_MS = 2500;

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
  const limit = env.AI_REQUESTS_PER_MINUTE;
  /** Background work has its own cap, so it can neither crowd out people nor be starved by them. */
  const backgroundLimit = Math.max(1, Math.floor(limit * 0.6));
  const call = kind === 'gemini' ? gemini : openai;

  /** Providers count requests per model, so each model has its own budget and its own circuit breaker. */
  interface Model { name: string; calls: { at: number; background: boolean }[]; failures: number; pausedUntil: number }
  const models: Model[] = [...new Set([model, fallback])].filter((m) => m !== undefined).map((name) => ({ name, calls: [], failures: 0, pausedUntil: 0 }));
  const isPaused = (m: Model) => Date.now() < m.pausedUntil;
  const usable = (m: Model, background: boolean) => {
    const cutoff = Date.now() - 60_000;
    m.calls = m.calls.filter((c) => c.at > cutoff);
    return !isPaused(m) && m.calls.length < limit && (!background || m.calls.filter((c) => c.background).length < backgroundLimit);
  };
  /** The least used model that may be called now. Ties go to the main one. */
  const pick = (background: boolean, except?: Model) =>
    models.filter((m) => m !== except && usable(m, background)).sort((a, b) => a.calls.length - b.calls.length)[0];

  async function use(m: Model, req: CompletionRequest) {
    m.calls.push({ at: Date.now(), background: !!req.background });
    try {
      const text = await call(base, m.name, key!, req);
      m.failures = 0;
      return text;
    } catch (err) {
      if (err instanceof AiBlockedError) throw err;
      const { status, retryAfterMs } = err as { status?: number; retryAfterMs?: number };
      const rateLimited = status === 429;
      if (rateLimited || ++m.failures >= MAX_FAILURES) {
        m.failures = 0;
        const pauseMs = rateLimited && retryAfterMs ? Math.min(Math.max(retryAfterMs, 1000), 10 * COOL_DOWN_MS) : COOL_DOWN_MS;
        m.pausedUntil = Date.now() + pauseMs;
        logger.warn({ model: m.name, pauseMs, rateLimited }, 'AI model paused');
      }
      throw err;
    }
  }

  logger.info({ provider: kind, models: models.map((m) => m.name) }, 'AI provider configured');
  return {
    get paused() { return models.every(isPaused); },
    get available() { return !!pick(false); },
    get availableInBackground() { return !!pick(true); },
    /** Asks one model, and a second if the first fails or is slow. The first good answer wins. */
    async complete(req) {
      const first = pick(!!req.background);
      if (!first) throw new Error('AI request budget is spent for now');
      let hedge: NodeJS.Timeout | undefined;
      return new Promise<string>((resolve, reject) => {
        let open = 0;
        let second: Model | undefined;
        const run = (m: Model) => {
          open++;
          use(m, req).then(resolve, (err) => {
            open--;
            if (err instanceof AiBlockedError) return reject(err);
            if (!startSecond() && open === 0) reject(err);
          });
        };
        const startSecond = () => {
          if (second) return false;
          second = pick(!!req.background, first);
          if (second) run(second);
          return !!second;
        };
        hedge = setTimeout(startSecond, HEDGE_MS);
        run(first);
      }).finally(() => clearTimeout(hedge));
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
