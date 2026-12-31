/**
 * Feature extraction: turns a Candidate into normalized signals.
 * All features are in [0, 1] except `altText`, which is in [-1, 1].
 */
import { outrageScore } from './lexicon.ts';
import type { TrendData } from './sources.ts';
import type {
  Candidate,
  FeatureName,
  Features,
  FeedbackStore,
  Interest,
  Status,
  UserProfile,
} from './types.ts';
import {
  clamp,
  escapeRegExp,
  htmlToText,
  normAcct,
  quantile,
  saturate,
} from './util.ts';

export interface FeatureContext {
  profile: UserProfile;
  trends: TrendData;
  feedback: FeedbackStore;
  now: number;
  /** Pool statistics so popularity is relative to what else is on offer. */
  stats: {
    engagementP95: number;
    rateP95: number;
    velocityP95: number;
    authorPosts?: Map<string, number>;
  };
  interests: CompiledInterest[];
  /** Communities you joined (name@host): their posts count as followed. */
  joinedGroups?: Set<string>;
}

export interface CompiledInterest {
  interest: Interest;
  tags: Set<string>;
  keywords: RegExp | null;
  languages?: Set<string> | null;
}

export function compileInterests(interests: Interest[]): CompiledInterest[] {
  return interests
    .filter(
      (i) =>
        (i.weight !== 0 || i.hideEverywhere) &&
        (i.tags.length || i.keywords.length || i.languages?.length),
    )
    .map((interest) => {
      const kws = interest.keywords
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      return {
        interest,
        tags: new Set(interest.tags.map((t) => t.toLowerCase())),
        keywords: kws.length ? keywordRegex(kws) : null,
        languages: interest.languages?.length
          ? new Set(interest.languages.map((l) => l.toLowerCase()))
          : null,
      };
    });
}

/**
 * Whole-word keyword matcher. A keyword also matches its plural ("telescope" →
 * "telescopes") but not inside other words ("proof" ≠ "proofread", "css" ≠ "cssr").
 * Keywords ending in punctuation (e.g. "cve-", "breaking:") match as prefixes.
 */
