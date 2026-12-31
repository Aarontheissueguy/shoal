/**
 * Loops (the fediverse's short-video app), read anonymously from a configurable server.
 *
 * What a guest can read (checked against loops-server, Dec 2026):
 *   - creators' own video lists: public, sortable, paged without limit (10 per page)
 *   - starter kits: curated, hashtag-tagged lists of creators (the best way to find them)
 *   - weekly top creators, trending hashtags (8) and their fixed hashtag feeds
 *   - account lookup by username, video comments
 * Search and Loops' own For You need an account. The public server allows 60 requests a
 * minute, so requests are paced (see LoopsReader.slot) and creator lists are cached.
 */
import { MastoClient, type FetchLike } from './client.ts';
import type { Status } from './types.ts';
import { escapeHtml, httpUrl, pool } from './util.ts';

export const DEFAULT_LOOPS = 'loops.video';

export interface LoopsCreator {
  id: string;
  username: string;
  /** Hashtags of the starter kits this creator is in (lowercase). */
  tags: string[];
}

/** One page of videos; `next` continues it. */
export interface LoopsPage {
  videos: Status[];
  next?: string;
}

/** Requests allowed per rolling minute (the server allows 60; leave room for the user). */
const PER_MINUTE = 40;

const HASHTAG = /#([\p{L}\p{N}_]+)/gu;

/** A Loops video as a Mastodon-style status, so the ranking engine can treat it like a post. */
export function loopsVideoToStatus(
  v: any,
  host: string,
  { allowLazy = false } = {},
): Status | null {
  const media = v?.media || {};
  const src = httpUrl(media.srcUrl) || httpUrl(media.hlsUrl);
  // Search results come without the video file: it's fetched when the video is about to play.
  if (!v?.id || (!src && !allowLazy)) return null;
  const caption = String(v.captionText ?? v.caption ?? '');
  const tags = new Set<string>(
    (v.tags || []).map((t: any) => String(t?.name ?? t).toLowerCase()),
  );
  for (const m of caption.matchAll(HASHTAG)) tags.add(m[1].toLowerCase());
  const a = v.account || {};
  const username = String(a.username || 'unknown');
  const acct = username.includes('@') ? username : `${username}@${host}`;
  const url =
    httpUrl(v.url) ||
    `https://${host}/v/${encodeURIComponent(String(v.shortcode || v.hid || v.id))}`;
  return {
    id: `loops-${v.id}`,
    uri: url,
    url,
    createdAt: v.createdAt || new Date().toISOString(),
    account: {
      id: `loops-${a.id}`,
      acct,
      username: username.split('@')[0],
      displayName: a.displayName || a.name || username,
      url: `https://${host}/@${encodeURIComponent(username.split('@')[0])}`,
      avatar: httpUrl(a.avatar) ?? '',
      avatarStatic: httpUrl(a.avatar) ?? '',
      emojis: [],
    },
    content: caption
      ? `<p>${escapeHtml(caption).replace(/\n/g, '<br>')}</p>`
      : '',
    sensitive: !!v.isSensitive,
    spoilerText: '',
    visibility: 'public',
    language: v.lang || null,
    repliesCount: Number(v.comments) || 0,
    reblogsCount: Number(v.shares) || 0,
    favouritesCount: Number(v.likes) || 0,
    tags: [...tags].map((name) => ({
      name,
      url: `https://${host}/tag/${encodeURIComponent(name)}`,
    })),
    mentions: [],
    mediaAttachments: [
      {
        id: `loops-${v.id}`,
        type: 'video',
        url: src || null,
        previewUrl: httpUrl(media.thumbnail) ?? null,
        description: media.altText || null,
        meta: {
          original: {
            width: media.width,
            height: media.height,
            duration: media.duration,
          },
        },
      },
    ],
    card: null,
    emojis: [],
    _loops: {
      host,
      id: String(v.id),
      aiGenerated: !!v.meta?.containsAi,
      views: Number(v.views) || 0,
      ...(src ? {} : { lazy: true }),
    },
  };
}

export class LoopsReader {
  readonly host: string;
  private client: MastoClient;
  private stamps: number[] = [];

  /** Logged in (read-only token): Loops' own For You, the creators you follow there, longer hashtag feeds. */
  readonly authenticated: boolean;

  constructor(host = DEFAULT_LOOPS, fetchFn?: FetchLike, accessToken?: string) {
    this.host = host;
    this.authenticated = !!accessToken;
    this.client = new MastoClient({
      instance: host,
      fetch: fetchFn,
      timeoutMs: 10_000,
      accessToken,
    });
  }

  /** Wait for a free slot in the rolling minute. */
  private async slot() {
    for (;;) {
      const now = Date.now();
      this.stamps = this.stamps.filter((t) => now - t < 60_000);
      if (this.stamps.length < PER_MINUTE) {
        this.stamps.push(now);
        return;
      }
      await new Promise((r) =>
        setTimeout(r, 60_000 - (now - this.stamps[0]) + 50),
      );
    }
  }

  /** The last failure (shown when nothing could be read). */
  lastError = '';

  private async get<T = any>(
    path: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    await this.slot();
    try {
      return await this.client.get<T>(path, params);
    } catch (e) {
      this.lastError = String((e as Error)?.message || e);
      throw e;
    }
  }

  private statuses(list: any, opts?: { allowLazy?: boolean }): Status[] {
    return (list ?? [])
      .map((v: any) => loopsVideoToStatus(v, this.host, opts))
      .filter(Boolean) as Status[];
  }

  /** One page of a video list, starting at `cursor`. */
  private async page(
    path: string,
    params: Record<string, unknown>,
    cursor?: string,
  ): Promise<LoopsPage> {
    const res = await this.get<any>(path, { ...params, cursor });
    return {
      videos: this.statuses(res?.data),
      next: res?.meta?.nextCursor || undefined,
    };
  }

