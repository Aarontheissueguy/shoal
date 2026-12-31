/**
 * ForYouEngine: orchestrates profile building, candidate gathering, caching,
 * ranking, feedback and resolving remote posts to local IDs.
 */
import { MastoClient, resetNetworkState, type FetchLike } from './client.ts';
import {
  GROUP_SEARCH_HUB,
  groupPostToStatus,
  searchGroups,
  type GroupSearchResult,
} from './groups.ts';
import {
  buildProfile,
  emptyProfile,
  profileFromJSON,
  profileToJSON,
} from './profile.ts';
import { primarySource, rank } from './rank.ts';
import {
  fetchAffinityTags,
  fetchCommunities,
  fetchFediTrending,
  fetchFollowedTags,
  fetchFriendsOfFriends,
  fetchGuest,
  fetchHome,
  fetchHomeTrending,
  fetchInterests,
  fetchLists,
  fetchLocal,
  fetchSearch,
  fetchTasteNeighbors,
  fetchTrendingLinks,
  fetchGroups,
  HOME_REQUEST_CAP,
  mergeCandidates,
  type RawItem,
  type SourceContext,
  type TrendData,
} from './sources.ts';
import type {
  Candidate,
  FeatureName,
  FeedbackStore,
  Interest,
  KV,
  Progress,
  RankedPost,
  Settings,
  SourceId,
  Status,
  Text,
  UserProfile,
} from './types.ts';
import { DAY, HOUR, htmlToText, pool } from './util.ts';
import {
  emptyVideoState,
  fetchLoopsVideos,
  fetchMastodonVideos,
  hasVideo,
  moreVideosAvailable,
  type VideoGatherOptions,
  type VideoState,
} from './videos.ts';

/** What makes two video gathers the same request (anything else is queued behind). */
function videoGatherKey(o: VideoGatherOptions): string {
  return JSON.stringify([
    o.loopsHost,
    !!o.loopsToken,
    o.topic?.id ?? null,
    o.topic?.tags ?? null,
    !!o.more,
    o.sources,
  ]);
}

/** Watch keeps videos this long (video platforms post less often than microblogs). */
const WATCH_MAX_AGE_HOURS = 60 * 24;
const MAX_VIDEO_POOL = 3000;

interface EngineOptions {
  instance: string;
  accessToken?: string; // omit for guest mode (public data of `instance` only)
  kv: KV;
  fetch?: FetchLike;
  /** Namespace for storage keys, e.g. the account id. */
  storageKey?: string;
  now?: () => number;
}

const PROFILE_TTL = 6 * HOUR;
const MAX_POOL = 8000;
/** When the pool is trimmed, every source keeps at least this many of its newest posts. */
const POOL_SOURCE_FLOOR = 250;
/** Home is paged only down to the last gather's newest post if that gather is this recent. */
const HOME_INCREMENTAL_MS = 6 * HOUR;
/** How often progressive results are merged while gathering. */
const PARTIAL_MS = 600;

interface RefreshOptions {
  forceProfile?: boolean;
  /** Called (throttled) while gathering, after early results were merged into the pool. */
  onPartial?: () => void;
  /** Opaque key of what was asked for (topics, servers…), remembered as `coverage.key`. */
  coverageKey?: string;
  /**
   * Only add posts for the given topic(s) to the pool: skips trends and leaves what the
   * last full gather recorded (time, coverage, source counts) untouched.
   */
  topicOnly?: boolean;
}

/** What the last gather fetched, so the app can tell whether a view needs a new gather. */
interface Coverage {
  sources: SourceId[];
  key: string;
  /** Communities (name@host) read in the last gather. */
  groups?: string[];
}

interface StoredCandidate extends Omit<
  Candidate,
  'sources' | 'boostedBy' | 'trendingServers' | 'neighborBoosts' | 'topicIds'
> {
  topicIds?: string[];
  sources: SourceId[];
  boostedBy: string[];
  trendingServers: string[];
  neighborBoosts?: string[];
}

function toStored(c: Candidate): StoredCandidate {
  return {
    ...c,
    sources: [...c.sources],
    boostedBy: [...c.boostedBy],
    trendingServers: [...c.trendingServers],
    neighborBoosts: c.neighborBoosts ? [...c.neighborBoosts] : undefined,
    topicIds: c.topicIds ? [...c.topicIds] : undefined,
  };
}
function fromStored(c: StoredCandidate): Candidate {
  return {
    ...c,
    sources: new Set(c.sources),
    boostedBy: new Set(c.boostedBy),
    trendingServers: new Set(c.trendingServers),
    neighborBoosts: c.neighborBoosts ? new Set(c.neighborBoosts) : undefined,
    topicIds: c.topicIds ? new Set(c.topicIds) : undefined,
  };
}

type EngagementKind =
  | 'like'
  | 'boost'
  | 'reply'
  | 'bookmark'
  | 'open'
  | 'impression';

