/**
 * Watch: gathering videos. Runs only while Watch is open (like topic-only gathers) and
 * fills a separate video pool; ranking is the normal engine's, with the chosen feed.
 *
 * Sources (all without extra accounts):
 *   videos — hashtag and public timelines of your server with only_media, keeping videos
 *   loops  — a Loops server: creators from starter kits (by topic hashtag when browsing a
 *            topic), Loops accounts you follow, weekly top creators, trending hashtags.
 *            Each creator's list is read page by page across gathers, so it doesn't end
 *            until the creators run out.
 */
import type { MastoClient } from './client.ts';
import { LoopsReader, type LoopsCreator, type LoopsPage } from './loops.ts';
import type { RawItem } from './sources.ts';
import type { Interest, Status, Text, UserProfile } from './types.ts';
import { DAY, domainOf, HOUR } from './util.ts';

export function hasVideo(s: Status | null | undefined): boolean {
  return !!s?.mediaAttachments?.some(
    (m) => m.type === 'video' || m.type === 'gifv',
  );
}

/** What the video gather remembers between runs (persisted with the engine). */
export interface VideoState {
  creators: LoopsCreator[];
  creatorsAt: number;
  creatorsHost?: string;
  /** Per Loops creator: where their list continues, when it was last read, whether it ended. */
  cursors: Record<string, { next?: string; at: number; done?: boolean }>;
  /** Logged in to Loops: where its For You / following / hashtag feeds continue. */
  feeds?: Record<string, { next?: string; at: number; done?: boolean }>;
  /** Loops usernames you follow (from Mastodon) → Loops account id (null: not found). */
  followedIds: Record<string, string | null>;
  lastGather: number;
  /** Per-source totals of the last run (for the status line). */
  counts: { videos?: number; loops?: number };
  errors: { videos?: string; loops?: string };
}

export const emptyVideoState = (): VideoState => ({
  creators: [],
  creatorsAt: 0,
  cursors: {},
  followedIds: {},
  lastGather: 0,
  counts: {},
  errors: {},
});

export interface VideoGatherOptions {
  loopsHost: string;
  /** A read-only Loops login: used only to read more videos (never to like, post or follow). */
  loopsToken?: string;
  topic?: Interest | null;
  /** Continue further down creators' lists instead of starting from their newest videos. */
  more?: boolean;
  sources: { videos: boolean; loops: boolean };
  onProgress?: (message: Text) => void;
  fetch?: typeof fetch;
}

/** Creator pages read per gather (each is one request, ~10 videos). */
const CREATOR_PAGES = 24;
/** A creator's newest videos are read again after this long. */
const CREATOR_REFRESH_MS = 3 * HOUR;

// One reader per server (it paces requests), per fetch function (tests pass their own).
const readers = new WeakMap<object, Map<string, LoopsReader>>();
const DEFAULT_FETCH = {};
function reader(host: string, fetchFn?: typeof fetch, token?: string) {
  const owner = (fetchFn as object | undefined) ?? DEFAULT_FETCH;
  let byHost = readers.get(owner);
  if (!byHost) readers.set(owner, (byHost = new Map()));
  const key = `${host}|${token || ''}`;
  let r = byHost.get(key);
  if (!r) byHost.set(key, (r = new LoopsReader(host, fetchFn as never, token)));
  return r;
}

/** Videos from your server's hashtag and public timelines (only media, videos kept). */
export async function fetchMastodonVideos(
  client: MastoClient,
  profile: UserProfile,
  trendTags: string[],
  topic: Interest | null | undefined,
): Promise<RawItem[]> {
  const tags = topic
    ? (topic.tags || []).slice(0, 6)
    : [
        ...new Set([
          ...[...profile.followedTags].slice(0, 3),
          ...[...profile.tagAffinity.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([t]) => t),
          ...trendTags.slice(0, 3),
          'video',
        ]),
      ].slice(0, 7);
  const items: RawItem[] = [];
  const take = (list: Status[]) => {
    for (const raw of list || []) {
      const s = raw.reblog ?? raw;
      if (!hasVideo(s)) continue;
      items.push({
        status: s,
        instance: client.instance,
        source: 'videos',
        ...(topic ? { topicIds: [topic.id] } : {}),
      });
    }
  };
  await Promise.all([
    ...tags.map((t) =>
      client
        .get<Status[]>(`/api/v1/timelines/tag/${encodeURIComponent(t)}`, {
          only_media: true,
          limit: 40,
        })
        .then(take)
        .catch(() => {}),
    ),
    topic
      ? null
      : client
          .get<Status[]>('/api/v1/timelines/public', {
            only_media: true,
            limit: 40,
          })
          .then(take)
          .catch(() => {}),
  ]);
  return items;
}

