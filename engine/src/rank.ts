/**
 * Ranking: hard filters -> weighted score with freshness decay -> diversity &
 * discovery-mix re-ranking -> human-readable reasons.
 *
 * Scores live in log space:
 *   logScore = 0.5 * Σ(direction · weight · feature) − ln2 · ageHours / halfLife + jitter
 * so one unit of weighted signal is worth (halfLife · 0.72) hours of freshness.
 * With all weights at 0 this reduces to pure reverse-chronological order.
 */
import {
  authorOf,
  type CompiledInterest,
  compileInterests,
  computeFeatures,
  type FeatureContext,
  FEATURE_NAMES,
  interestStrength,
  poolStats,
  textOf,
} from './features.ts';
import { SOURCES } from './presets.ts';
import type { TrendData } from './sources.ts';
import type {
  Candidate,
  FeatureName,
  FeedbackStore,
  Interest,
  RankedPost,
  Reason,
  Settings,
  SourceId,
  UserProfile,
} from './types.ts';
import { clamp, domainOf, escapeRegExp, hash01, HOUR } from './util.ts';

const IN_NETWORK_SOURCES = new Set<SourceId>(
  SOURCES.filter((s) => s.inNetwork).map((s) => s.id),
);
const SIGNAL_SCALE = 0.5;
const JITTER_RANGE = 3; // log units at exploration = 1

export interface RankInput {
  candidates: Candidate[];
  profile: UserProfile;
  trends: TrendData;
  feedback: FeedbackStore;
  settings: Settings;
  now: number;
  seed?: string; // changes the exploration shuffle; keep stable between re-ranks
  limit?: number;
  /** Browse one topic: only posts about it, ranked by this feed. */
  viewTopic?: Interest | null;
  /** Filled in with why posts were left out: { 'not in this topic': 1200, 'too old': 300, … }. */
  stats?: Record<string, number>;
}

/** The input with its topics compiled for matching. */
interface RankContext extends RankInput {
  interests: CompiledInterest[];
  view: CompiledInterest | null;
}

/**
 * Topic scoping:
 * - browsing a topic → only posts fetched for it or matching it;
 * - otherwise → posts fetched only for topics appear just in feeds that include one of those topics.
 */
function inScope(c: Candidate, input: RankContext): boolean {
  const { view } = input;
  if (view) {
    if (c.topicIds?.has(view.interest.id)) return true;
    const tags = (c.status.tags || []).map((t) => t.name.toLowerCase());
    return (
      interestStrength(view, tags, textOf(c).toLowerCase(), c.status.language) >
      0
    );
  }
  const attached = input.settings.interests ?? [];
  if (c.general !== false) {
    // The feed decides which sources it shows (the pool is shared between feeds).
    const on = input.settings.sources;
    if (!on) return true;
    for (const src of c.sources) if (on[src] !== false) return true;
    return false;
  }
  for (const t of c.topicIds ?? [])
    if (attached.some((i) => i.id === t && i.weight > 0)) return true;
  return false;
}

/** The single source a candidate is attributed to (first in SOURCES order). */
export function primarySource(c: Candidate): SourceId {
  for (const s of SOURCES) if (c.sources.has(s.id)) return s.id;
  // Watch-only sources (not in the feed settings list).
  if (c.sources.has('loops')) return 'loops';
  if (c.sources.has('videos')) return 'videos';
  return 'home';
}

/** Weights actually used: the preset's plus what was learned from you. */
export function effectiveWeights(
  settings: Settings,
  feedback: FeedbackStore,
): Record<FeatureName, number> {
  const w = { ...settings.weights };
  if (settings.learning?.enabled && feedback.learned) {
    for (const [k, v] of Object.entries(feedback.learned) as [
      FeatureName,
      number,
    ][]) {
      w[k] = clamp((w[k] ?? 0) + v, -5, 5);
    }
  }
  return w;
}

// --- Thompson sampling over sources ------------------------------------------------

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gammaSample(k: number, rnd: () => number): number {
  if (k < 1) return gammaSample(k + 1, rnd) * Math.pow(rnd(), 1 / k);
  const d = k - 1 / 3,
    c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      const u1 = rnd() || 1e-9,
        u2 = rnd();
      x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (
      u < 1 - 0.0331 * x ** 4 ||
      Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))
    )
      return d * v;
  }
}
/**
 * For each source, sample an engagement rate from Beta(1+successes, 1+failures)
 * and turn it into a small log-score bonus relative to the average. Sources that
 * earn your likes get more slots; unexplored ones still get tried.
 */