function keywordRegex(kws: string[]): RegExp {
  const words = kws.filter((k) => /[\p{L}\p{N}]$/u.test(k)).map(escapeRegExp);
  const prefixes = kws
    .filter((k) => !/[\p{L}\p{N}]$/u.test(k))
    .map(escapeRegExp);
  const parts: string[] = [];
  if (words.length)
    parts.push(`(?:${words.join('|')})(?:s|es)?(?![\\p{L}\\p{N}])`);
  if (prefixes.length) parts.push(`(?:${prefixes.join('|')})`);
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${parts.join('|')})`, 'iu');
}

/** Match strength (0, 0.8 keyword or language, 1 tag) of a post against one interest. */
export function interestStrength(
  ci: CompiledInterest,
  tags: string[],
  text: string,
  lang?: string | null,
): number {
  for (const t of tags) if (ci.tags.has(t)) return 1;
  if (ci.keywords && ci.keywords.test(text)) return 0.8;
  if (ci.languages && lang && ci.languages.has(lang.toLowerCase().slice(0, 2)))
    return 0.8;
  return 0;
}

export const FEATURE_NAMES: FeatureName[] = [
  'authorAffinity',
  'followedAuthor',
  'reciprocity',
  'socialProof',
  'tagAffinity',
  'mentionsFollowed',
  'engagement',
  'engagementRate',
  'discussion',
  'trending',
  'trendingTopics',
  'media',
  'altText',
  'richness',
  'smallAccount',
  'outrage',
  'alreadySeen',
  'hashtagSpam',
  'outOfContextReply',
  'interestMatch',
  'velocity',
  'controversy',
  'news',
  'question',
  'tasteNeighbors',
  'rarePoster',
  'communityPost',
];

const VISUAL = new Set(['image', 'video', 'gifv']);

export function authorOf(c: Candidate): string {
  return normAcct(c.status.account.acct, c.instance);
}

function rawEngagement(c: Candidate): number {
  return Math.log1p(
    c.counts.favourites + 2 * c.counts.reblogs + 1.5 * c.counts.replies,
  );
}

function rawRate(c: Candidate): number {
  const total = c.counts.favourites + c.counts.reblogs + c.counts.replies;
  return total / Math.sqrt((c.status.account.followersCount ?? 0) + 20);
}

/** Engagement per hour, with HN-style gravity so old posts don't dominate. */
function rawVelocity(c: Candidate, now: number): number {
  const ageH = Math.max(0, (now - Date.parse(c.status.createdAt)) / 3_600_000);
  return (
    (c.counts.favourites + 2 * c.counts.reblogs + 1.5 * c.counts.replies) /
    Math.pow(ageH + 2, 1.5)
  );
}

export function poolStats(
  cands: Candidate[],
  now = Date.now(),
): FeatureContext['stats'] {
  return {
    engagementP95: Math.max(1, quantile(cands.map(rawEngagement), 0.95)),
    rateP95: Math.max(0.05, quantile(cands.map(rawRate), 0.95)),
    velocityP95: Math.max(
      0.05,
      quantile(
        cands.map((c) => rawVelocity(c, now)),
        0.95,
      ),
    ),
    authorPosts: countBy(cands, authorOf),
  };
}

function countBy<T>(items: T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of items) {
    const k = key(x);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/**
 * How rarely the author posts (0..1): from their posts per day since the account was
 * created (1 ≈ a few posts a month, 0 ≈ several a day), damped when they already fill
 * the pool with many posts. Unknown (e.g. Lemmy users) = 0.
 */
export function rarePosterScore(
  acc: Status['account'],
  postsInPool: number,
  now: number,
): number {
  const n = Number(acc.statusesCount ?? NaN);
  const created = Date.parse(String(acc.createdAt ?? ''));
  if (!Number.isFinite(n) || !Number.isFinite(created) || n <= 0) return 0;
  const days = Math.max(30, (now - created) / 86_400_000);
  const perDay = n / days;
  const rare = clamp(1 - Math.log10(1 + perDay) / Math.log10(3));
  return rare / (1 + Math.max(0, postsInPool - 2) * 0.35);
}

/** Cached plain text per post (HTML stripping is the most expensive bit). */
const textCache = new WeakMap<object, { of: string; text: string }>();
export function textOf(c: Candidate): string {
  const { content, spoilerText } = c.status;
  const known = textCache.get(c.status);
  if (known?.of === content) return known.text;
  const text = `${spoilerText || ''}\n${htmlToText(content)}`.trim();
  textCache.set(c.status, { of: content, text });
  return text;
}

interface TextSignals {
  text: string;
  lower: string;
  richness: number;
  outrage: number;
  question: number;
}
/** What only depends on the words. Ranking happens often; a post's text hardly ever changes. */
const signalCache = new WeakMap<object, TextSignals>();
function textSignals(c: Candidate): TextSignals {
  const text = textOf(c);
  // By status, not by candidate: a gather makes new candidates for the same posts.
  const known = signalCache.get(c.status);
  if (known?.text === text) return known;
  const bareText = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[#@][\p{L}\p{N}_@.]+/gu, '')
    .trim();
  const signals = {
    text,
    lower: text.toLowerCase(),
    richness: clamp((bareText.length - 20) / 260),
    outrage: outrageScore(text),
    question: /\?\s*(\S+\s*)?$/u.test(
      text
        .replace(/https?:\/\/\S+/g, '')
        .replace(/#\S+/g, '')
        .trim(),
    )
      ? 1
      : 0,
  };
  signalCache.set(c.status, signals);
  return signals;
}

export function computeFeatures(c: Candidate, ctx: FeatureContext): Features {
  const { profile, feedback } = ctx;
  const s = c.status;
  const author = authorOf(c);
  const tags = (s.tags || []).map((t) => t.name.toLowerCase());
  const media = s.mediaAttachments || [];
  const { lower, richness, outrage, question } = textSignals(c);

  // People
  // Joining a community is following it.
  const followedAuthor =
    profile.following.has(author) ||
    (!!c.group && !!ctx.joinedGroups?.has(c.group))
      ? 1
      : 0;
  const authorAffinity = saturate(profile.authorAffinity.get(author) ?? 0, 3);
  const reciprocity = saturate(profile.reciprocity.get(author) ?? 0, 2);
  const socialProof = saturate(c.boostedBy.size, 1.5);
  let known = 0;
  for (const m of s.mentions || []) {
    const a = normAcct(m.acct, c.instance);
    if (profile.following.has(a) || profile.authorAffinity.has(a)) known++;
  }
  const mentionsFollowed = saturate(known, 1);

  // Topics
  let tagAffinity = 0;
  let trendingTopics = 0;
  for (const t of tags) {
    const v = profile.followedTags.has(t)
      ? 1
      : saturate(profile.tagAffinity.get(t) ?? 0, 3);
    tagAffinity = Math.max(tagAffinity, v);
    trendingTopics = Math.max(
      trendingTopics,
      saturate(ctx.trends.tags.get(t) ?? 0, 2),
    );
  }
  if (s.card?.url && ctx.trends.links.has(s.card.url)) {
    trendingTopics = Math.max(
      trendingTopics,
      saturate(ctx.trends.links.get(s.card.url)!, 1.5),
    );
  }

  // Popularity
  const engagement = clamp(rawEngagement(c) / ctx.stats.engagementP95);
  const engagementRate = clamp(rawRate(c) / ctx.stats.rateP95);
  const discussion = saturate(c.counts.replies, 6);
  const trending = saturate(c.trendingServers.size, 1.5);
  const followers = s.account.followersCount ?? 0;
  const smallAccount = 1 - clamp(Math.log10(followers + 1) / 5);
  const communityPost = c.group || c.sources.has('groups') ? 1 : 0;
  const rarePoster = rarePosterScore(
    s.account,
    ctx.stats.authorPosts?.get(author) ?? 1,
    ctx.now,
  );

  // Content
  const visual = media.filter((m) => VISUAL.has(m.type));
  const hasMedia = media.some((m) => m.type !== 'unknown');
  const mediaF = hasMedia ? 1 : s.card?.image ? 0.3 : 0;
  let altText = 0;
  if (visual.length) {
    const described =
      visual.filter((m) => (m.description || '').trim().length >= 3).length /
      visual.length;
    altText = described === 1 ? 1 : -(1 - described);
  }

  // Wellbeing
  const alreadySeen = saturate(feedback.seen[c.key] ?? 0, 1);
  const hashtagSpam = clamp((tags.length - 4) / 6);
  let outOfContextReply = 0;
  if (s.inReplyToId && s.inReplyToAccountId !== s.account.id) {
    const involvesKnown =
      known > 0 ||
      (s.mentions || []).some(
        (m) => normAcct(m.acct, c.instance) === profile.acct,
      );
    outOfContextReply = involvesKnown ? 0 : 1;
  }

  // Interests: sum of matched interests' weights (±3 each), squashed to -1..1.
  let interestSum = 0;
  for (const ci of ctx.interests) {
    const m = interestStrength(ci, tags, lower, s.language);
    if (m && !ci.interest.hideEverywhere) interestSum += m * ci.interest.weight;
  }
  const interestMatch = clamp(interestSum / 3, -1, 1);

  const velocity = clamp(rawVelocity(c, ctx.now) / ctx.stats.velocityP95);
  const likes = c.counts.favourites + c.counts.reblogs;
  const ratio = c.counts.replies / (likes + 1);
  const controversy =
    saturate(c.counts.replies, 8) * clamp((ratio - 0.3) / 0.9);
  const news = s.card?.url ? 1 : 0;
  const tasteNeighbors = saturate(c.neighborBoosts?.size ?? 0, 1);

  return {
    authorAffinity,
    followedAuthor,
    reciprocity,
    socialProof,
    tagAffinity,
    mentionsFollowed,
    engagement,
    engagementRate,
    discussion,
    trending,
    trendingTopics,
    media: mediaF,
    altText,
    richness,
    smallAccount,
    outrage,
    alreadySeen,
    hashtagSpam,
    outOfContextReply,
    interestMatch,
    velocity,
    controversy,
    news,
    question,
    tasteNeighbors,
    rarePoster,
    communityPost,
  };
}
