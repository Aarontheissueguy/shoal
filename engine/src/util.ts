/** Small, dependency-free helpers shared by the engine. */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** Saturating map of a non-negative count onto [0, 1): 1 - e^(-x/scale). */
export function saturate(x: number, scale = 1): number {
  if (!(x > 0)) return 0;
  return 1 - Math.exp(-x / scale);
}

export function clamp(x: number, lo = 0, hi = 1): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Value at quantile q (0..1) of a numeric array. Returns 0 for empty arrays. */
export function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/** Deterministic 32-bit hash -> [0, 1). Used for stable per-post jitter. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1_000_003) / 1_000_003;
}

const ENTITY: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};
export const decodeEntities = (s: string) =>
  s.replace(/&(#?\w+);/g, (m, e) => ENTITY[e] ?? m);

/** Text for use in HTML, also inside double-quoted attributes. */
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );

export const escapeRegExp = (s: string) =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Host of a URL, lowercase ('' if it isn't one). */
export function hostOf(url?: string): string {
  try {
    return new URL(url || '').host.toLowerCase();
  } catch {
    return '';
  }
}

/** Lemmy sends dates without a time zone: they are UTC. */
export const isoDate = (d?: string) =>
  !d ? new Date(0).toISOString() : /[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d : `${d}Z`;

/**
 * A URL that is safe to put in a link or image: http(s) only, otherwise undefined.
 * Data from other servers can't be trusted to send a harmless scheme (javascript:, data:…).
 */
export function httpUrl(u: unknown): string | undefined {
  if (typeof u !== 'string') return undefined;
  const t = u.trim();
  if (!/^https?:\/\//i.test(t)) return undefined;
  try {
    return new URL(t).href;
  } catch {
    return undefined;
  }
}

/** Strip HTML to plain text (good enough for scoring; never rendered). */
export function htmlToText(html: string): string {
  const text = (html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text).trim();
}

/** Normalize an account handle to "user@domain" using the server it was seen on. */
export function normAcct(acct: string, instance: string): string {
  const a = (acct || '').replace(/^@/, '').toLowerCase();
  return a.includes('@') ? a : `${a}@${instance.toLowerCase()}`;
}

export function domainOf(acct: string): string {
  const i = acct.lastIndexOf('@');
  return i >= 0 ? acct.slice(i + 1) : '';
}

/** Answers repeat the same few names thousands of times. */
const camelKeys = new Map<string, string>();
function camelKey(k: string): string {
  let out = camelKeys.get(k);
  if (out === undefined) {
    out = k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
    if (camelKeys.size < 2000) camelKeys.set(k, out);
  }
  return out;
}

/** Recursively converts snake_case object keys to camelCase (like masto.js does). */
export function camelize<T = any>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => camelize(v)) as T;
  if (
    value &&
    typeof value === 'object' &&
    (value as object).constructor === Object
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[camelKey(k)] = camelize(v);
    }
    return out as T;
  }
  return value as T;
}

/** Run async tasks with bounded concurrency; failures resolve to undefined. */
export async function pool<I, O>(
  items: I[],
  concurrency: number,
  fn: (item: I, index: number) => Promise<O>,
): Promise<(O | undefined)[]> {
  const results: (O | undefined)[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch {
        results[i] = undefined;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
  return results;
}

/** Top-N entries of a Map by value. */
export function topEntries<K>(m: Map<K, number>, n: number): [K, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

export function addTo<K>(m: Map<K, number>, k: K, v: number) {
  m.set(k, (m.get(k) ?? 0) + v);
}

/** Exponential time decay weight for an event `ageMs` ago with the given half-life. */
export function decay(ageMs: number, halfLifeMs: number): number {
  if (ageMs <= 0) return 1;
  return Math.pow(0.5, ageMs / halfLifeMs);
}