/** Videos from a Loops server, rotating through creators. Updates `state`. */
export async function fetchLoopsVideos(
  opts: VideoGatherOptions,
  state: VideoState,
  profile: UserProfile,
  now: number,
): Promise<RawItem[]> {
  const host = opts.loopsHost;
  const r = reader(host, opts.fetch, opts.loopsToken);
  const topic = opts.topic;
  const topicTags = (topic?.tags || []).map((t) => t.toLowerCase());
  const items: RawItem[] = [];
  const add = (videos: Status[]) => {
    for (const s of videos)
      items.push({
        status: s,
        instance: host,
        source: 'loops',
        ...(topic ? { topicIds: [topic.id] } : {}),
      });
  };
  // Not about the topic in particular (Loops' For You, your follows there): they count for a
  // topic only if their hashtags or text match it.
  const addGeneral = (videos: Status[]) => {
    for (const s of videos)
      items.push({ status: s, instance: host, source: 'loops' });
  };

  // Another Loops server: nothing remembered from the old one applies.
  if (state.creatorsHost !== host) {
    state.creators = [];
    state.creatorsAt = 0;
    state.cursors = {};
    state.feeds = {};
    state.followedIds = {};
    state.creatorsHost = host;
  }

  // Signed in to Loops: read through the account (its feeds are far richer) and skip the
  // anonymous creator crawl entirely.
  if (r.authenticated) {
    await fetchLoopsAccountVideos(
      r,
      opts,
      state,
      topic,
      topicTags,
      add,
      addGeneral,
      now,
    );
    return items;
  }

  // Who to read: the creator directory (starter kits + top creators), refreshed daily.
  if (!state.creators.length || now - state.creatorsAt > DAY) {
    opts.onProgress?.(
      /*i18n*/ {
        id: 'Finding creators on {server}…',
        values: { server: host },
      },
    );
    const [kits, top] = await Promise.all([r.starterKits(3), r.topCreators()]);
    const byId = new Map<string, LoopsCreator>();
    for (const c of [...top, ...kits]) {
      const had = byId.get(c.id);
      byId.set(
        c.id,
        had ? { ...had, tags: [...new Set([...had.tags, ...c.tags])] } : c,
      );
    }
    if (byId.size) {
      state.creators = [...byId.values()];
      state.creatorsAt = now;
    }
  }

  if (!state.creators.length)
    throw new Error(
      `${host} didn’t answer (${r.lastError || 'no reply'}); try again in a few minutes`,
    );

  // Loops creators you follow from Mastodon come first.
  const followed: string[] = [];
  const lookups: string[] = [];
  for (const acct of profile.following) {
    if (domainOf(acct) !== host) continue;
    const name = acct.split('@')[0];
    if (name in state.followedIds) {
      const id = state.followedIds[name];
      if (id) followed.push(id);
    } else if (lookups.length < 8) lookups.push(name);
  }
  await Promise.all(
    lookups.map(async (name) => {
      const id = await r.accountId(name);
      state.followedIds[name] = id;
      if (id) followed.push(id);
    }),
  );

  // Browsing a topic: creators from starter kits about its hashtags.
  let topical: string[] = [];
  if (topic) {
    opts.onProgress?.(
      /*i18n*/ {
        id: 'Finding {topic} creators on {server}…',
        values: { topic: topic.label, server: host },
      },
    );
    const found = (
      await Promise.all(topicTags.slice(0, 3).map((t) => r.kitsForTag(t)))
    ).flat();
    const fromDirectory = state.creators.filter((c) =>
      c.tags.some((t) => topicTags.includes(t)),
    );
    topical = [
      ...new Set([
        ...found.map((c) => c.id),
        ...fromDirectory.map((c) => c.id),
      ]),
    ];
  }

  // Pick creator pages within the budget.
  const cur = state.cursors;
  const order = [
    ...new Set([
      ...followed,
      ...topical,
      ...(topic ? [] : state.creators.map((c) => c.id)),
    ]),
  ];
  const jobs: { id: string; cursor?: string }[] = [];
  if (opts.more) {
    for (const id of order) {
      const c = cur[id];
      if (jobs.length >= CREATOR_PAGES) break;
      if (c?.next && !c.done) jobs.push({ id, cursor: c.next });
    }
  }
  // Newest videos of creators not read lately (least recently read first).
  const fresh = order
    .filter((id) => !cur[id] || now - cur[id].at > CREATOR_REFRESH_MS)
    .sort((a, b) => (cur[a]?.at ?? 0) - (cur[b]?.at ?? 0));
  for (const id of fresh) {
    if (jobs.length >= CREATOR_PAGES) break;
    if (!jobs.some((j) => j.id === id)) jobs.push({ id });
  }
  // Nothing new to start: continue lists further down.
  if (!opts.more && !jobs.length) {
    for (const id of order) {
      if (jobs.length >= CREATOR_PAGES) break;
      if (cur[id]?.next && !cur[id].done)
        jobs.push({ id, cursor: cur[id].next });
    }
  }

  opts.onProgress?.(
    /*i18n*/ {
      id: 'Reading {n} creators on {server}…',
      values: { n: jobs.length, server: host },
    },
  );
  const results = await r.creatorsVideos(jobs);
  if (jobs.length && results.every((x) => x.failed))
    throw new Error(
      `${host} didn’t answer (${r.lastError || 'no reply'}); try again in a few minutes`,
    );
  for (const res of results) {
    if (res.failed) continue;
    add(res.videos);
    cur[res.id] = { next: res.next, at: now, done: !res.next };
  }

  // Trending hashtags (a fixed set each; cheap and cached).
  if (!opts.more) {
    const trending = await r.trendingTags();
    const pick = topic
      ? trending.filter((t) => topicTags.includes(t.toLowerCase()))
      : trending.slice(0, 3);
    for (const vids of await Promise.all(
      pick.slice(0, 3).map((t) => r.tagFeed(t)),
    ))
      add(vids);
  }
  return items;
}

