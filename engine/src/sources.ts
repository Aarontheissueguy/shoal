/**
 * Candidate sources. Each source fetches raw posts; `mergeCandidates` then
 * dedupes them by URI into Candidates that remember every source they came from.
 *
 * How much each source fetches scales with the content budget
 * (light 0.5× · normal 1× · aggressive 1.6× · max 2.5×). Requests to your own
 * server are additionally capped per refresh (see MastoClient.setCap), so even
 * "max" stays well inside Mastodon's 300 requests / 5 minutes.
 */
import type { MastoClient } from './client.ts';
import { compileInterests, interestStrength } from './features.ts';
import {
  fetchGroupDirect,
  fetchGroupViaMastodon,
  isGroupAccount,
  parseGroup,
  type GroupRef,
} from './groups.ts';
import { TOPICS } from './topics.ts';
import type {
  Candidate,
  ContentBudget,
  Interest,
  Settings,
  SourceId,
  Status,
  UserProfile,
} from './types.ts';
import { addTo, HOUR, htmlToText, normAcct, pool, topEntries } from './util.ts';

export interface RawItem {
  status: Status;
  instance: string;
  source: SourceId;
  boostedBy?: string; // normalized acct of a followed booster
  neighbor?: string; // normalized acct of a taste neighbour who boosted/posted it
  topicIds?: string[]; // set when fetched for specific topics
  trendingServer?: string;
  group?: string; // community (name@host) when it arrived as a community's boost
  general?: boolean; // shown in feeds even though it also belongs to topics
}

/** Trending signals gathered while fetching (used as features, not candidates). */
export interface TrendData {
  tags: Map<string, number>; // tag -> number of servers trending it
  links: Map<string, number>; // url -> number of servers trending it
  servers: string[]; // servers we pulled trends from
}

export interface SourceContext {
  client: MastoClient; // home server (authenticated unless guest mode)
  profile: UserProfile;
  settings: Settings;
  now: number;
  trends: TrendData;
  /** Home timeline: stop paging at this id (posts up to it are already in the pool). */
  homeSinceId?: string;
  /** Set by fetchHome: newest home timeline id seen. */
  homeNewestId?: string;
  /** The same two for the Groups list. */
  groupsSinceId?: string;
  groupsNewestId?: string;
  /** Set by fetchGroups: communities read in this gather. */
  groupsFetched?: string[];
}

/** Compares Mastodon snowflake ids (numeric strings). */
function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

const DEFAULT_TREND_SERVERS = [
  'mastodon.social',
  'mastodon.online',
  'fosstodon.org',
  'hachyderm.io',
  'infosec.exchange',
  'mstdn.social',
  'chaos.social',
  'mas.to',
  'mastodon.world',
  'social.vivaldi.net',
  'techhub.social',
  'universeodon.com',
  'mastodon.art',
  'mstdn.science',
  'mathstodon.xyz',
  'norden.social',
];

/** Big general servers used to search interest hashtags across the fediverse. */
const HASHTAG_HUBS = ['mastodon.social', 'mastodon.online', 'mstdn.social'];

const BUDGET_MULTIPLIER: Record<ContentBudget, number> = {
  light: 0.5,
  normal: 1,
  aggressive: 1.6,
  max: 2.5,
};
/** Max requests to your own server per refresh (profile requests are on top, cached 6h). */
export const HOME_REQUEST_CAP: Record<ContentBudget, number> = {
  light: 60,
  normal: 110,
  aggressive: 170,
  max: 230,
};

const SOURCE_LIMITS = {
  home: 400,
  homeMax: 1000,
  listsMax: 6,
  listPosts: 40,
  followedTags: 10,
  affinityTags: 6,
  interestTags: 12,
  interestHubTags: 5,
  searchKeywords: 4,
  communities: 4,
  groups: 10,
  groupsMax: 32,
  groupPosts: 20,
  groupsList: 200,
  groupsListMax: 400,
  trendServers: 6,
  trendServersMax: 16,
  trendingLinks: 4,
  linkPosts: 20,
  friendsOfFriends: 8,
  fofPosts: 10,
  neighbors: 10,
  neighborPosts: 20,
  local: 40,
};
const L = SOURCE_LIMITS;