/** Label (y) and sample weight for each kind of engagement, for online learning. */
const ENGAGEMENT: Record<EngagementKind, [number, number]> = {
  like: [1, 1],
  boost: [1, 1.2],
  reply: [1, 1.4],
  bookmark: [1, 1.2],
  open: [1, 0.5],
  impression: [0, 0.12],
};
const LEARN_BIAS = -1.7; // logit of a ~15% base engagement rate
const LEARN_CLAMP = 2.5;

/**
 * Trim the pool fairly: each source first keeps its newest posts (up to a floor), then
 * the rest is filled newest-first. A pure recency cut would always evict slower sources
 * (Lemmy "Hot" posts, taste neighbours' posts are hours to days old) in favour of the
 * fast stream of fresh Mastodon posts.
 */
export function capPool(
  list: Candidate[],
  max = MAX_POOL,
  floor = POOL_SOURCE_FLOOR,
): Candidate[] {
  if (list.length <= max) return list;
  const time = (c: Candidate) => Date.parse(c.status.createdAt) || 0;
  const sorted = [...list].sort((a, b) => time(b) - time(a));
  const keep = new Set<Candidate>();
  const perSource = new Map<string, number>();
  const share = Math.min(floor, Math.floor(max / 20));
  for (const c of sorted) {
    for (const s of c.sources) {
      const n = perSource.get(s) ?? 0;
      if (n < share) {
        keep.add(c);
        perSource.set(s, n + 1);
        break;
      }
    }
  }
  for (const c of sorted) {
    if (keep.size >= max) break;
    keep.add(c);
  }
  return sorted.filter((c) => keep.has(c));
}

export class ForYouEngine {
  readonly client: MastoClient;
  readonly guest: boolean;
  private kv: KV;
  private ns: string;
  private now: () => number;

  profile: UserProfile | null = null;
  candidates = new Map<string, Candidate>();
  trends: TrendData = { tags: new Map(), links: new Map(), servers: [] };
  feedback: FeedbackStore = { seen: {}, seenAt: {} };
  lastRefresh = 0;
  seed = String(Math.random());
  /** Per-source counts from the last refresh (for the UI). */
  sourceCounts: Partial<Record<SourceId, number>> = {};
  /** What the last full gather covered. */
  coverage: Coverage | null = null;
  private homeNewestId: string | undefined;
  private groupsNewestId: string | undefined;
  private profileRebuild: Promise<unknown> | null = null;
  private seenThisSession = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<void> | null = null;
  /** Watch: gathered videos (separate from the post pool) and the gather's memory. */
  videoPool = new Map<string, Candidate>();
  videoState: VideoState = emptyVideoState();
  private videoGathering: Promise<void> | null = null;
  private videoGatheringKey = '';
  private lastSettings: Settings | null = null;
  /** The last ranking, so engagement can be learned from its features. */
  private lastRanked = new Map<string, RankedPost>();
  /** Why posts and videos were left out of the last ranking (filter reason → count). */
  lastLeftOut: Record<string, number> = {};
  lastVideoLeftOut: Record<string, number> = {};

  constructor(opts: EngineOptions) {
    this.client = new MastoClient({
      instance: opts.instance,
      accessToken: opts.accessToken,
      fetch: opts.fetch,
    });
    this.guest = !opts.accessToken;
    this.kv = opts.kv;
    this.ns = `shoal:${opts.instance}:${opts.storageKey ?? (this.guest ? 'guest' : 'me')}`;
    this.now = opts.now ?? (() => Date.now());
  }

  // --- persistence ------------------------------------------------------------------

  async load(): Promise<void> {
    const [profile, cands, trends, feedback, meta] = await Promise.all([
      this.kv.get<any>(`${this.ns}:profile`),
      this.kv.get<StoredCandidate[]>(`${this.ns}:candidates`),
      this.kv.get<any>(`${this.ns}:trends`),
      this.kv.get<FeedbackStore>(`${this.ns}:feedback`),
      this.kv.get<{
        lastRefresh: number;
        seed: string;
        sourceCounts: any;
        coverage?: Coverage;
        homeNewestId?: string;
        groupsNewestId?: string;
      }>(`${this.ns}:meta`),
    ]);
    const [videos, videoState] = await Promise.all([
      this.kv.get<StoredCandidate[]>(`${this.ns}:videos`),
      this.kv.get<VideoState>(`${this.ns}:videoState`),
    ]);
    if (videos)
      this.videoPool = new Map(videos.map((c) => [c.key, fromStored(c)]));
    if (videoState) this.videoState = { ...emptyVideoState(), ...videoState };
    if (profile) this.profile = profileFromJSON(profile);
    if (cands)
      this.candidates = new Map(cands.map((c) => [c.key, fromStored(c)]));
    if (trends)
      this.trends = {
        tags: new Map(trends.tags),
        links: new Map(trends.links),
        servers: trends.servers || [],
      };
    if (feedback) {
      this.feedback = {
        seen: feedback.seen ?? {},
        seenAt: feedback.seenAt ?? {},
        learned: feedback.learned ?? {},
        arms: feedback.arms ?? {},
        events: feedback.events ?? 0,
      };
    }
    if (meta) {
      this.lastRefresh = meta.lastRefresh || 0;
      this.seed = meta.seed || this.seed;
      this.sourceCounts = meta.sourceCounts || {};
      this.coverage = meta.coverage || null;
      this.homeNewestId = meta.homeNewestId;
      this.groupsNewestId = meta.groupsNewestId;
    }
    this.pruneSeen();
  }