function sourceBonuses(
  feedback: FeedbackStore,
  seed: string,
  strength = 1,
): Partial<Record<SourceId, number>> {
  const arms = feedback.arms ?? {};
  const rnd = mulberry32(Math.floor(hash01(`arms${seed}`) * 2 ** 31));
  const samples: [SourceId, number][] = SOURCES.map((s) => {
    const [succ, trials] = arms[s.id] ?? [0, 0];
    const a = 1 + succ,
      b = 1 + Math.max(0, trials - succ) * 0.25; // impressions are weak negatives
    const x = gammaSample(a, rnd),
      y = gammaSample(b, rnd);
    return [s.id, x / (x + y)];
  });
  const mean =
    samples.reduce((acc, [, v]) => acc + v, 0) / samples.length || 0.5;
  const out: Partial<Record<SourceId, number>> = {};
  for (const [id, v] of samples)
    out[id] = clamp(((v - mean) / mean) * 0.6 * strength, -0.6, 0.6);
  return out;
}

function isInNetwork(
  c: Candidate,
  profile: UserProfile,
  joined: string[] = [],
): boolean {
  if (profile.following.has(authorOf(c)) || c.boostedBy.size > 0) return true;
  // Posts in communities you joined are part of your network, like posts by people you follow.
  if (
    c.group &&
    (profile.joinedGroups?.includes(c.group) || joined.includes(c.group))
  )
    return true;
  for (const s of c.sources) if (IN_NETWORK_SOURCES.has(s)) return true;
  return false;
}

/** Returns a reason string if the candidate must be hidden, otherwise null. */
function filterReason(
  c: Candidate,
  input: RankContext,
  inNetwork: boolean,
): string | null {
  const { profile, settings, now } = input;
  const f = settings.filters;
  const s = c.status;
  const author = authorOf(c);
  if (author === profile.acct) return 'own post';
  if (s.visibility === 'direct') return 'direct message';
  if (
    profile.blocked.has(author) ||
    profile.blockedDomains.has(domainOf(author))
  )
    return 'blocked';
  if (settings.hideCommunities && (c.group || c.sources.has('groups')))
    return 'community post';
  // Joined communities forward every comment to your server too; those are comments, not posts.
  // Sometimes your server doesn't know the post they answer, so they look like posts of their
  // own; their address (Lemmy, PieFed: /comment/123) still gives them away.
  if (s.inReplyToId ? c.group : /\/comment\/\d+/.test(s.uri ?? ''))
    return 'community comment';
  if (now - Date.parse(s.createdAt) > f.maxAgeHours * HOUR) return 'too old';
  if (
    f.languages.length &&
    s.language &&
    !f.languages.includes(s.language.slice(0, 2).toLowerCase())
  )
    return 'language';
  if (f.hideReplies && s.inReplyToId) return 'reply';
  if (f.hideSensitive && (s.sensitive || s.spoilerText)) return 'sensitive';
  if (f.hideBots && s.account.bot) return 'bot';
  if (f.mediaOnly && !(s.mediaAttachments || []).length) return 'no media';
  const browsing = !!input.view;
  if (!inNetwork && settings.discoveryShare <= 0 && !browsing)
    return 'discovery off';
  if (!inNetwork && c.trendingServers.size === 0) {
    const total = c.counts.favourites + c.counts.reblogs + c.counts.replies;
    // When browsing a topic, keep quiet posts too (it's what you asked to see).
    if (
      total <
      (browsing
        ? Math.min(1, f.minDiscoveryEngagement)
        : f.minDiscoveryEngagement)
    )
      return 'low engagement';
  }
  for (const ci of input.interests) {
    if (ci.interest.weight > -3 && !ci.interest.hideEverywhere) continue;
    const tags = (s.tags || []).map((t) => t.name.toLowerCase());
    if (interestStrength(ci, tags, textOf(c).toLowerCase(), c.status.language))
      return 'blocked interest';
  }
  const words = [
    ...profile.keywordFilters,
    ...f.mutedWords.map((w) => ({ phrase: w.toLowerCase(), wholeWord: false })),
  ];
  if (words.length) {
    const text = textOf(c).toLowerCase();
    for (const w of words) {
      if (!w.phrase) continue;
      if (
        w.wholeWord
          ? new RegExp(`(^|\\W)${escapeRegExp(w.phrase)}(\\W|$)`, 'u').test(
              text,
            )
          : text.includes(w.phrase)
      ) {
        return 'muted word';
      }
    }
  }
  return null;
}