export function scale(ctx: SourceContext, n: number, max = Infinity): number {
  return Math.max(
    1,
    Math.min(
      max,
      Math.round(n * BUDGET_MULTIPLIER[ctx.settings.budget ?? 'normal']),
    ),
  );
}
const big = (ctx: SourceContext) =>
  BUDGET_MULTIPLIER[ctx.settings.budget ?? 'normal'] >= 1.6;

function tooOld(s: Status, ctx: SourceContext): boolean {
  return (
    ctx.now - Date.parse(s.createdAt) > ctx.settings.filters.maxAgeHours * HOUR
  );
}

function unwrap(
  s: Status,
  instance: string,
  source: SourceId,
  extra: Partial<RawItem> = {},
): RawItem {
  if (s.reblog) {
    const booster = normAcct(s.account.acct, instance);
    // A Lemmy-style community announcing a post: remember the community.
    const group = isGroupAccount(s.account) ? { group: booster } : {};
    return {
      status: s.reblog,
      instance,
      source,
      boostedBy: booster,
      ...group,
      ...extra,
    };
  }
  return { status: s, instance, source, ...extra };
}

async function tagTimeline(
  client: MastoClient,
  tags: string[],
  source: SourceId,
  limit = 20,
  concurrency = 4,
  topicsOf?: (tag: string) => string[] | undefined,
): Promise<RawItem[]> {
  const res = await pool(tags, concurrency, (tag) =>
    client.get<Status[]>(`/api/v1/timelines/tag/${encodeURIComponent(tag)}`, {
      limit,
    }),
  );
  return res.flatMap((list, i) => {
    const topicIds = topicsOf?.(tags[i]);
    return (list || []).map((s) =>
      unwrap(s, client.instance, source, topicIds ? { topicIds } : {}),
    );
  });
}

/** tag -> ids of the (non-hidden) topics that include it. */
function tagTopicMap(settings: Settings): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const i of settings.interests ?? []) {
    if (i.weight <= 0 || i.hideEverywhere) continue;
    for (const t of i.tags) {
      const k = t.toLowerCase();
      if (!m.has(k)) m.set(k, []);
      if (!m.get(k)!.includes(i.id)) m.get(k)!.push(i.id);
    }
  }
  return m;
}