  private async saveAll(): Promise<void> {
    await Promise.all([
      this.profile
        ? this.kv.set(`${this.ns}:profile`, profileToJSON(this.profile))
        : null,
      this.savePosts('candidates', this.candidates),
      this.kv.set(`${this.ns}:trends`, {
        tags: [...this.trends.tags],
        links: [...this.trends.links],
        servers: this.trends.servers,
      }),
      this.kv.set(`${this.ns}:meta`, {
        lastRefresh: this.lastRefresh,
        seed: this.seed,
        sourceCounts: this.sourceCounts,
        coverage: this.coverage,
        homeNewestId: this.homeNewestId,
        groupsNewestId: this.groupsNewestId,
      }),
      this.saveFeedback(),
    ]);
  }

  private async savePosts(
    name: 'candidates' | 'videos',
    posts: Map<string, Candidate>,
  ): Promise<void> {
    const key = `${this.ns}:${name}`;
    const list = [...posts.values()].map(toStored);
    try {
      await this.kv.set(key, list);
    } catch (e) {
      // Something put a non-cloneable value (e.g. a UI proxy) into a post: save a plain copy.
      if ((e as Error)?.name !== 'DataCloneError') throw e;
      await this.kv.set(key, JSON.parse(JSON.stringify(list)));
    }
  }

  private saveFeedback(): Promise<void> {
    return this.kv.set(`${this.ns}:feedback`, this.feedback);
  }