interface Scored {
  c: Candidate;
  base: number;
  log: number;
  features: Record<FeatureName, number>;
  contributions: Partial<Record<FeatureName, number>>;
  inNetwork: boolean;
  author: string;
  tags: string[];
}

export function rank(rankInput: RankInput): RankedPost[] {
  const { settings, now, viewTopic } = rankInput;
  const input: RankContext = {
    ...rankInput,
    interests: compileInterests(settings.interests ?? []),
    view: viewTopic
      ? (compileInterests([{ ...viewTopic, weight: 1 }])[0] ?? {
          interest: viewTopic,
          tags: new Set(),
          keywords: null,
        })
      : null,
  };
  const seed = input.seed ?? '';
  const ctx: FeatureContext = {
    profile: input.profile,
    trends: input.trends,
    feedback: input.feedback,
    now,
    stats: poolStats(input.candidates, now),
    interests: input.interests,
    joinedGroups: new Set([
      ...(input.profile.joinedGroups ?? []),
      ...(settings.servers?.groups ?? []),
    ]),
  };
  const weights = effectiveWeights(settings, input.feedback);
  const bonuses = settings.learning?.enabled
    ? sourceBonuses(input.feedback, seed, settings.learning.rate * 2)
    : {};

  const scored: Scored[] = [];
  for (const c of input.candidates) {
    if (!inScope(c, input)) {
      if (input.stats) {
        const why = input.view
          ? 'not in this topic'
          : c.general === false
            ? 'from a topic this feed doesn’t include'
            : 'from a source this feed doesn’t use';
        input.stats[why] = (input.stats[why] ?? 0) + 1;
      }
      continue;
    }
    const inNetwork = isInNetwork(
      c,
      input.profile,
      input.settings.servers?.groups ?? [],
    );
    const why = filterReason(c, input, inNetwork);
    if (why) {
      if (input.stats) input.stats[why] = (input.stats[why] ?? 0) + 1;
      continue;
    }
    const features = computeFeatures(c, ctx);
    const contributions: Partial<Record<FeatureName, number>> = {};
    let base = 0;
    for (const name of FEATURE_NAMES) {
      const v = (weights[name] ?? 0) * features[name];
      if (v !== 0) contributions[name] = v;
      base += v;
    }
    const ageH = Math.max(0, (now - Date.parse(c.status.createdAt)) / HOUR);
    const freshness =
      (-Math.LN2 * ageH) / Math.max(0.25, settings.halfLifeHours);
    const jitter =
      settings.exploration * JITTER_RANGE * (hash01(c.key + seed) - 0.5) * 2;
    const arm = inNetwork ? 0 : (bonuses[primarySource(c)] ?? 0);
    scored.push({
      c,
      base,
      features,
      contributions,
      inNetwork,
      log: SIGNAL_SCALE * base + freshness + jitter + arm,
      author: authorOf(c),
      tags: (c.status.tags || []).map((t) => t.name.toLowerCase()),
    });
  }

  // Everything that passes is ranked (no cut-off): lower posts come after "caught up".
  const ordered = diversify(scored, settings, input.limit ?? Infinity);
  if (input.stats && scored.length > ordered.length)
    input.stats['ranked lower than the list goes'] =
      scored.length - ordered.length;
  return ordered.map((s) => ({
    candidate: s.c,
    score: s.log,
    features: s.features,
    contributions: s.contributions,
    inNetwork: s.inNetwork,
    reasons: explain(s, input),
  }));
}

/**
 * Greedy re-ranking (in the spirit of Maximal Marginal Relevance):
 * each pick is penalised for authors/tags already shown. The discovery share
 * works as a soft quota: the pool that is "behind" gets the next slot unless
 * the other pool's best post is clearly better (by MIX_SOFTNESS log units).
 */
