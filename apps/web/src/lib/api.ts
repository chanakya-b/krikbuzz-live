import type { ApiErrorBody } from '@krikbuzz/shared';
import { useAuth } from './auth';

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');
export const WS_URL = (process.env.NEXT_PUBLIC_WS_URL || API_URL.replace(/^http/, 'ws')).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly fields: Record<string, string> = {}, readonly retryAfter = 0) {
    super(message);
  }
}

// Long enough for a sleeping free-tier server to wake up.
const TIMEOUT_MS = 75_000;

export async function api<T>(path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
  const token = useAuth.getState().token;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method: init.method ?? 'GET',
      headers: { ...(init.body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0, 'NETWORK');
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data as T;
  const e = (data as ApiErrorBody | null)?.error;
  if (res.status === 401 && e?.code === 'INVALID_TOKEN') useAuth.getState().logout();
  throw new ApiError(e?.message ?? 'Something went wrong. Try again shortly.', res.status, e?.code ?? 'UNKNOWN', e?.fields, Number(res.headers.get('retry-after') ?? 0));
}
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again shortly.');
