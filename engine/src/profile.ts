import type { MastoClient } from './client.ts';
/**
 * Builds a UserProfile from the user's own account data:
 * follows, followed tags, likes, bookmarks, own posts/replies/boosts,
 * notifications, mutes/blocks, server-side keyword filters and lists.
 *
 * Roughly 25-35 API requests; the result is cached for a few hours.
 */
import { isGroupAccount } from './groups.ts';
import type { Status, Text, UserProfile } from './types.ts';
import { addTo, DAY, decay, domainOf, normAcct, pool } from './util.ts';

const AFFINITY_HALF_LIFE = 30 * DAY;
const RECIPROCITY_HALF_LIFE = 14 * DAY;

const PROFILE_LIMITS = {
  following: 1200,
  followedTags: 200,
  favourites: 240,
  bookmarks: 80,
  ownStatuses: 240,
  notifications: 240,
};

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

export async function buildProfile(
  client: MastoClient,
  onStep?: (msg: Text) => void,
  now = Date.now(),
): Promise<UserProfile> {
  const home = client.instance;
  const me = await client.get('/api/v1/accounts/verify_credentials');
  const n = (acct: string) => normAcct(acct, home);
  const age = (iso?: string) => now - (Date.parse(iso || '') || now);

  onStep?.(/*i18n*/ 'Reading your follows, likes and posts…');
  const L = PROFILE_LIMITS;
  const [
    following,
    followedTags,
    favourites,
    bookmarks,
    own,
    notifications,
    mutes,
    blocks,
    domainBlocks,
    filters,
    lists,
    prefs,
  ] = await Promise.all([
    safe(
      client.paginate<any>(
        `/api/v1/accounts/${me.id}/following`,
        { limit: 80 },
        L.following,
      ),
      [],
    ),
    safe(
      client.paginate<any>(
        '/api/v1/followed_tags',
        { limit: 100 },
        L.followedTags,
      ),
      [],
    ),
    safe(
      client.paginate<Status>(
        '/api/v1/favourites',
        { limit: 40 },
        L.favourites,
      ),
      [],
    ),
    safe(
      client.paginate<Status>('/api/v1/bookmarks', { limit: 40 }, L.bookmarks),
      [],
    ),
    safe(
      client.paginate<Status>(
        `/api/v1/accounts/${me.id}/statuses`,
        { limit: 40 },
        L.ownStatuses,
      ),
      [],
    ),
    safe(
      client.paginate<any>(
        '/api/v1/notifications',
        {
          limit: 40,
          types: ['mention', 'favourite', 'reblog', 'follow', 'quote'],
        },
        L.notifications,
      ),
      [],
    ),
    safe(client.paginate<any>('/api/v1/mutes', { limit: 80 }, 400), []),
    safe(client.paginate<any>('/api/v1/blocks', { limit: 80 }, 400), []),
    safe(
      client.paginate<string>('/api/v1/domain_blocks', { limit: 200 }, 400),
      [],
    ),
    safe(client.get<any[]>('/api/v2/filters'), []),
    safe(client.get<any[]>('/api/v1/lists'), []),
    safe(client.get<Record<string, unknown>>('/api/v1/preferences'), {}),
  ]);

  const authorAffinity = new Map<string, number>();
  const reciprocity = new Map<string, number>();
  const tagAffinity = new Map<string, number>();
  const languages = new Map<string, number>();
  const followedServers = new Map<string, number>();

  const followingSet = new Set<string>();
  const joinedGroups: string[] = [];
  for (const a of following) {
    const acct = n(a.acct);
    followingSet.add(acct);
    // Lemmy-style communities you follow ("joined") are group accounts.
    if (isGroupAccount(a)) joinedGroups.push(acct);
    else addTo(followedServers, domainOf(acct), 1);
  }

  const tagWeight = (s: Status, w: number) => {
    for (const t of s.tags || [])
      addTo(
        tagAffinity,
        t.name.toLowerCase(),
        w * decay(age(s.createdAt), AFFINITY_HALF_LIFE),
      );
  };

  for (const s of favourites) {
    addTo(
      authorAffinity,
      n(s.account.acct),
      1 * decay(age(s.createdAt), AFFINITY_HALF_LIFE),
    );
    tagWeight(s, 1);
  }
  for (const s of bookmarks) {
    addTo(
      authorAffinity,
      n(s.account.acct),
      2 * decay(age(s.createdAt), AFFINITY_HALF_LIFE),
    );
    tagWeight(s, 1.5);
  }
  for (const s of own) {
    const d = decay(age(s.createdAt), AFFINITY_HALF_LIFE);
    if (s.reblog) {
      addTo(authorAffinity, n(s.reblog.account.acct), 1.5 * d);
      tagWeight(s.reblog, 1);
      continue;
    }
    const isReply = !!s.inReplyToId;
    for (const m of s.mentions || [])
      addTo(authorAffinity, n(m.acct), (isReply ? 3 : 2) * d);
    tagWeight(s, 2);
    if (s.language) addTo(languages, s.language.toLowerCase().slice(0, 2), 1);
  }
  const defaultLang = prefs['posting:default:language'];
  if (typeof defaultLang === 'string' && defaultLang)
    addTo(languages, defaultLang.slice(0, 2), 5);

  const notifWeight: Record<string, number> = {
    mention: 3,
    quote: 3,
    reblog: 1.5,
    favourite: 1,
    follow: 1,
  };
  for (const nt of notifications) {
    if (!nt.account) continue;
    addTo(
      reciprocity,
      n(nt.account.acct),
      (notifWeight[nt.type] ?? 1) *
        decay(age(nt.createdAt), RECIPROCITY_HALF_LIFE),
    );
  }

  const keywordFilters: UserProfile['keywordFilters'] = [];
  for (const f of filters || []) {
    const ctx: string[] = f.context || [];
    if (!ctx.some((c) => c === 'home' || c === 'public')) continue;
    if (f.expiresAt && Date.parse(f.expiresAt) < now) continue;
    for (const k of f.keywords || [])
      keywordFilters.push({
        phrase: String(k.keyword).toLowerCase(),
        wholeWord: !!k.wholeWord,
      });
  }

  // Collaborative filtering: who else liked/boosted what you liked?
  onStep?.(/*i18n*/ 'Finding people with similar taste…');
  const neighbors = await findNeighbors(
    client,
    favourites,
    n(me.acct),
    n,
  ).catch(() => []);

  return {
    builtAt: now,
    neighbors,
    accountId: me.id,
    acct: n(me.acct),
    instance: home,
    following: followingSet,
    joinedGroups,
    followedTags: new Set(
      followedTags.map((t: any) => String(t.name).toLowerCase()),
    ),
    authorAffinity,
    reciprocity,
    tagAffinity,
    languages,
    blocked: new Set([...mutes, ...blocks].map((a: any) => n(a.acct))),
    blockedDomains: new Set(domainBlocks.map((d) => String(d).toLowerCase())),
    keywordFilters,
    lists: (lists || []).map((l: any) => ({ id: l.id, title: l.title })),
    followedServers,
  };
}

