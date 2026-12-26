import type { Env } from '../../config/env';
import { logger } from '../../config/logger';

export interface CompletionRequest {
  system: string;
  user: string;
  timeoutMs: number;
  /** Background work may not use the share of the budget kept for people waiting on a reply. */
  background?: boolean;
  /** Higher is more varied. */
  temperature?: number;
}
export interface AiProvider {
  /** False while every model is paused or this minute's request budget is spent. */
  readonly available: boolean;
  /** True when no model is expected back within a minute, for example because the daily quota is spent. */
  readonly paused: boolean;
  /** Whether background work may make a call now. */
  readonly availableInBackground: boolean;
  /** Resolves with JSON text. Rejects on any failure; callers always have a fallback. */
  complete(req: CompletionRequest): Promise<string>;
}
/** The provider refused the content itself, which is different from being unavailable. */
export class AiBlockedError extends Error {}

interface ModelInfo {
  name: string;
  /** Lower tiers are used first. Every model has its own free quota, so later tiers take over when earlier ones run out. */
  tier: number;
  /** Too small a quota for commentary: kept for questions and moderation. */
  peopleOnly?: boolean;
}
const DEFAULTS: Record<'gemini' | 'openai', { models: ModelInfo[]; base: string }> = {
  gemini: {
    models: [
      { name: 'gemini-3.1-flash-lite', tier: 0 }, { name: 'gemini-flash-lite-latest', tier: 0 },
      { name: 'gemma-4-26b-a4b-it', tier: 1 }, { name: 'gemini-3-flash-preview', tier: 2, peopleOnly: true },
    ],
    base: 'https://generativelanguage.googleapis.com/v1beta',
  },
  openai: { models: [{ name: 'gpt-4o-mini', tier: 0 }], base: 'https://api.openai.com/v1' },
};
const MAX_FAILURES = 3;
const COOL_DOWN_MS = 60_000;
/** An overloaded model is often back within seconds. */
const BUSY_MS = 8000;
const MAX_ATTEMPTS = 4;
/** Most answers take one to two seconds. Past this, a second model is likely to be quicker than waiting. */
const HEDGE_MS = { people: 2500, background: 4000 };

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
  const chosen = [env.AI_MODEL, ...(env.AI_FALLBACK_MODEL?.split(',').map((m) => m.trim()) ?? [])].filter((m): m is string => !!m);
  const known = DEFAULTS[kind].models;
  // Naming a model replaces the main one; naming fallbacks replaces the rest.
  const wanted: ModelInfo[] = [
    ...chosen.map((name, i) => ({ name, tier: i < 2 ? 0 : 1 })),
    ...(env.AI_FALLBACK_MODEL ? [] : known.slice(env.AI_MODEL ? 1 : 0)),
    ...(env.AI_FALLBACK_MODEL && !env.AI_MODEL ? known.slice(0, 1) : []),
  ];
  const base = (env.AI_BASE_URL ?? DEFAULTS[kind].base).replace(/\/$/, '');
  const limit = env.AI_REQUESTS_PER_MINUTE;
  /** Background work has its own cap, so it can neither crowd out people nor be starved by them. */
  const backgroundLimit = Math.max(1, Math.floor(limit * 0.7));
  const call = kind === 'gemini' ? gemini : openai;

  /** Providers count requests per model, so each model has its own budget and its own circuit breaker. */
  interface Model extends ModelInfo { calls: { at: number; background: boolean }[]; failures: number; pausedUntil: number }
  const models: Model[] = wanted.filter((m, i) => wanted.findIndex((x) => x.name === m.name) === i).map((m) => ({ ...m, calls: [], failures: 0, pausedUntil: 0 }));
  const isPaused = (m: Model) => Date.now() < m.pausedUntil;
  const usable = (m: Model, background: boolean) => {
    const cutoff = Date.now() - 60_000;
    m.calls = m.calls.filter((c) => c.at > cutoff);
    return !isPaused(m) && !(background && m.peopleOnly) && m.calls.length < limit && (!background || m.calls.filter((c) => c.background).length < backgroundLimit);
  };
  /** The least used model of the first tier that may be called now. Ties go to the main one. */
  const pick = (background: boolean, tried: Model[] = []) =>
    models.filter((m) => !tried.includes(m) && usable(m, background)).sort((a, b) => a.tier - b.tier || a.calls.length - b.calls.length)[0];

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
        const pauseMs = rateLimited && retryAfterMs ? Math.min(Math.max(retryAfterMs, 1000), 10 * COOL_DOWN_MS) : status === 503 ? BUSY_MS : COOL_DOWN_MS;
        m.pausedUntil = Date.now() + pauseMs;
        logger.warn({ model: m.name, pauseMs, rateLimited }, 'AI model paused');
      }
      throw err;
    }
  }

  logger.info({ provider: kind, models: models.map((m) => m.name) }, 'AI provider configured');
  return {
    get paused() { return models.filter((m) => !m.peopleOnly).every((m) => m.pausedUntil - Date.now() > COOL_DOWN_MS); },
    get available() { return !!pick(false); },
    get availableInBackground() { return !!pick(true); },
    /** Asks one model, then others if it fails or is slow. The first good answer wins. */
    async complete(req) {
      const background = !!req.background;
      const first = pick(background);
      if (!first) throw new Error('AI request budget is spent for now');
      let hedge: NodeJS.Timeout | undefined;
      return new Promise<string>((resolve, reject) => {
        const tried: Model[] = [];
        let open = 0;
        const run = (m: Model) => {
          tried.push(m);
          open++;
          use(m, req).then(resolve, (err) => {
            open--;
            if (err instanceof AiBlockedError) return reject(err);
            if (!next() && open === 0) reject(err);
          });
        };
        const next = () => {
          const m = tried.length < MAX_ATTEMPTS ? pick(background, tried) : undefined;
          if (m) run(m);
          return !!m;
        };
        // Only one extra call for slowness: the rest are for failures.
        hedge = setTimeout(() => { if (tried.length === 1) next(); }, background ? HEDGE_MS.background : HEDGE_MS.people);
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
    generationConfig: {
      temperature: r.temperature ?? 0.7, maxOutputTokens: 4096, responseMimeType: 'application/json',
      // These models otherwise think first, which takes far longer than a ball.
      ...(/^(gemma-4|gemini-3-flash)/.test(model) && { thinkingConfig: { thinkingLevel: 'minimal' } }),
    },
  }, r.timeoutMs);
  const candidate = data.candidates?.[0];
  if (data.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') throw new AiBlockedError('Content blocked by provider');
  const text = candidate?.content?.parts?.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('');
  if (!text) throw new Error('AI provider returned no text');
  return text as string;
}

async function openai(base: string, model: string, key: string, r: CompletionRequest) {
  const data = await post(`${base}/chat/completions`, { authorization: `Bearer ${key}` }, {
    model, ...(r.temperature !== undefined && { temperature: r.temperature }), response_format: { type: 'json_object' },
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
