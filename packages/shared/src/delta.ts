/**
 * What changed between two JSON values, as nested objects holding only the changed keys (array positions are keys too).
 * Returns null when something was removed, which this format cannot express: send the whole value instead.
 */
export type Delta = { [key: string]: unknown };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function diff(from: object, to: object): Delta | null {
  const a = from as Record<string, unknown>;
  const b = to as Record<string, unknown>;
  if (Array.isArray(a) !== Array.isArray(b) || Object.keys(a).some((k) => !(k in b))) return null;
  const out: Delta = {};
  for (const [k, next] of Object.entries(b)) {
    const prev = a[k];
    if (isObject(prev) && isObject(next)) {
      const inner = diff(prev, next);
      if (!inner) return null;
      if (Object.keys(inner).length) out[k] = inner;
    } else if (!Object.is(prev, next)) out[k] = next;
  }
  return out;
}

/** Applies a diff without touching the original. */
export function applyDelta<T extends object>(base: T, delta: Delta): T {
  const out = (Array.isArray(base) ? [...base] : { ...base }) as Record<string, unknown>;
  for (const [k, v] of Object.entries(delta)) out[k] = isObject(v) && isObject(out[k]) ? applyDelta(out[k], v as Delta) : v;
  return out as T;
}