const NEIGHBOR_SAMPLE = 12;

/**
 * User-based collaborative filtering, the Mastodon way: for your most recent likes,
 * fetch who else liked or boosted them. Accounts that keep showing up have similar
 * taste; their boosts become a candidate source and a ranking signal.
 */
export async function findNeighbors(
  client: MastoClient,
  favourites: Status[],
  meAcct: string,
  n: (a: string) => string,
): Promise<NonNullable<UserProfile['neighbors']>> {
  const sample = favourites.slice(0, NEIGHBOR_SAMPLE);
  if (sample.length < 3) return [];
  const score = new Map<string, number>();
  const ids = new Map<string, string>();
  await pool(sample, 4, async (s) => {
    const [favBy, boostBy] = await Promise.all([
      client
        .get<any[]>(`/api/v1/statuses/${s.id}/favourited_by`, { limit: 40 })
        .catch(() => []),
      client
        .get<any[]>(`/api/v1/statuses/${s.id}/reblogged_by`, { limit: 40 })
        .catch(() => []),
    ]);
    const author = n(s.account.acct);
    const seen = new Set<string>();
    for (const [list, w] of [
      [boostBy, 1.5],
      [favBy, 1],
    ] as const) {
      for (const a of list || []) {
        const acct = n(a.acct);
        if (acct === meAcct || acct === author || seen.has(acct) || a.bot)
          continue;
        seen.add(acct);
        addTo(score, acct, w);
        ids.set(acct, a.id);
      }
    }
  });
  let picks = [...score.entries()].filter(([, v]) => v >= 2);
  if (picks.length < 5) picks = [...score.entries()];
  return picks
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([acct, v]) => ({ id: ids.get(acct)!, acct, score: v }));
}

/** An empty profile, used for anonymous "guest" feeds. */
export function emptyProfile(instance: string, now = Date.now()): UserProfile {
  return {
    builtAt: now,
    accountId: '',
    acct: '',
    instance,
    following: new Set(),
    followedTags: new Set(),
    authorAffinity: new Map(),
    reciprocity: new Map(),
    tagAffinity: new Map(),
    languages: new Map(),
    blocked: new Set(),
    blockedDomains: new Set(),
    keywordFilters: [],
    lists: [],
    followedServers: new Map(),
  };
}

// --- (de)serialization for storage -------------------------------------------------

export function profileToJSON(p: UserProfile): unknown {
  return {
    ...p,
    following: [...p.following],
    followedTags: [...p.followedTags],
    authorAffinity: [...p.authorAffinity],
    reciprocity: [...p.reciprocity],
    tagAffinity: [...p.tagAffinity],
    languages: [...p.languages],
    blocked: [...p.blocked],
    blockedDomains: [...p.blockedDomains],
    followedServers: [...p.followedServers],
  };
}

export function profileFromJSON(j: any): UserProfile {
  return {
    ...j,
    following: new Set(j.following),
    followedTags: new Set(j.followedTags),
    authorAffinity: new Map(j.authorAffinity),
    reciprocity: new Map(j.reciprocity),
    tagAffinity: new Map(j.tagAffinity),
    languages: new Map(j.languages),
    blocked: new Set(j.blocked),
    blockedDomains: new Set(j.blockedDomains),
    followedServers: new Map(j.followedServers),
  };
}
