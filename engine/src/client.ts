/**
 * Tiny fetch-based Mastodon API client.
 *
 * Deliberately minimal so the engine can talk to *any* server (authenticated
 * home server, anonymous public endpoints of other servers) and be unit-tested
 * with a fake `fetch`.
 */
import { camelize } from './util.ts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface ClientOptions {
  instance: string; // hostname, e.g. "mastodon.social"
  accessToken?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface Page<T> {
  data: T;
  nextMaxId?: string;
}

class ApiError extends Error {
  status: number;
  /** The server's own error code/message, if it sent one (e.g. "instance_is_private"). */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Anonymous endpoints a server has switched off (401/403/422, e.g. Mastodon's
 * "timeline preview" disabled): respected for a day instead of asked again every gather.
 */
const REFUSED = new Map<string, number>();
const REFUSED_MS = 24 * 60 * 60_000;
/** "/api/v1/timelines/tag/linux" → "/api/v1/timelines/tag" (same switch for every tag). */
const endpointOf = (path: string) => path.split('/').slice(0, 5).join('/');

/**
 * Shared response cache for slow-changing public endpoints (all clients, all servers).
 * Trends change every few minutes, so repeated refreshes shouldn't re-download them.
 */
const RESPONSE_CACHE = new Map<string, { at: number; page: Page<unknown> }>();
const CACHE_TTL: [RegExp, number][] = [
  [/^\/api\/v1\/trends\//, 15 * 60_000],
  [/^\/api\/v1\/timelines\/link/, 10 * 60_000],
  [/^\/api\/v1\/timelines\/tag\//, 3 * 60_000],
  [/^\/api\/v1\/timelines\/public/, 3 * 60_000],
  [/^\/api\/v1\/accounts\/[^/]+\/statuses/, 5 * 60_000],
  [/^\/api\/(v3|alpha)\/post\/list/, 3 * 60_000], // Lemmy / PieFed communities
  [/^\/api\/v3\/search/, 30 * 60_000], // Lemmy community search
  [/^\/api\/v3\/community(\/list)?$/, 30 * 60_000], // community info / directory
  [/^\/api\/v3\/(post|comment\/list)$/, 2 * 60_000], // a post and its comments
  [/^\/api\/v3\/user$/, 3 * 60_000], // a person's history
  // Loops (short videos)
  [/^\/api\/v1\/starter-kits\//, 6 * 60 * 60_000],
  [/^\/api\/v1\/explore\//, 30 * 60_000],
  [/^\/api\/v1\/feed\/account\//, 10 * 60_000],
  [/^\/api\/v1\/account\/username\//, 24 * 60 * 60_000],
  [/^\/api\/v1\/video\/comments\//, 2 * 60_000],
];
/** Identical cacheable requests already on their way (shared instead of sent twice). */
const INFLIGHT = new Map<string, Promise<unknown>>();
const MAX_CACHE = 400;

/** Servers that recently rate-limited us or failed: left alone until the given time. */
const COOLDOWN = new Map<string, number>();
const COOLDOWN_MS = 15 * 60_000;

/** For tests. */
export function resetNetworkState() {
  RESPONSE_CACHE.clear();
  COOLDOWN.clear();
  INFLIGHT.clear();
  REFUSED.clear();
}

export class MastoClient {
  readonly instance: string;
  readonly authenticated: boolean;
  private token?: string;
  private fetchFn: FetchLike;
  private timeoutMs: number;
  /** Count of requests made (for budgeting / tests). */
  requests = 0;
  /** Requests allowed per refresh (0 = unlimited). Protects the server's rate limit. */
  cap = 0;
  private capStart = 0;
  /** Last X-RateLimit-Remaining reported by the server. */
  remaining?: number;

  constructor(opts: ClientOptions) {
    this.instance = opts.instance
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '');
    this.token = opts.accessToken;
    this.authenticated = !!opts.accessToken;
    this.fetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
    this.timeoutMs = opts.timeoutMs ?? 12_000;
  }

  /** Start a new request budget window. */
  setCap(n: number) {
    this.cap = n;
    this.capStart = this.requests;
  }

  /** True when we should stop making optional requests. */
  lowOnBudget(): boolean {
    if (this.remaining !== undefined && this.remaining < 40) return true;
    return this.cap > 0 && this.requests - this.capStart >= this.cap;
  }

  /** A short, non-reversible tag of the token (for cache keys; the token itself is never stored there). */
  private tokenTag(): string {
    let h = 2166136261;
    const t = this.token || '';
    for (let i = 0; i < t.length; i++)
      h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  /** A separate client for the same server and token, with its own request budget. */
  twin(): MastoClient {
    return new MastoClient({
      instance: this.instance,
      accessToken: this.token,
      fetch: this.fetchFn,
      timeoutMs: this.timeoutMs,
    });
  }

  /** A client for another server, anonymous (public endpoints only). */
  forServer(instance: string, timeoutMs = this.timeoutMs): MastoClient {
    return new MastoClient({ instance, fetch: this.fetchFn, timeoutMs });
  }

  async getPage<T = any>(
    path: string,
    params: Record<string, unknown> = {},
  ): Promise<Page<T>> {
    const url = new URL(`https://${this.instance}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v))
        v.forEach((x) => url.searchParams.append(`${k}[]`, String(x)));
      else url.searchParams.set(k, String(v));
    }
    const ttl = CACHE_TTL.find(([re]) => re.test(path))?.[1];
    // Signed-in answers carry the account's own state (liked, boosted…): never share them
    // between accounts.
    const cacheKey = ttl
      ? `${this.authenticated ? `auth:${this.tokenTag()}` : 'anon'}|${url}`
      : '';
    if (ttl) {
      const hit = RESPONSE_CACHE.get(cacheKey);
      if (hit && Date.now() - hit.at < ttl) return hit.page as Page<T>;
      const flying = INFLIGHT.get(cacheKey);
      if (flying) return flying as Promise<Page<T>>;
      const p = this.fetchPage<T>(url, path, ttl, cacheKey).finally(() =>
        INFLIGHT.delete(cacheKey),
      );
      INFLIGHT.set(cacheKey, p);
      return p;
    }
    return this.fetchPage<T>(url, path, 0, '');
  }

  private async fetchPage<T>(
    url: URL,
    path: string,
    ttl: number,
    cacheKey: string,
  ): Promise<Page<T>> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const cooldownUntil = COOLDOWN.get(this.instance);
    if (cooldownUntil && cooldownUntil > Date.now() && !this.authenticated) {
      throw new ApiError(503, `${this.instance} is cooling down after errors`);
    }
    const refusedKey = `${this.instance}|${endpointOf(path)}`;
    if (!this.authenticated && (REFUSED.get(refusedKey) ?? 0) > Date.now()) {
      throw new ApiError(
        403,
        `${this.instance} doesn't offer ${endpointOf(path)} without login`,
      );
    }
    if (this.lowOnBudget())
      throw new ApiError(429, `request budget exhausted (${path})`);
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      let res: Response;
      try {
        this.requests++;
        res = await this.fetchFn(url.toString(), {
          headers,
          signal: ctrl.signal,
        });
      } catch (e) {
        // Timeouts / network errors: give other servers a break.
        if (!this.authenticated)
          COOLDOWN.set(this.instance, Date.now() + COOLDOWN_MS);
        throw e;
      } finally {
        clearTimeout(timer);
      }
      const rem = Number(res.headers.get('x-ratelimit-remaining'));
      if (res.headers.has('x-ratelimit-remaining') && Number.isFinite(rem))
        this.remaining = rem;
      if (res.status === 429 && attempt < 1) {
        // Rate limited: wait until reset (capped) and retry once.
        const reset = Date.parse(res.headers.get('x-ratelimit-reset') || '');
        const waitMs = Math.min(
          15_000,
          Math.max(1_000, (reset || 0) - Date.now()),
        );
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) {
        // Rate limits and server errors on other servers: back off for a while.
        if (!this.authenticated && (res.status === 429 || res.status >= 500)) {
          COOLDOWN.set(this.instance, Date.now() + COOLDOWN_MS);
        }
        let code: string | undefined;
        try {
          const body = await res.json();
          code = String(body?.error ?? body?.message ?? '') || undefined;
        } catch {
          // not JSON
        }
        // The admin switched this off for anonymous visitors: respect that.
        if (!this.authenticated && [401, 403, 422].includes(res.status)) {
          REFUSED.set(refusedKey, Date.now() + REFUSED_MS);
        }
        throw new ApiError(
          res.status,
          `${res.status} ${path} @ ${this.instance}${code ? ` (${code})` : ''}`,
          code,
        );
      }
      const json = await res.json();
      const page = {
        data: camelize<T>(json),
        nextMaxId: parseNextMaxId(res.headers.get('link')),
      };
      if (ttl) {
        if (RESPONSE_CACHE.size >= MAX_CACHE)
          RESPONSE_CACHE.delete(RESPONSE_CACHE.keys().next().value!);
        RESPONSE_CACHE.set(cacheKey, { at: Date.now(), page });
      }
      return page;
    }
  }

  async get<T = any>(
    path: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    return (await this.getPage<T>(path, params)).data;
  }

  /**
   * Follow `Link: rel="next"` pagination until `max` items are collected,
   * `stop(item)` returns true, or pages run out.
   */
  async paginate<T = any>(
    path: string,
    params: Record<string, unknown>,
    max: number,
    stop?: (item: T) => boolean,
    /** Called after each page; return true to stop after it. */
    lastPage?: (page: T[]) => boolean,
  ): Promise<T[]> {
    const out: T[] = [];
    let maxId: string | undefined;
    const limit = Math.min(Number(params.limit ?? 40), 80);
    while (out.length < max) {
      const page = await this.getPage<T[]>(path, {
        ...params,
        limit,
        max_id: maxId,
      });
      if (!Array.isArray(page.data) || !page.data.length) break;
      for (const item of page.data) {
        if (stop?.(item)) return out;
        out.push(item);
        if (out.length >= max) break;
      }
      if (lastPage?.(page.data)) break;
      if (!page.nextMaxId || page.nextMaxId === maxId) break;
      maxId = page.nextMaxId;
    }
    return out;
  }
}

/** Extract `max_id` from a Link header's rel="next" URL. */
export function parseNextMaxId(link: string | null): string | undefined {
  if (!link) return undefined;
  for (const part of link.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (m) {
      try {
        return new URL(m[1]).searchParams.get('max_id') ?? undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