/** Positive interests' tags, strongest interests first, deduped. */
function interestTags(settings: Settings): string[] {
  const out: string[] = [];
  const ints = [...(settings.interests ?? [])]
    .filter((i) => i.weight > 0 && !i.hideEverywhere)
    .sort((a, b) => b.weight - a.weight);
  // Round-robin so every interest gets some of the budget.
  const max = Math.max(0, ...ints.map((i) => i.tags.length));
  for (let k = 0; k < max; k++) {
    for (const i of ints) {
      const t = i.tags[k]?.toLowerCase();
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

// --- individual sources -------------------------------------------------------------

/**
 * A timeline of your server, newest first. Incremental: everything up to `since` is already
 * in the pool from the last gather. The first page is always re-read so fresh engagement
 * counts reach the newest posts.
 */
function readTimeline(
  ctx: SourceContext,
  path: string,
  total: number,
  since?: string,
): Promise<Status[]> {
  return ctx.client.paginate<Status>(
    path,
    { limit: 40 },
    total,
    (s) => tooOld(s, ctx),
    (page) => !!since && page.some((s) => compareIds(s.id, since) <= 0),
  );
}

export async function fetchHome(ctx: SourceContext): Promise<RawItem[]> {
  const posts = await readTimeline(
    ctx,
    '/api/v1/timelines/home',
    scale(ctx, L.home, L.homeMax),
    ctx.homeSinceId,
  );
  if (posts[0]?.id) ctx.homeNewestId = posts[0].id;
  return posts.map((s) => unwrap(s, ctx.client.instance, 'home'));
}

export async function fetchLists(ctx: SourceContext): Promise<RawItem[]> {
  // The Groups list belongs to the groups source (fetchGroupsList).
  const lists = ctx.profile.lists
    .filter((l) => l.id !== ctx.settings.servers?.groupsList)
    .slice(0, L.listsMax);
  const res = await pool(lists, 3, (l) =>
    ctx.client.get<Status[]>(`/api/v1/timelines/list/${l.id}`, {
      limit: L.listPosts,
    }),
  );
  return res.flatMap((list) =>
    (list || []).map((s) => unwrap(s, ctx.client.instance, 'lists')),
  );
}

export async function fetchFollowedTags(
  ctx: SourceContext,
): Promise<RawItem[]> {
  const ranked = [...ctx.profile.followedTags].sort(
    (a, b) =>
      (ctx.profile.tagAffinity.get(b) ?? 0) -
      (ctx.profile.tagAffinity.get(a) ?? 0),
  );
  return tagTimeline(
    ctx.client,
    ranked.slice(0, scale(ctx, L.followedTags)),
    'followedTags',
    big(ctx) ? 40 : 20,
  );
}

export async function fetchAffinityTags(
  ctx: SourceContext,
): Promise<RawItem[]> {
  const tags = topEntries(ctx.profile.tagAffinity, 60)
    .filter(([t, w]) => !ctx.profile.followedTags.has(t) && w >= 1)
    .slice(0, scale(ctx, L.affinityTags))
    .map(([t]) => t);
  return tagTimeline(ctx.client, tags, 'affinityTags');
}

/**
 * Interests: their hashtags on your server, plus the strongest ones on big hub
 * servers and on the interests' community servers (anonymous, public).
 */
export async function fetchInterests(ctx: SourceContext): Promise<RawItem[]> {
  const tags = interestTags(ctx.settings);
  if (!tags.length) return [];
  const map = tagTopicMap(ctx.settings);
  const topicsOf = (t: string) => map.get(t);
  const local = tagTimeline(
    ctx.client,
    tags.slice(0, scale(ctx, L.interestTags)),
    'interests',
    40,
    4,
    topicsOf,
  );
  const hubTags = tags.slice(0, scale(ctx, L.interestHubTags));
  const hubs = [...HASHTAG_HUBS.slice(0, big(ctx) ? 2 : 1)].filter(
    (h) => h !== ctx.client.instance,
  );
  const remote = Promise.all(
    hubs.map((h) =>
      tagTimeline(
        ctx.client.forServer(h),
        hubTags,
        'interests',
        30,
        3,
        topicsOf,
      ).catch(() => []),
    ),
  ).then((r) => r.flat());
  const [a, b] = await Promise.all([local.catch(() => []), remote]);
  return [...a, ...b];
}

/** Full-text search for interest keywords (Mastodon 4.2+ with search enabled; opted-in posts). */
export async function fetchSearch(ctx: SourceContext): Promise<RawItem[]> {
  const byKw = new Map<string, string[]>();
  for (const i of [...(ctx.settings.interests ?? [])].sort(
    (a, b) => b.weight - a.weight,
  )) {
    if (i.weight <= 0 || i.hideEverywhere) continue;
    for (const k of i.keywords) byKw.set(k, [...(byKw.get(k) ?? []), i.id]);
  }
  const kws = [...byKw.keys()].slice(0, scale(ctx, L.searchKeywords));
  const res = await pool(kws, 2, (q) =>
    ctx.client.get<{ statuses: Status[] }>('/api/v2/search', {
      q,
      type: 'statuses',
      limit: 20,
    }),
  );
  return res.flatMap((r, i) =>
    (r?.statuses || []).map((s) =>
      unwrap(s, ctx.client.instance, 'search', { topicIds: byKw.get(kws[i]) }),
    ),
  );
}

/** Community servers: local timelines of topic servers (from topics + General). */
export function communityServers(settings: Settings, home: string): string[] {
  const fromInterests = (settings.interests ?? [])
    .filter((i) => i.weight > 0 && !i.hideEverywhere)
    .flatMap((i) => i.communities);
  return [
    ...new Set(
      [...(settings.servers?.communities ?? []), ...fromInterests].map((s) =>
        s.toLowerCase(),
      ),
    ),
  ].filter((s) => s && s !== home);
}

/**
 * General-purpose servers: their local timelines cover everything, so a post from them
 * only counts for a topic if it matches the topic (hashtag, keyword or language).
 * Servers listed under several catalog topics are treated as general too.
 */
const BROAD_SERVERS = new Set([
  'chaos.social',
  'norden.social',
  'muenchen.social',
  'mastodon.green',
  'scholar.social',
  'mastodon.social',
  'mastodon.online',
  'mstdn.social',
  'mas.to',
  'hachyderm.io',
  'fosstodon.org',
  'floss.social',
  ...(() => {
    const n = new Map<string, number>();
    for (const t of TOPICS)
      for (const c of t.communities) n.set(c, (n.get(c) ?? 0) + 1);
    return [...n].filter(([, k]) => k >= 2).map(([c]) => c);
  })(),
]);

/** Whether a topic takes all of a server's local posts or only those matching the topic. */
export function serverMode(
  topic: Interest | undefined,
  server: string,
): 'matching' | 'all' {
  return (
    topic?.serverModes?.[server] ??
    (BROAD_SERVERS.has(server) ? 'matching' : 'all')
  );
}

export async function fetchCommunities(ctx: SourceContext): Promise<RawItem[]> {
  const servers = communityServers(ctx.settings, ctx.client.instance).slice(
    0,
    scale(ctx, L.communities, 10),
  );
  const general = new Set(
    (ctx.settings.servers?.communities ?? []).map((s) => s.toLowerCase()),
  );
  const positive = (ctx.settings.interests ?? []).filter(
    (i) => i.weight > 0 && !i.hideEverywhere,
  );
  const compiled = new Map(
    compileInterests(positive).map((ci) => [ci.interest.id, ci]),
  );
  const topicsOf = (server: string) =>
    positive
      .filter((i) => i.communities.map((x) => x.toLowerCase()).includes(server))
      .map((i) => i.id);
  const pages = BUDGET_MULTIPLIER[ctx.settings.budget] >= 2.5 ? 80 : 40;
  const res = await pool(servers, 3, (server) =>
    ctx.client
      .forServer(server)
      .paginate<Status>(
        '/api/v1/timelines/public',
        { local: true, limit: 40 },
        pages,
      ),
  );
  return res.flatMap((list, i) => {
    const server = servers[i];
    // Your own community list (General) feeds every feed, unfiltered.
    if (general.has(server))
      return (list || []).map((s) => unwrap(s, server, 'communities'));
    const ids = topicsOf(server);
    const out: RawItem[] = [];
    for (const s of list || []) {
      const item = unwrap(s, server, 'communities');
      let tags: string[] | null = null;
      let text = '';
      const topicIds = ids.filter((id) => {
        if (
          serverMode(
            positive.find((i) => i.id === id),
            server,
          ) === 'all'
        )
          return true;
        const ci = compiled.get(id);
        if (!ci) return false;
        if (!tags) {
          tags = (item.status.tags || []).map((t) => t.name.toLowerCase());
          text =
            `${item.status.spoilerText || ''}\n${htmlToText(item.status.content || '')}`.toLowerCase();
        }
        return interestStrength(ci, tags, text, item.status.language) > 0;
      });
      if (!topicIds.length) continue; // off-topic chatter on a general server
      item.topicIds = topicIds;
      out.push(item);
    }
    return out;
  });
}

/** Fediverse communities: from topics (tagged with the topic) and from General (general). */
export function groupList(
  settings: Settings,
  joined: string[] = [],
): { ref: GroupRef; topicIds?: string[]; general?: boolean }[] {
  const out = new Map<
    string,
    { ref: GroupRef; topicIds?: string[]; general?: boolean }
  >();
  const topics = [...(settings.interests ?? [])]
    .filter((i) => i.weight > 0 && !i.hideEverywhere)
    .sort((a, b) => b.weight - a.weight);
  // Round-robin (strongest topic first) so every topic's top communities fit in the budget.
  const add = (i: Interest, g: string) => {
    const ref = parseGroup(g);
    if (!ref) return;
    const cur = out.get(ref.handle) ?? { ref, topicIds: [] };
    if (!cur.topicIds) cur.topicIds = [];
    if (!cur.topicIds.includes(i.id)) cur.topicIds.push(i.id);
    out.set(ref.handle, cur);
  };
  // General communities (your General list + the ones you joined) mix into every feed
  // that uses this source. They take turns with the topics like one more topic.
  const general = [
    ...new Set(
      [...(settings.servers?.groups ?? []), ...joined].map((g) =>
        g.toLowerCase(),
      ),
    ),
  ];
  const addGeneral = (g: string) => {
    const ref = parseGroup(g);
    if (!ref) return;
    const cur = out.get(ref.handle);
    if (cur) cur.general = true; // in topics *and* general: keeps its topic tags, also shown in feeds
    else out.set(ref.handle, { ref, general: true });
  };
  const rounds = Math.max(
    0,
    general.length,
    ...topics.map((i) => (i.groups ?? []).length),
  );
  for (let k = 0; k < rounds; k++) {
    for (const i of topics) {
      const g = (i.groups ?? [])[k];
      if (g) add(i, g);
    }
    if (general[k]) addGeneral(general[k]);
  }
  return [...out.values()];
}

/**
 * The newest posts of every group you joined: they're in a Mastodon list that keeps them out
 * of Home. fetchGroups reads some groups in depth, this covers all of them. Groups boost
 * every comment too, which are left out here.
 */
async function fetchGroupsList(ctx: SourceContext): Promise<RawItem[]> {
  const id = ctx.settings.servers?.groupsList;
  if (!id) return [];
  const posts = await readTimeline(
    ctx,
    `/api/v1/timelines/list/${encodeURIComponent(id)}`,
    scale(ctx, L.groupsList, L.groupsListMax),
    ctx.groupsSinceId,
  );
  if (posts[0]?.id) ctx.groupsNewestId = posts[0].id;
  return posts
    .filter((s) => !(s.reblog ?? s).inReplyToId)
    .map((s) => unwrap(s, ctx.client.instance, 'groups', { general: true }));
}

export async function fetchGroups(ctx: SourceContext): Promise<RawItem[]> {
  const groups = groupList(ctx.settings, ctx.profile.joinedGroups ?? []).slice(
    0,
    scale(ctx, L.groups, L.groupsMax),
  );
  ctx.groupsFetched = groups.map((g) => g.ref.handle);
  const newest = fetchGroupsList(ctx).catch(() => []);
  const sorts: ('Hot' | 'New')[] = big(ctx) ? ['Hot', 'New'] : ['Hot'];
  // Different Lemmy servers mostly, so more can run at once without burdening any one of them.
  const res = await pool(groups, 6, async ({ ref, topicIds, general }) => {
    const anon = ctx.client.forServer(ref.host);
    const hub = ctx.settings.servers?.lemmyHub || undefined;
    const lists = await Promise.all(
      sorts.map((sort) => fetchGroupDirect(anon, ref, sort, L.groupPosts, hub)),
    );
    let statuses: Status[];
    let instance = ref.host;
    if (lists.every((l) => l === null)) {
      statuses = await fetchGroupViaMastodon(
        ctx.client,
        ref,
        L.groupPosts,
      ).catch(() => []);
      instance = ctx.client.instance;
    } else {
      statuses = lists.flatMap((l) => l ?? []);
    }
    const extra = {
      ...(topicIds?.length ? { topicIds } : {}),
      ...(general ? { general: true } : {}),
    };
    return statuses.map((s) => ({
      status: s,
      instance,
      source: 'groups' as SourceId,
      ...extra,
    }));
  });
  return [...res.flatMap((r) => r || []), ...(await newest)];
}

/** Collaborative filtering: what your taste neighbours boost and post. */
export async function fetchTasteNeighbors(
  ctx: SourceContext,
): Promise<RawItem[]> {
  const ns = (ctx.profile.neighbors ?? []).slice(
    0,
    scale(ctx, L.neighbors, 20),
  );
  const res = await pool(ns, 3, (n) =>
    ctx.client.get<Status[]>(`/api/v1/accounts/${n.id}/statuses`, {
      limit: L.neighborPosts,
      exclude_replies: true,
    }),
  );
  return res
    .flatMap((list, i) =>
      (list || []).map((s) =>
        unwrap(s, ctx.client.instance, 'tasteNeighbors', {
          neighbor: ns[i].acct,
        }),
      ),
    )
    .map((it) => {
      // A neighbour's boost is not a boost by someone you follow.
      if (it.boostedBy && !ctx.profile.following.has(it.boostedBy))
        delete it.boostedBy;
      return it;
    });
}

/** A server's trending posts; its trending tags and links go into `ctx.trends`. */
async function fetchTrends(
  ctx: SourceContext,
  client: MastoClient,
  source: SourceId,
  limit: number,
): Promise<RawItem[]> {
  const [statuses, more, tags, links] = await Promise.all([
    client
      .get<Status[]>('/api/v1/trends/statuses', { limit: 40 })
      .catch(() => []),
    big(ctx)
      ? client
          .get<Status[]>('/api/v1/trends/statuses', { limit: 40, offset: 40 })
          .catch(() => [])
      : [],
    client.get<any[]>('/api/v1/trends/tags', { limit }).catch(() => []),
    client.get<any[]>('/api/v1/trends/links', { limit }).catch(() => []),
  ]);
  for (const t of tags || [])
    if (t?.name) addTo(ctx.trends.tags, String(t.name).toLowerCase(), 1);
  for (const l of links || [])
    if (l?.url) addTo(ctx.trends.links, String(l.url), 1);
  return [...statuses, ...more].map((s) =>
    unwrap(s, client.instance, source, { trendingServer: client.instance }),
  );
}

export function fetchHomeTrending(ctx: SourceContext): Promise<RawItem[]> {
  return fetchTrends(ctx, ctx.client, 'homeTrending', 20);
}

/** Servers for fediverse trends: your list (or defaults), plus servers many follows live on. */
export function pickTrendServers(
  profile: UserProfile,
  home: string,
  n = L.trendServers,
  settings?: Settings,
): string[] {
  const custom = (settings?.servers?.trend ?? [])
    .map((s) => s.toLowerCase())
    .filter(Boolean);
  const auto = settings?.servers?.autoTrend ?? true;
  const fromFollows = auto
    ? topEntries(profile.followedServers, 20)
        .filter(([d, c]) => d && d !== home && c >= 3)
        .map(([d]) => d)
        .slice(0, Math.ceil(n / 2))
    : [];
  const base = custom.length ? custom : DEFAULT_TREND_SERVERS;
  const out: string[] = custom.length ? [...custom] : [...fromFollows];
  for (const d of [...base, ...fromFollows]) {
    if (out.length >= Math.max(n, custom.length)) break;
    if (d !== home && !out.includes(d)) out.push(d);
  }
  return out.filter((d) => d !== home).slice(0, Math.max(n, custom.length));
}

export async function fetchFediTrending(
  ctx: SourceContext,
): Promise<RawItem[]> {
  const servers = pickTrendServers(
    ctx.profile,
    ctx.client.instance,
    scale(ctx, L.trendServers, L.trendServersMax),
    ctx.settings,
  );
  ctx.trends.servers.push(...servers);
  const res = await pool(servers, 4, (server) =>
    fetchTrends(ctx, ctx.client.forServer(server), 'fediTrending', 10),
  );
  return res.flatMap((r) => r || []);
}

export async function fetchTrendingLinks(
  ctx: SourceContext,
): Promise<RawItem[]> {
  const links = topEntries(ctx.trends.links, scale(ctx, L.trendingLinks)).map(
    ([u]) => u,
  );
  const res = await pool(links, 2, (url) =>
    ctx.client.get<Status[]>('/api/v1/timelines/link', {
      url,
      limit: L.linkPosts,
    }),
  );
  return res.flatMap((list) =>
    (list || []).map((s) => unwrap(s, ctx.client.instance, 'trendingLinks')),
  );
}

/**
 * Accounts that several of your follows boost (or that you interact with a lot)
 * but you don't follow yet. Needs the home timeline items to find them.
 */
export async function fetchFriendsOfFriends(
  ctx: SourceContext,
  homeItems: RawItem[],
): Promise<RawItem[]> {
  const boosters = new Map<string, Set<string>>();
  const ids = new Map<string, string>();
  for (const it of homeItems) {
    if (!it.boostedBy) continue;
    const author = normAcct(it.status.account.acct, it.instance);
    if (ctx.profile.following.has(author) || author === ctx.profile.acct)
      continue;
    if (!boosters.has(author)) boosters.set(author, new Set());
    boosters.get(author)!.add(it.boostedBy);
    ids.set(author, it.status.account.id);
  }
  const score = new Map<string, number>();
  for (const [a, set] of boosters) {
    const s = set.size + (ctx.profile.authorAffinity.get(a) ?? 0) * 0.5;
    if (set.size >= 2 || s >= 2) score.set(a, s);
  }
  const picks = topEntries(score, scale(ctx, L.friendsOfFriends))
    .map(([a]) => ids.get(a)!)
    .filter(Boolean);
  const res = await pool(picks, 3, (id) =>
    ctx.client.get<Status[]>(`/api/v1/accounts/${id}/statuses`, {
      limit: L.fofPosts,
      exclude_replies: true,
      exclude_reblogs: true,
    }),
  );
  return res.flatMap((list) =>
    (list || []).map((s) => unwrap(s, ctx.client.instance, 'friendsOfFriends')),
  );
}

export async function fetchLocal(ctx: SourceContext): Promise<RawItem[]> {
  const list = await ctx.client.paginate<Status>(
    '/api/v1/timelines/public',
    { local: true, limit: 40 },
    big(ctx) ? 80 : 40,
  );
  return list.map((s) => unwrap(s, ctx.client.instance, 'local'));
}

/** Guest mode: public sources of a single server, so all IDs belong to it. */
export async function fetchGuest(ctx: SourceContext): Promise<RawItem[]> {
  const trending = await fetchHomeTrending(ctx);
  const trendTags = topEntries(ctx.trends.tags, 5).map(([t]) => t);
  const ints = interestTags(ctx.settings).slice(0, scale(ctx, 8));
  const [tagItems, intItems, local] = await Promise.all([
    tagTimeline(ctx.client, trendTags, 'homeTrending').catch(() => []),
    tagTimeline(ctx.client, ints, 'interests', 40, 4, (t) =>
      tagTopicMap(ctx.settings).get(t),
    ).catch(() => []),
    fetchLocal(ctx).catch(() => []),
  ]);
  return [...trending, ...tagItems, ...intItems, ...local];
}

// --- merging ------------------------------------------------------------------------

/** Dedupe raw items by URI. Prefers the copy on `homeInstance` (its IDs are actionable). */
export function mergeCandidates(
  items: RawItem[],
  homeInstance: string,
  now: number,
): Map<string, Candidate> {
  const out = new Map<string, Candidate>();
  for (const it of items) {
    const s = it.status;
    if (!s?.uri) continue;
    const key = s.uri;
    let c = out.get(key);
    if (!c) {
      c = {
        key,
        status: s,
        instance: it.instance,
        sources: new Set(),
        boostedBy: new Set(),
        trendingServers: new Set(),
        counts: { replies: 0, reblogs: 0, favourites: 0 },
        fetchedAt: now,
      };
      out.set(key, c);
    } else if (it.instance === homeInstance && c.instance !== homeInstance) {
      c.status = s;
      c.instance = it.instance;
    }
    c.sources.add(it.source);
    const g = (s as { _group?: string })._group || it.group;
    if (g && !c.group) c.group = g;
    if ((s as { _group?: string })._group && s.content && !c.lemmyContent)
      c.lemmyContent = s.content;
    if (it.topicIds?.length) {
      for (const t of it.topicIds) (c.topicIds ??= new Set()).add(t);
      if (it.general) c.general = true;
      else if (c.general === undefined) c.general = false;
    } else {
      c.general = true;
    }
    if (it.boostedBy) c.boostedBy.add(it.boostedBy);
    if (it.neighbor) (c.neighborBoosts ??= new Set()).add(it.neighbor);
    if (it.trendingServer) c.trendingServers.add(it.trendingServer);
    c.counts.replies = Math.max(c.counts.replies, s.repliesCount ?? 0);
    c.counts.reblogs = Math.max(c.counts.reblogs, s.reblogsCount ?? 0);
    c.counts.favourites = Math.max(c.counts.favourites, s.favouritesCount ?? 0);
  }
  return out;
}
