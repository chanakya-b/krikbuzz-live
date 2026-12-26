export const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh'];
const COUNTS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
export const ORDINAL = `(?:${ORDINALS.join('|')}|\\d{1,2}(?:st|nd|rd|th))`;
export const COUNT = `(?:${COUNTS.join('|')}|\\d{1,2})`;
export const toNumber = (w: string) => { const i = ORDINALS.indexOf(w); const c = COUNTS.indexOf(w); return i >= 0 ? i + 1 : c >= 0 ? c + 1 : parseInt(w, 10); };
export const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
export const nth = (k: number) => ORDINALS[k - 1] ?? `${k}th`;

/** "So far" and "till now" describe every question here, and must not be read as a limit. */
export const normalise = (question: string) =>
  question.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9.\s-]/g, ' ').replace(/\s+/g, ' ')
    .replace(/\b(?:until|till|as of|up to|upto) (?:now|this point)\b|\bso far\b/g, ' ').replace(/\s+/g, ' ').trim();

/** A player named in the question, by full name or by any part of it. */
export const namedIn = (q: string, names: string[]) =>
  [...new Set(names)].filter((name) => name.toLowerCase().split(' ').some((w) => w.length > 2 && new RegExp(`\\b${w}s?\\b`).test(q)));