  /** Starter kits (most used first) and the creators in them. */
  async starterKits(pages = 3): Promise<LoopsCreator[]> {
    const out = new Map<string, LoopsCreator>();
    let cursor: string | undefined;
    for (let p = 0; p < pages; p++) {
      const res = await this.get<any>('/api/v1/starter-kits/browse', {
        limit: 12,
        cursor,
      }).catch(() => null);
      for (const kit of res?.data ?? []) addKitCreators(out, kit);
      cursor = res?.meta?.nextCursor;
      if (!cursor) break;
    }
    return [...out.values()];
  }

  /** Creators from starter kits about a hashtag (e.g. "gaming"). */
  async kitsForTag(tag: string): Promise<LoopsCreator[]> {
    const out = new Map<string, LoopsCreator>();
    const res = await this.get<any>('/api/v1/starter-kits/hashtag/kits', {
      tag,
    }).catch(() => null);
    for (const kit of res?.data ?? []) addKitCreators(out, kit, [tag]);
    return [...out.values()];
  }

  async topCreators(): Promise<LoopsCreator[]> {
    const res = await this.get<any>('/api/v1/starter-kits/top-creators').catch(
      () => null,
    );
    return (res?.data?.topCreators ?? [])
      .filter((c: any) => c?.id)
      .map((c: any) => ({ id: String(c.id), username: c.username, tags: [] }));
  }

  /** Look up a Loops account by username (for Loops creators you follow from Mastodon). */
  async accountId(username: string): Promise<string | null> {
    const res = await this.get<any>(
      `/api/v1/account/username/${encodeURIComponent(username)}`,
    ).catch(() => null);
    return res?.data?.id ? String(res.data.id) : null;
  }

  /** Trending hashtags (guests see 8; signed in, all of them). */
  async trendingTags(): Promise<string[]> {
    const res = await this.get<any>('/api/v1/explore/tags').catch(() => null);
    return (res?.data ?? []).map((t: any) => String(t.name)).filter(Boolean);
  }

  async tagFeed(tag: string): Promise<Status[]> {
    const res = await this.get<any>(
      `/api/v1/explore/tag-feed/${encodeURIComponent(tag)}`,
    ).catch(() => null);
    return this.statuses(res?.data);
  }

  /** One page of a creator's videos (newest first). */
  creatorVideos(id: string, cursor?: string): Promise<LoopsPage> {
    return this.page(
      `/api/v1/feed/account/${encodeURIComponent(id)}`,
      { sort: 'Latest' },
      cursor,
    );
  }

  /** Logged in: one page of Loops' own For You (its recommender). */
  recommended(cursor?: string, limit = 30): Promise<LoopsPage> {
    return this.page('/api/v0/feed/recommended', { limit }, cursor);
  }

  /** Logged in: newest videos of the creators you follow on Loops. */
  following(cursor?: string): Promise<LoopsPage> {
    return this.page('/api/v1/feed/following', {}, cursor);
  }

  /** Logged in: a trending hashtag's feed page by page (guests get one fixed page). */
  tagFeedPage(tag: string, cursor?: string): Promise<LoopsPage> {
    return this.page(
      `/api/v1/explore/tag-feed/${encodeURIComponent(tag)}`,
      { limit: 20 },
      cursor,
    );
  }

  /** Logged in: search videos (by hashtag or words), page by page. */
  async searchVideos(query: string, cursor?: string): Promise<LoopsPage> {
    const res = await this.get<any>('/api/v1/search', {
      query,
      type: 'videos',
      limit: 20,
      cursor,
    });
    const list =
      res?.data?.videos ??
      res?.videos ??
      (Array.isArray(res?.data) ? res.data : []);
    return {
      videos: this.statuses(list, { allowLazy: true }),
      next: res?.meta?.nextCursor || undefined,
    };
  }

  /** One video in full (public), e.g. to get the file of a search result. */
  async video(id: string): Promise<Status | null> {
    const res = await this.get<any>(
      `/api/v1/video/${encodeURIComponent(id)}`,
    ).catch(() => null);
    return res ? loopsVideoToStatus(res.data ?? res, this.host) : null;
  }

  /** A video's comments (public). */
  async comments(videoId: string): Promise<any[]> {
    const res = await this.get<any>(
      `/api/v1/video/comments/${encodeURIComponent(videoId)}`,
    ).catch(() => null);
    return res?.data ?? [];
  }

  /** Fetch several creators' next pages, a few at a time. */
  async creatorsVideos(
    jobs: { id: string; cursor?: string }[],
  ): Promise<(LoopsPage & { id: string; failed?: boolean })[]> {
    const pages = await pool(jobs, 4, (j) =>
      this.creatorVideos(j.id, j.cursor),
    );
    return jobs.map(({ id }, i) =>
      pages[i] ? { id, ...pages[i] } : { id, videos: [], failed: true },
    );
  }
}

function addKitCreators(
  out: Map<string, LoopsCreator>,
  kit: any,
  extraTags: string[] = [],
) {
  const kitTags: string[] = [
    ...(kit?.hashtags ?? []).map((h: any) =>
      String(h?.name ?? h).toLowerCase(),
    ),
    ...extraTags.map((t) => t.toLowerCase()),
  ];
  for (const entry of kit?.accounts ?? []) {
    const a = entry?.account ?? entry;
    const id = a?.id ?? a?.profileId;
    if (!id) continue;
    const c: LoopsCreator = out.get(String(id)) ?? {
      id: String(id),
      username: a.username || a.name || '',
      tags: [],
    };
    for (const t of kitTags) if (!c.tags.includes(t)) c.tags.push(t);
    out.set(String(id), c);
  }
}