export function diversify(
  items: Scored[],
  settings: Settings,
  limit: number,
): Scored[] {
  const sorted = [...items].sort((a, b) => b.log - a.log);
  const out: Scored[] = [];
  const authorCount = new Map<string, number>();
  const tagCount = new Map<string, number>();
  let discovery = 0;
  const d = settings.diversity;
  const share = settings.discoveryShare;
  const MIX_SOFTNESS = 1.5;

  const adjusted = (it: Scored) => {
    let adj = it.log - d * 1.6 * (authorCount.get(it.author) ?? 0);
    let tc = 0;
    for (const t of it.tags) tc = Math.max(tc, tagCount.get(t) ?? 0);
    return adj - d * 0.35 * tc;
  };

  // "Lazy greedy": penalties only grow, so a post's last computed score is an upper bound
  // of its current one. Each pool keeps its posts in a max-heap by that bound (ties: higher
  // raw score first, as in the sorted order); only the top has to be re-checked. Picks are
  // exactly those of re-scoring every post each time, in O(n log n) instead of O(n²).
  const inNet = new LazyHeap(adjusted);
  const disc = new LazyHeap(adjusted);
  sorted.forEach((it, i) => (it.inNetwork ? inNet : disc).push(it, it.log, i));

  while (out.length < limit) {
    const bestIn = inNet.peek();
    const bestDisc = disc.peek();
    if (!bestIn && !bestDisc) break;
    let fromIn: boolean;
    if (!bestIn) fromIn = false;
    else if (!bestDisc) fromIn = true;
    else {
      const wantDisc = discovery < share * (out.length + 1);
      if (wantDisc) fromIn = bestIn.key > bestDisc.key + MIX_SOFTNESS;
      else fromIn = !(bestDisc.key > bestIn.key + MIX_SOFTNESS);
    }
    const pick = (fromIn ? inNet : disc).pop()!;
    out.push(pick);
    authorCount.set(pick.author, (authorCount.get(pick.author) ?? 0) + 1);
    for (const t of pick.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    if (!pick.inNetwork) discovery++;
  }
  return out;
}

/** Max-heap of posts by (score bound desc, original order asc) whose scores only ever drop. */
class LazyHeap {
  private h: { it: Scored; key: number; idx: number }[] = [];
  private score: (it: Scored) => number;
  constructor(score: (it: Scored) => number) {
    this.score = score;
  }
  private above(
    a: { key: number; idx: number },
    b: { key: number; idx: number },
  ) {
    return a.key > b.key || (a.key === b.key && a.idx < b.idx);
  }
  push(it: Scored, key: number, idx: number) {
    const h = this.h;
    h.push({ it, key, idx });
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.above(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }
  private siftDown(i: number) {
    const h = this.h;
    for (;;) {
      const l = 2 * i + 1,
        r = l + 1;
      let m = i;
      if (l < h.length && this.above(h[l], h[m])) m = l;
      if (r < h.length && this.above(h[r], h[m])) m = r;
      if (m === i) break;
      [h[i], h[m]] = [h[m], h[i]];
      i = m;
    }
  }
  private popRaw() {
    const h = this.h;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      this.siftDown(0);
    }
    return top;
  }
  /** The best post with its current score (re-checked until the top is up to date). */
  peek(): { it: Scored; key: number } | null {
    let refreshed = 0;
    while (this.h.length) {
      const top = this.h[0];
      const now = this.score(top.it);
      if (now === top.key) return top;
      // Most posts went stale at once (e.g. nearly every post shares a tag): re-score them
      // all in one go instead of one by one.
      if (++refreshed > 32) {
        this.rebuild();
        refreshed = -Infinity;
        continue;
      }
      this.popRaw();
      this.push(top.it, now, top.idx);
    }
    return null;
  }
  private rebuild() {
    const h = this.h;
    for (const e of h) e.key = this.score(e.it);
    for (let i = (h.length >> 1) - 1; i >= 0; i--) this.siftDown(i);
  }
  pop(): Scored | null {
    return this.peek() ? this.popRaw().it : null;
  }
}

// --- explanations -------------------------------------------------------------------

const SOURCE_REASON: Partial<Record<SourceId, Reason>> = {
  affinityTags: {
    feature: 'source',
    text: /*i18n*/ 'From a hashtag you engage with',
    icon: 'hashtag',
  },
  friendsOfFriends: {
    feature: 'source',
    text: /*i18n*/ 'Popular with people you follow',
    icon: 'group',
  },
  homeTrending: {
    feature: 'source',
    text: /*i18n*/ 'Trending on your server',
    icon: 'chart',
  },
  fediTrending: {
    feature: 'source',
    text: /*i18n*/ 'Trending in the fediverse',
    icon: 'earth',
  },
  trendingLinks: {
    feature: 'source',
    text: /*i18n*/ 'Discussing a trending link',
    icon: 'link',
  },
  local: {
    feature: 'source',
    text: /*i18n*/ 'From your local community',
    icon: 'building',
  },
  communities: {
    feature: 'source',
    text: /*i18n*/ 'From a community server',
    icon: 'building',
  },
  interests: {
    feature: 'source',
    text: /*i18n*/ 'From one of your topics',
    icon: 'sparkles2',
  },
  search: {
    feature: 'source',
    text: /*i18n*/ 'Found by keyword search',
    icon: 'search',
  },
  tasteNeighbors: {
    feature: 'source',
    text: /*i18n*/ 'From people with your taste',
    icon: 'group',
  },
  groups: {
    feature: 'source',
    text: /*i18n*/ 'From a group',
    icon: 'group',
  },
  videos: {
    feature: 'source',
    text: /*i18n*/ 'From a hashtag’s videos',
    icon: 'hashtag',
  },
  loops: { feature: 'source', text: /*i18n*/ 'From Loops', icon: 'media' },
};

function name(c: Candidate): string {
  const a = c.status.account;
  return (a.displayName || a.username || a.acct || '').trim() || a.acct;
}

function explain(s: Scored, input: RankContext): Reason[] {
  const c = s.c;
  const reasons: Reason[] = [];
  const top = (Object.entries(s.contributions) as [FeatureName, number][])
    .filter(([, v]) => v > 0.2)
    .sort((a, b) => b[1] - a[1]);

  for (const [feat] of top) {
    if (reasons.length >= 2) break;
    const r = reasonFor(feat, s, input);
    if (r && !reasons.some((x) => x.text === r.text)) reasons.push(r);
  }
  // Community posts always say which community they're from (most useful context).
  const group = (c.status as { _group?: string })._group;
  if (group)
    reasons.unshift({ feature: 'source', icon: 'group', text: `!${group}` });
  if (reasons.length > 2) reasons.length = 2;
  if (!s.inNetwork && reasons.length < 2) {
    for (const src of c.sources) {
      const r = SOURCE_REASON[src];
      if (r && !reasons.some((x) => x.text === r.text)) {
        reasons.push(r);
        break;
      }
    }
  }
  return reasons;
}

function reasonFor(
  feat: FeatureName,
  s: Scored,
  input: RankContext,
): Reason | null {
  const c = s.c;
  const p = input.profile;
  switch (feat) {
    case 'authorAffinity':
      return {
        feature: feat,
        icon: 'heart',
        text: /*i18n*/ {
          id: 'You often interact with {name}',
          values: { name: name(c) },
        },
      };
    case 'followedAuthor':
      if (c.group && !input.profile.following.has(authorOf(c)))
        return {
          feature: feat,
          icon: 'group',
          text: /*i18n*/ 'In a group you joined',
        };
      return {
        feature: feat,
        icon: 'following',
        text: /*i18n*/ { id: 'You follow {name}', values: { name: name(c) } },
      };
    case 'reciprocity':
      return {
        feature: feat,
        icon: 'notification',
        text: /*i18n*/ {
          id: '{name} interacts with you',
          values: { name: name(c) },
        },
      };
    case 'socialProof': {
      const n = c.boostedBy.size;
      const first = [...c.boostedBy][0]?.split('@')[0];
      return {
        feature: feat,
        icon: 'rocket',
        text:
          n > 1
            ? /*i18n*/ {
                id: 'Boosted by {name} and {n} more you follow',
                values: { name: first, n: n - 1 },
              }
            : /*i18n*/ { id: 'Boosted by {name}', values: { name: first } },
      };
    }
    case 'mentionsFollowed':
      return {
        feature: feat,
        icon: 'at',
        text: /*i18n*/ 'Mentions people you know',
      };
    case 'tagAffinity': {
      const tags = (c.status.tags || []).map((t) => t.name);
      const followed = tags.find((t) => p.followedTags.has(t.toLowerCase()));
      if (followed)
        return {
          feature: feat,
          icon: 'hashtag',
          text: /*i18n*/ {
            id: '#{tag}, a tag you follow',
            values: { tag: followed },
          },
        };
      const liked = tags.sort(
        (a, b) =>
          (p.tagAffinity.get(b.toLowerCase()) ?? 0) -
          (p.tagAffinity.get(a.toLowerCase()) ?? 0),
      )[0];
      return liked
        ? {
            feature: feat,
            icon: 'hashtag',
            text: /*i18n*/ {
              id: '#{tag}, a topic you engage with',
              values: { tag: liked },
            },
          }
        : null;
    }
    case 'trendingTopics':
      return {
        feature: feat,
        icon: 'chart',
        text: /*i18n*/ 'About a trending topic',
      };
    case 'engagement':
      return {
        feature: feat,
        icon: 'heart',
        text: /*i18n*/ 'Popular right now',
      };
    case 'engagementRate':
      return { feature: feat, icon: 'rocket', text: /*i18n*/ 'Taking off' };
    case 'discussion':
      return {
        feature: feat,
        icon: 'comment2',
        text: /*i18n*/ {
          id: 'Lively discussion · {n} replies',
          values: { n: c.counts.replies },
        },
      };
    case 'trending': {
      const n = c.trendingServers.size;
      return {
        feature: feat,
        icon: 'chart',
        text:
          n > 1
            ? /*i18n*/ { id: 'Trending on {n} servers', values: { n } }
            : /*i18n*/ {
                id: 'Trending on {server}',
                values: { server: [...c.trendingServers][0] },
              },
      };
    }
    case 'communityPost':
      return c.group
        ? null
        : { feature: feat, icon: 'group', text: /*i18n*/ 'Group post' };
    case 'rarePoster':
      return {
        feature: feat,
        icon: 'sparkles2',
        text: /*i18n*/ 'Posts only now and then',
      };
    case 'smallAccount':
      return {
        feature: feat,
        icon: 'sparkles2',
        text: /*i18n*/ 'A smaller voice',
      };
    case 'media':
      return { feature: feat, icon: 'media', text: /*i18n*/ 'Photos & video' };
    case 'altText':
      return {
        feature: feat,
        icon: 'media',
        text: /*i18n*/ 'Media with descriptions',
      };
    case 'interestMatch': {
      const tags = (c.status.tags || []).map((t) => t.name.toLowerCase());
      const text = textOf(c).toLowerCase();
      const hit = input.interests
        .filter((ci) => ci.interest.weight > 0)
        .find((ci) => interestStrength(ci, tags, text, c.status.language));
      return hit
        ? {
            feature: feat,
            icon: 'sparkles2',
            text: hit.interest.label,
          }
        : null;
    }
    case 'velocity':
      return { feature: feat, icon: 'rocket', text: /*i18n*/ 'Hot right now' };
    case 'controversy':
      return {
        feature: feat,
        icon: 'comment2',
        text: /*i18n*/ {
          id: 'Heated debate · {n} replies',
          values: { n: c.counts.replies },
        },
      };
    case 'tasteNeighbors': {
      const n = c.neighborBoosts?.size ?? 0;
      return {
        feature: feat,
        icon: 'group',
        text:
          n > 1
            ? /*i18n*/ {
                id: 'Liked by {n} people with your taste',
                values: { n },
              }
            : /*i18n*/ 'Liked by someone with your taste',
      };
    }
    case 'news':
      return { feature: feat, icon: 'link', text: /*i18n*/ 'News & links' };
    case 'question':
      return {
        feature: feat,
        icon: 'comment',
        text: /*i18n*/ 'Asks a question',
      };
    case 'outrage':
      return { feature: feat, icon: 'alert', text: /*i18n*/ 'Spicy' };
    case 'richness':
      return null; // not interesting enough to show
    default:
      return null;
  }
}