/**
 * Signed in to Loops: Loops' own For You (many pages), the creators you follow there,
 * trending hashtag feeds and, for a topic, video search by its hashtags and keywords.
 * Every list remembers where it continues, so scrolling on reads further.
 */
async function fetchLoopsAccountVideos(
  r: LoopsReader,
  opts: VideoGatherOptions,
  state: VideoState,
  topic: Interest | null | undefined,
  topicTags: string[],
  add: (v: Status[]) => void,
  addGeneral: (v: Status[]) => void,
  now: number,
) {
  const host = opts.loopsHost;
  const feeds = (state.feeds ??= {});
  const page = async (
    id: string,
    read: (cursor?: string) => Promise<LoopsPage>,
    pages: number,
    general: boolean,
  ) => {
    let f = feeds[id];
    // A new gather starts lists from the top; "more" continues where they stopped.
    if (!opts.more || !f || f.done) f = { at: now };
    for (let i = 0; i < pages; i++) {
      const res = await read(f.next).catch(() => null);
      if (!res) break;
      (general ? addGeneral : add)(res.videos);
      f = { next: res.next, at: now, done: !res.next };
      if (!res.next) break;
    }
    feeds[id] = f;
  };
  opts.onProgress?.(
    /*i18n*/ {
      id: 'Reading your Loops feeds on {server}…',
      values: { server: host },
    },
  );
  const trending = await r.trendingTags().catch(() => [] as string[]);
  const jobs: Promise<void>[] = [];
  if (topic) {
    const words = [
      ...new Set([
        ...topicTags,
        ...(topic.keywords || []).map((k) => k.toLowerCase()),
      ]),
    ].slice(0, 6);
    for (const w of words)
      jobs.push(page(`search:${w}`, (c) => r.searchVideos(w, c), 2, false));
    for (const t of trending
      .filter((t) => topicTags.includes(t.toLowerCase()))
      .slice(0, 4)) {
      jobs.push(page(`tag:${t}`, (c) => r.tagFeedPage(t, c), 3, false));
    }
    jobs.push(page('recommended', (c) => r.recommended(c, 50), 3, true));
    jobs.push(page('following', (c) => r.following(c), 2, true));
  } else {
    jobs.push(page('recommended', (c) => r.recommended(c, 50), 8, true));
    jobs.push(page('following', (c) => r.following(c), 4, true));
    for (const t of trending.slice(0, 8))
      jobs.push(page(`tag:${t}`, (c) => r.tagFeedPage(t, c), 3, true));
  }
  await Promise.all(jobs);
}

/** Can more videos be had by continuing creators' lists? */
export function moreVideosAvailable(state: VideoState): boolean {
  return [
    ...Object.values(state.cursors),
    ...Object.values(state.feeds ?? {}),
  ].some((c) => c.next && !c.done);
}