  private saveFeedbackSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveFeedback().catch(() => {});
    }, 2000);
  }

  private pruneSeen() {
    const cutoff = this.now() - 7 * DAY;
    for (const [k, t] of Object.entries(this.feedback.seenAt)) {
      if (t < cutoff) {
        delete this.feedback.seenAt[k];
        delete this.feedback.seen[k];
      }
    }
  }

  /**
   * Start over: forget every gathered post, trend, the learned profile and all cached
   * network answers, so the next refresh rebuilds everything from scratch. What it learned
   * from you and the posts you've seen are kept.
   */
  async reset(): Promise<void> {
    await Promise.all([
      this.refreshing?.catch(() => {}),
      this.videoGathering?.catch(() => {}),
    ]);
    this.candidates = new Map();
    this.trends = { tags: new Map(), links: new Map(), servers: [] };
    this.profile = null;
    this.lastRefresh = 0;
    this.sourceCounts = {};
    this.coverage = null;
    this.homeNewestId = undefined;
    this.groupsNewestId = undefined;
    this.lastRanked = new Map();
    this.seenThisSession = new Set();
    this.videoPool = new Map();
    this.videoState = emptyVideoState();
    resetNetworkState();
    await Promise.all([
      this.kv.set(`${this.ns}:profile`, null),
      this.kv.set(`${this.ns}:candidates`, []),
      this.kv.set(`${this.ns}:trends`, { tags: [], links: [], servers: [] }),
      this.kv.set(`${this.ns}:meta`, {
        lastRefresh: 0,
        seed: this.seed,
        sourceCounts: {},
        coverage: null,
      }),
      this.kv.set(`${this.ns}:videos`, []),
      this.kv.set(`${this.ns}:videoState`, emptyVideoState()),
    ]);
  }

  // --- gathering --------------------------------------------------------------------

  isStale(maxAgeMs = 10 * 60_000): boolean {
    return this.now() - this.lastRefresh > maxAgeMs;
  }

  get isRefreshing(): boolean {
    return !!this.refreshing;
  }

  refresh(
    settings: Settings,
    onProgress?: (p: Progress) => void,
    opts: RefreshOptions = {},
  ): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh(settings, onProgress, opts).finally(
        () => {
          this.refreshing = null;
        },
      );
    }
    return this.refreshing;
  }

  private async doRefresh(
    settings: Settings,
    onProgress?: (p: Progress) => void,
    opts: RefreshOptions = {},
  ) {
    try {
      await this.gather(settings, onProgress, opts);
    } finally {
      // The per-refresh cap only applies to gathering; resolving posts while you scroll
      // is still protected by the server's own X-RateLimit-Remaining.
      this.client.setCap(0);
    }
  }

  private async gather(
    settings: Settings,
    onProgress?: (p: Progress) => void,
    opts: RefreshOptions = {},
  ) {
    const now = this.now();
    const report = (
      phase: Progress['phase'],
      message: Text,
      done = 0,
      total = 0,
    ) => onProgress?.({ phase, message, done, total });

    if (this.guest) {
      if (!opts.topicOnly || !this.profile)
        this.profile = emptyProfile(this.client.instance, now);
    } else if (!this.profile || opts.forceProfile) {
      report('profile', /*i18n*/ 'Learning what you like…');
      this.profile = await buildProfile(
        this.client,
        (m) => report('profile', m),
        now,
      );
    } else if (
      now - this.profile.builtAt > PROFILE_TTL &&
      !this.profileRebuild
    ) {
      // Stale-while-revalidate: gather with the current profile; the new one is used next time.
      this.profileRebuild = buildProfile(this.client.twin(), () => {}, now)
        .then((p) => {
          this.profile = p;
          return this.kv.set(`${this.ns}:profile`, profileToJSON(p));
        })
        .catch(() => {})
        .finally(() => {
          this.profileRebuild = null;
        });
    }

    // Cap requests to the home server for this refresh (the profile above is not counted).
    this.client.setCap(
      this.guest ? 0 : HOME_REQUEST_CAP[settings.budget ?? 'normal'],
    );
    const trends: TrendData = {
      tags: new Map(),
      links: new Map(),
      servers: [],
    };
    // Home and the Groups list are fetched incrementally when the pool already holds the
    // earlier part.
    const recent = now - this.lastRefresh < HOME_INCREMENTAL_MS;
    const since = (source: SourceId, newestId?: string) =>
      recent && [...this.candidates.values()].some((c) => c.sources.has(source))
        ? newestId
        : undefined;
    const ctx: SourceContext = {
      client: this.client,
      profile: this.profile!,
      settings,
      now,
      trends,
      homeSinceId: since('home', this.homeNewestId),
      groupsSinceId: since('groups', this.groupsNewestId),
    };
    const counts: Partial<Record<SourceId, number>> = {};
    const items: RawItem[] = [];
    const on = this.guest && !opts.topicOnly ? null : settings.sources;
    const keep = (it: RawItem) => !on || on[it.source];

    // Progressive results: merge what has arrived so far so the feed can show it early.
    const base = this.candidates;
    let partialTimer: ReturnType<typeof setTimeout> | null = null;
    let finished = false;
    let took = 0; // how long the last one kept the device busy
    const partial = () => {
      if (!opts.onPartial || partialTimer || finished) return;
      partialTimer = setTimeout(
        () => {
          partialTimer = null;
          if (finished) return;
          const started = performance.now();
          this.candidates = this.mergePool(
            items.filter(keep),
            base,
            settings,
            now,
          );
          opts.onPartial?.();
          took = performance.now() - started;
          // Slow devices get fewer of these, so they stay usable meanwhile.
        },
        Math.max(PARTIAL_MS, took * 8),
      );
    };

    type Job = [SourceId, () => Promise<RawItem[]>];
    const run = async ([id, fn]: Job) => {
      try {
        const got = await fn();
        counts[id] = (counts[id] ?? 0) + got.length;
        items.push(...got);
        if (got.length) partial();
        return got;
      } catch (e) {
        console.warn('Shoal: source failed', id, e); // the others still count
        return [];
      }
    };

    if (this.guest && opts.topicOnly) {
      // Guests can browse topics too: their hashtags are public on most servers.
      report('sources', /*i18n*/ 'Gathering posts for this topic…', 0, 1);
      await run(['interests', () => fetchInterests(ctx)]);
    } else if (this.guest) {
      report(
        'sources',
        /*i18n*/ {
          id: 'Gathering posts from {server}…',
          values: { server: this.client.instance },
        },
        0,
        1,
      );
      await run(['homeTrending', () => fetchGuest(ctx)]);
    } else {
      const on = settings.sources;
      // Phase 1: independent sources (trending first so trending links/tags are known).
      const phase1: Job[] = [];
      if (on.home || on.friendsOfFriends)
        phase1.push(['home', () => fetchHome(ctx)]);
      if (on.lists) phase1.push(['lists', () => fetchLists(ctx)]);
      if (on.followedTags)
        phase1.push(['followedTags', () => fetchFollowedTags(ctx)]);
      if (on.affinityTags)
        phase1.push(['affinityTags', () => fetchAffinityTags(ctx)]);
      if (on.interests) phase1.push(['interests', () => fetchInterests(ctx)]);
      if (on.search) phase1.push(['search', () => fetchSearch(ctx)]);
      if (on.communities)
        phase1.push(['communities', () => fetchCommunities(ctx)]);
      if (on.groups) phase1.push(['groups', () => fetchGroups(ctx)]);
      if (on.tasteNeighbors)
        phase1.push(['tasteNeighbors', () => fetchTasteNeighbors(ctx)]);
      // Trends are always fetched for the trending features; their posts are kept only if enabled.
      if (!opts.topicOnly)
        phase1.push(['homeTrending', () => fetchHomeTrending(ctx)]);
      if (on.fediTrending || on.trendingLinks)
        phase1.push(['fediTrending', () => fetchFediTrending(ctx)]);
      if (on.local) phase1.push(['local', () => fetchLocal(ctx)]);

      let done = 0;
      const total =
        phase1.length +
        (on.trendingLinks ? 1 : 0) +
        (on.friendsOfFriends ? 1 : 0);
      report('sources', /*i18n*/ 'Gathering posts…', 0, total);
      // Phase 2 jobs start as soon as what they depend on is ready (not after all of phase 1).
      const started = new Map<SourceId, Promise<RawItem[]>>();
      for (const job of phase1) {
        started.set(
          job[0],
          run(job).then((r) => {
            report(
              'sources',
              /*i18n*/ {
                id: 'Gathering posts… ({n} from {source})',
                values: { n: counts[job[0]] ?? 0, source: job[0] },
              },
              ++done,
              total,
            );
            return r;
          }),
        );
      }
      const phase2: Promise<unknown>[] = [];
      if (on.trendingLinks) {
        phase2.push(
          (started.get('fediTrending') ?? Promise.resolve([]))
            .then(() => run(['trendingLinks', () => fetchTrendingLinks(ctx)]))
            .then(() =>
              report('sources', /*i18n*/ 'Gathering posts…', ++done, total),
            ),
        );
      }
      if (on.friendsOfFriends) {
        phase2.push(
          (started.get('home') ?? Promise.resolve([] as RawItem[]))
            .then((homeItems) =>
              run([
                'friendsOfFriends',
                () =>
                  fetchFriendsOfFriends(ctx, [
                    ...homeItems,
                    ...this.homeItemsFromPool(base),
                  ]),
              ]),
            )
            .then(() =>
              report('sources', /*i18n*/ 'Gathering posts…', ++done, total),
            ),
        );
      }
      await Promise.all([...started.values(), ...phase2]);
    }
    finished = true;
    if (partialTimer) clearTimeout(partialTimer);

    report('ranking', /*i18n*/ 'Ranking…');
    // Merge onto the current pool (it may hold partial results whose posts were resolved meanwhile).
    this.candidates = this.mergePool(
      items.filter(keep),
      this.candidates,
      settings,
      now,
    );
    if (opts.topicOnly) {
      this.saveAll().catch(() => {});
      report('done', '');
      return;
    }
    this.trends = trends;
    this.sourceCounts = counts;
    if (ctx.homeNewestId) this.homeNewestId = ctx.homeNewestId;
    if (ctx.groupsNewestId) this.groupsNewestId = ctx.groupsNewestId;
    this.lastRefresh = now;
    this.coverage = {
      sources: on ? (Object.keys(on) as SourceId[]).filter((k) => on[k]) : [],
      key: opts.coverageKey ?? '',
      groups: ctx.groupsFetched ?? [],
    };
    this.seed = String(Math.random());
    // Persist in the background: never block the feed on storage.
    this.saveAll().catch((e) => {
      console.warn('Shoal: saving the For You pool failed', e);
    });
    report('done', '');
  }

  /** Merge freshly fetched items onto an existing pool (old posts within max age are kept). */
  private mergePool(
    items: RawItem[],
    old: Map<string, Candidate>,
    settings: Settings,
    now: number,
  ): Map<string, Candidate> {
    const home = this.client.instance;
    const fresh = mergeCandidates(items, home, now);
    const maxAge = settings.filters.maxAgeHours * HOUR;
    // Posts older than any feed shows (hashtag timelines return plenty) only take space.
    for (const [key, f] of fresh)
      if (now - Date.parse(f.status.createdAt) >= maxAge) fresh.delete(key);
    for (const [key, o] of old) {
      const f = fresh.get(key);
      if (f) {
        if (o.localId && !f.localId) f.localId = o.localId;
        // Keep an already-resolved home-server copy (saves a lookup while scrolling).
        if (o.instance === home && f.instance !== home) {
          f.status = {
            ...o.status,
            repliesCount: Math.max(
              o.status.repliesCount ?? 0,
              f.counts.replies,
            ),
            reblogsCount: Math.max(
              o.status.reblogsCount ?? 0,
              f.counts.reblogs,
            ),
            // A group post's other count is Lemmy's upvotes, not likes.
            favouritesCount:
              o.group || f.group
                ? o.status.favouritesCount
                : Math.max(o.status.favouritesCount ?? 0, f.counts.favourites),
          };
          f.instance = home;
        }
        for (const s of o.sources) f.sources.add(s);
        for (const b of o.boostedBy) f.boostedBy.add(b);
        if (o.neighborBoosts)
          for (const b of o.neighborBoosts)
            (f.neighborBoosts ??= new Set()).add(b);
        if (o.topicIds)
          for (const t of o.topicIds) (f.topicIds ??= new Set()).add(t);
        if (o.general) f.general = true;
        if (o.group && !f.group) f.group = o.group;
        if (o.lemmyContent && !f.lemmyContent) f.lemmyContent = o.lemmyContent;
        if (o.lemmyTried) f.lemmyTried = true;
      } else if (now - Date.parse(o.status.createdAt) < maxAge) {
        fresh.set(key, o);
      }
    }
    return new Map(
      capPool([...fresh.values()], settings.poolLimit).map((c) => [c.key, c]),
    );
  }

  /** Home-timeline posts already in the pool, as raw items (for friends-of-friends). */
  private homeItemsFromPool(pool_: Map<string, Candidate>): RawItem[] {
    const out: RawItem[] = [];
    for (const c of pool_.values()) {
      if (!c.sources.has('home')) continue;
      if (!c.boostedBy.size)
        out.push({ status: c.status, instance: c.instance, source: 'home' });
      for (const b of c.boostedBy)
        out.push({
          status: c.status,
          instance: c.instance,
          source: 'home',
          boostedBy: b,
        });
    }
    return out;
  }

  // --- Watch (videos) ------------------------------------------------------------------

  get isGatheringVideos(): boolean {
    return !!this.videoGathering;
  }

  /**
   * Gather videos for Watch (only while it's open). Adds to the video pool; `more`
   * continues further down Loops creators' lists. One run at a time.
   */
  gatherVideos(opts: VideoGatherOptions): Promise<void> {
    const key = videoGatherKey(opts);
    // The same gather is already running: wait for it. A different one (another topic or
    // source setup) runs after it, so it never reports the other one's videos as its own.
    if (this.videoGathering && this.videoGatheringKey === key)
      return this.videoGathering;
    const before = this.videoGathering?.catch(() => {}) ?? Promise.resolve();
    const run: Promise<void> = before
      .then(() => this.doGatherVideos(opts))
      .finally(() => {
        if (this.videoGathering === run) {
          this.videoGathering = null;
          this.videoGatheringKey = '';
        }
      });
    this.videoGathering = run;
    this.videoGatheringKey = key;
    return run;
  }

  private async doGatherVideos(opts: VideoGatherOptions) {
    const now = this.now();
    if (!this.profile) this.profile = emptyProfile(this.client.instance, now);
    const state = this.videoState;
    const trendTags = [...this.trends.tags.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t);
    state.errors = {};
    const counts: VideoState['counts'] = {};
    const run = async (
      source: 'videos' | 'loops',
      fetching: Promise<RawItem[]>,
    ) => {
      try {
        const got = await fetching;
        counts[source] = got.length;
        return got;
      } catch (e) {
        state.errors[source] = String((e as Error)?.message || e);
        return [];
      }
    };
    const items = (
      await Promise.all([
        opts.sources.videos && !opts.more
          ? run(
              'videos',
              fetchMastodonVideos(
                this.client,
                this.profile,
                trendTags,
                opts.topic,
              ),
            )
          : [],
        opts.sources.loops
          ? run('loops', fetchLoopsVideos(opts, state, this.profile, now))
          : [],
      ])
    ).flat();
    const fresh = mergeCandidates(items, this.client.instance, now);
    const maxAge = WATCH_MAX_AGE_HOURS * HOUR;
    for (const [key, o] of this.videoPool) {
      const f = fresh.get(key);
      if (f) {
        for (const s of o.sources) f.sources.add(s);
        if (o.topicIds)
          for (const t of o.topicIds) (f.topicIds ??= new Set()).add(t);
        if (o.general) f.general = true;
      } else if (now - Date.parse(o.status.createdAt) < maxAge)
        fresh.set(key, o);
    }
    for (const [key, c] of fresh)
      if (now - Date.parse(c.status.createdAt) >= maxAge) fresh.delete(key);
    this.videoPool = new Map(
      capPool([...fresh.values()], MAX_VIDEO_POOL).map((c) => [c.key, c]),
    );
    state.lastGather = now;
    state.counts = counts;
    await Promise.all([
      this.savePosts('videos', this.videoPool),
      this.kv.set(`${this.ns}:videoState`, state),
    ]).catch(() => {});
  }

  /**
   * Watch's full reload: forget every gathered video and where each list continues, so the
   * next gather starts from scratch. Seen marks are kept.
   */
  async resetVideos(): Promise<void> {
    await this.videoGathering?.catch(() => {});
    this.videoPool = new Map();
    this.videoState = emptyVideoState();
    await Promise.all([
      this.kv.set(`${this.ns}:videos`, []),
      this.kv.set(`${this.ns}:videoState`, emptyVideoState()),
    ]).catch(() => {});
  }

  /** Can scrolling on bring more videos (Loops creators with more pages)? */
  get moreVideos(): boolean {
    return moreVideosAvailable(this.videoState);
  }

  /** Every video Watch can show: the video pool plus videos already in the post pool. */
  allVideos(): Candidate[] {
    const out = new Map<string, Candidate>();
    for (const c of this.candidates.values())
      if (hasVideo(c.status)) out.set(c.key, c);
    for (const c of this.videoPool.values())
      if (!out.has(c.key)) out.set(c.key, c);
    return [...out.values()];
  }

  // --- ranking ----------------------------------------------------------------------

  /** Rank the gathered posts for a feed. */
  rank(
    settings: Settings,
    { viewTopic }: { viewTopic?: Interest | null } = {},
  ): RankedPost[] {
    this.lastSettings = settings;
    this.lastLeftOut = {};
    const out = this.rankList(
      [...this.candidates.values()],
      settings,
      viewTopic,
      this.lastLeftOut,
    );
    this.lastRanked = new Map(out.map((r) => [r.candidate.key, r]));
    return out;
  }

  /**
   * Rank videos with a feed's settings: the same ranking as For You. Two filters fit video
   * instead: an older age limit (video platforms post less often), and no minimum number of
   * interactions for discovery (fresh videos haven't collected any yet, and Loops' own For You
   * already picked them); well-liked videos still rank first.
   */
  rankVideos(
    settings: Settings,
    { viewTopic }: { viewTopic?: Interest | null } = {},
  ): RankedPost[] {
    const filters = {
      ...settings.filters,
      maxAgeHours: WATCH_MAX_AGE_HOURS,
      mediaOnly: false,
      minDiscoveryEngagement: 0,
    };
    this.lastVideoLeftOut = {};
    const out = this.rankList(
      this.allVideos(),
      { ...settings, filters },
      viewTopic,
      this.lastVideoLeftOut,
    );
    for (const r of out) this.lastRanked.set(r.candidate.key, r);
    return out;
  }

  private rankList(
    candidates: Candidate[],
    settings: Settings,
    viewTopic: Interest | null | undefined,
    stats: Record<string, number>,
  ) {
    this.profile ??= emptyProfile(this.client.instance, this.now());
    // Guests have a fixed set of public sources; show everything they fetched.
    if (this.guest)
      settings = {
        ...settings,
        sources: undefined as unknown as Settings['sources'],
      };
    return rank({
      candidates,
      settings,
      viewTopic,
      stats,
      profile: this.profile,
      trends: this.trends,
      feedback: this.feedback,
      now: this.now(),
      seed: this.seed,
    });
  }

  // --- learning -----------------------------------------------------------------

  /**
   * Learn from what you do with posts in the feed:
   * - online logistic regression nudges per-feature weight adjustments
   *   (positive events pull weights toward the post's features, impressions
   *   without engagement are weak negatives);
   * - Thompson-sampling arms per source track how often each source earns engagement.
   */
  recordEngagement(key: string, kind: EngagementKind) {
    const r = this.lastRanked.get(key);
    const c = r?.candidate ?? this.candidates.get(key);
    if (!c) return;
    const fb = this.feedback;
    const [y, w] = ENGAGEMENT[kind];
    const arms = (fb.arms ??= {});
    const src = primarySource(c);
    const arm = (arms[src] ??= [0, 0]);
    if (kind === 'impression') arm[1] += 1;
    else arm[0] += 1;

    const learning = this.lastSettings?.learning;
    if (r && learning?.enabled !== false) {
      const lr = 0.15 * (learning?.rate ?? 0.5) * w;
      const learned = (fb.learned ??= {});
      let z = LEARN_BIAS;
      for (const [k, v] of Object.entries(learned) as [FeatureName, number][])
        z += v * (r.features[k] ?? 0);
      const p = 1 / (1 + Math.exp(-z));
      for (const [k, f] of Object.entries(r.features) as [
        FeatureName,
        number,
      ][]) {
        if (!f || k === 'alreadySeen') continue;
        const next = (learned[k] ?? 0) + lr * (y - p) * f;
        learned[k] = Math.max(
          -LEARN_CLAMP,
          Math.min(LEARN_CLAMP, Math.round(next * 1000) / 1000),
        );
      }
    }
    if (kind !== 'impression') fb.events = (fb.events ?? 0) + 1;
    this.saveFeedbackSoon();
  }

  resetLearning() {
    this.feedback.learned = {};
    this.feedback.arms = {};
    this.feedback.events = 0;
    this.saveFeedbackSoon();
  }

  // --- interest helpers ---------------------------------------------------------

  /** Hashtags that often appear together with an interest's tags in the current pool. */
  suggestTags(interest: Interest, n = 8): string[] {
    const own = new Set(interest.tags.map((t) => t.toLowerCase()));
    if (!own.size) return [];
    const co = new Map<string, number>();
    for (const c of this.candidates.values()) {
      const tags = (c.status.tags || []).map((t) => t.name.toLowerCase());
      if (!tags.some((t) => own.has(t))) continue;
      for (const t of new Set(tags))
        if (!own.has(t) && t.length > 1) co.set(t, (co.get(t) ?? 0) + 1);
    }
    return [...co.entries()]
      .filter(([, v]) => v >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([t]) => t);
  }

  /** Hashtag autocomplete via your server's search. */
  async searchHashtags(q: string): Promise<{ name: string; uses: number }[]> {
    const query = q.replace(/^#/, '').trim();
    if (query.length < 2) return [];
    const res = await this.client
      .get<{ hashtags: any[] }>('/api/v2/search', {
        q: query,
        type: 'hashtags',
        limit: 8,
      })
      .catch(() => ({ hashtags: [] }));
    return (res.hashtags || []).map((h) => ({
      name: String(h.name).toLowerCase(),
      uses: (h.history || []).reduce(
        (a: number, d: any) => a + Number(d.uses || 0),
        0,
      ),
    }));
  }

  /** Find fediverse communities (Lemmy/PieFed…) by name. */
  async findGroups(
    q: string,
    hub = this.lastSettings?.servers?.lemmyHub || GROUP_SEARCH_HUB,
  ): Promise<GroupSearchResult[]> {
    return searchGroups(this.client.forServer(hub), q).catch(() => []);
  }

  // --- feedback ---------------------------------------------------------------------

  resetFeedback() {
    this.feedback = { ...this.feedback, seen: {}, seenAt: {} };
    this.saveFeedbackSoon();
  }

  /** Record that posts scrolled past (once per session per post). */
  markSeen(keys: string[]) {
    let changed = false;
    for (const k of keys) {
      if (this.seenThisSession.has(k)) continue;
      this.seenThisSession.add(k);
      this.feedback.seen[k] = (this.feedback.seen[k] ?? 0) + 1;
      this.feedback.seenAt[k] = this.now();
      this.recordEngagement(k, 'impression');
      changed = true;
    }
    if (changed) this.saveFeedbackSoon();
  }

  // --- resolving remote posts ---------------------------------------------------------

  /**
   * Ensures candidates have a status object with home-server IDs so the user can
   * like/boost/reply. Remote copies are resolved via search (one request each).
   * Returns the local status per candidate key (missing if it couldn't be resolved).
   */
  async resolveLocal(cands: Candidate[]): Promise<Map<string, Status>> {
    const out = new Map<string, Status>();
    const home = this.client.instance;
    const todo: Candidate[] = [];
    for (const c of cands) {
      if (c.instance === home) out.set(c.key, c.status);
      else todo.push(c);
    }
    if (this.guest) return out;
    await pool(todo, 4, async (c) => {
      const res = await this.client.get<{ statuses: Status[] }>(
        '/api/v2/search',
        {
          q: c.status.url || c.key,
          type: 'statuses',
          resolve: true,
          limit: 1,
        },
      );
      const s = res?.statuses?.[0];
      if (s) {
        // Keep the best-known counts so the UI doesn't show a misleading "0 likes".
        s.repliesCount = Math.max(s.repliesCount ?? 0, c.counts.replies);
        s.reblogsCount = Math.max(s.reblogsCount ?? 0, c.counts.reblogs);
        if (!c.group)
          s.favouritesCount = Math.max(
            s.favouritesCount ?? 0,
            c.counts.favourites,
          );
        c.status = s;
        c.instance = home;
        c.localId = s.id;
        out.set(c.key, s);
      }
    });
    await this.withLemmyContent(cands, out);
    return out;
  }

  /**
   * Mastodon often shows a Lemmy post as just its title or a link. Use the post as Lemmy
   * shows it (title + text) instead, fetched once from the community's server if needed.
   */
  private async withLemmyContent(cands: Candidate[], out: Map<string, Status>) {
    const textLen = (html?: string) =>
      htmlToText(html || '')
        .replace(/https?:\/\/\S+/g, '')
        .trim().length;
    const need = cands.filter(
      (c) => c.group && out.has(c.key) && !c.lemmyContent && !c.lemmyTried,
    );
    // Short timeout: this runs while a page of posts loads (anything slower keeps Mastodon's copy).
    await pool(need, 6, async (c) => {
      c.lemmyTried = true;
      const m = String(out.get(c.key)?.url || c.key).match(
        /^https:\/\/([^/]+)\/post\/(\d+)/,
      );
      if (!m) return;
      const res = await this.client
        .forServer(m[1], 2500)
        .get<any>('/api/v3/post', { id: m[2] })
        .catch(() => null);
      const s = res?.postView ? groupPostToStatus(res.postView, m[1]) : null;
      if (s?.content) c.lemmyContent = s.content;
      if (s) {
        c.lemmyCounts = {
          likes: s.favouritesCount ?? 0,
          comments: s.repliesCount ?? 0,
        };
      }
    });
    for (const c of cands) {
      let s = out.get(c.key);
      if (!s || !c.group) continue;
      if (c.lemmyContent && textLen(s.content) + 15 < textLen(c.lemmyContent))
        s = { ...s, content: c.lemmyContent };
      // Lemmy's upvotes are shown on their own (`_upvotes`): the heart is for Mastodon likes.
      // Comments are the same thing on both sides, so the bigger count wins.
      const fromGroup = c.sources.has('groups');
      const upvotes =
        c.lemmyCounts?.likes ?? (fromGroup ? c.counts.favourites : 0);
      const comments =
        c.lemmyCounts?.comments ?? (fromGroup ? c.counts.replies : 0);
      s = {
        ...s,
        _upvotes: upvotes,
        repliesCount: Math.max(s.repliesCount || 0, comments),
      };
      out.set(c.key, s);
    }
  }
}
