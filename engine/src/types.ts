/**
 * Core types for the Shoal "For You" ranking engine.
 *
 * Status/Account objects use the camelCase shape that masto.js (and therefore
 * Phanpy) uses. Raw API JSON is camelized by the client before it gets here.
 */

export interface Tag {
  name: string;
  url?: string;
}

export interface MediaAttachment {
  id: string;
  type: 'image' | 'video' | 'gifv' | 'audio' | 'unknown' | string;
  description?: string | null;
  url?: string | null;
  previewUrl?: string | null;
  [k: string]: unknown;
}

export interface Account {
  id: string;
  acct: string; // "user" for local accounts, "user@domain" for remote
  username: string;
  url: string;
  displayName?: string;
  followersCount?: number;
  followingCount?: number;
  statusesCount?: number;
  bot?: boolean;
  [k: string]: unknown;
}

export interface Mention {
  id: string;
  acct: string;
  url: string;
  username: string;
}

export interface PreviewCard {
  url: string;
  title?: string;
  image?: string | null;
}

export interface Status {
  id: string;
  uri: string;
  url?: string | null;
  createdAt: string;
  account: Account;
  content: string;
  spoilerText?: string;
  sensitive?: boolean;
  visibility?: string;
  language?: string | null;
  inReplyToId?: string | null;
  inReplyToAccountId?: string | null;
  reblog?: Status | null;
  repliesCount?: number;
  reblogsCount?: number;
  favouritesCount?: number;
  _upvotes?: number; // a group post's votes on Lemmy
  quotesCount?: number;
  favourited?: boolean;
  reblogged?: boolean;
  bookmarked?: boolean;
  tags?: Tag[];
  mentions?: Mention[];
  mediaAttachments?: MediaAttachment[];
  card?: PreviewCard | null;
  filtered?: unknown[];
  [k: string]: unknown;
}

/** Where a candidate came from. Used for mixing, explanations and the UI mix bar. */
export type SourceId =
  | 'home'
  | 'lists'
  | 'followedTags'
  | 'affinityTags'
  | 'homeTrending'
  | 'fediTrending'
  | 'friendsOfFriends'
  | 'local'
  | 'trendingLinks'
  | 'interests'
  | 'communities'
  | 'tasteNeighbors'
  | 'search'
  | 'groups'
  /** Watch: video posts from hashtag/public timelines (only_media). */
  | 'videos'
  /** Watch: videos from a Loops server. */
  | 'loops';

/** A post being considered for the feed (always the original, never a boost wrapper). */
export interface Candidate {
  key: string; // canonical key: the status URI
  status: Status; // the status as known on `instance`
  instance: string; // server whose IDs `status` uses
  sources: Set<SourceId>;
  boostedBy: Set<string>; // accts of followed people who boosted it
  neighborBoosts?: Set<string>; // accts of taste neighbours who boosted/posted it
  /** Topics whose sources fetched this post. */
  topicIds?: Set<string>;
  /** False if the post was fetched *only* for topics (so it stays out of feeds without those topics). */
  general?: boolean;
  /** Lemmy-style community (name@host) the post was published in, if known. */
  group?: string;
  /** The post as Lemmy shows it (title + text), used when Mastodon's copy is just a link. */
  lemmyContent?: string;
  /** Likes (upvotes) and comments as the community's own server counts them. */
  lemmyCounts?: { likes: number; comments: number };
  /** Tried to fetch `lemmyContent` from the community's server already. */
  lemmyTried?: boolean;
  trendingServers: Set<string>; // servers on which this post was trending
  /** Best-known counts across servers (remote copies often under-count). */
  counts: { replies: number; reblogs: number; favourites: number };
  /** Local (home server) id, once resolved. */
  localId?: string;
  fetchedAt: number;
}

export type FeatureName =
  | 'authorAffinity'
  | 'followedAuthor'
  | 'reciprocity'
  | 'socialProof'
  | 'tagAffinity'
  | 'mentionsFollowed'
  | 'engagement'
  | 'engagementRate'
  | 'discussion'
  | 'trending'
  | 'trendingTopics'
  | 'media'
  | 'altText'
  | 'richness'
  | 'smallAccount'
  | 'rarePoster'
  | 'communityPost'
  | 'outrage'
  | 'alreadySeen'
  | 'hashtagSpam'
  | 'outOfContextReply'
  | 'interestMatch'
  | 'velocity'
  | 'controversy'
  | 'news'
  | 'question'
  | 'tasteNeighbors';

export type Features = Record<FeatureName, number>;

export interface Filters {
  /** ISO 639-1 codes. Empty = allow all. Posts without a language always pass. */
  languages: string[];
  hideReplies: boolean; // hide all replies (otherwise only out-of-context ones are penalised)
  mediaOnly: boolean;
  hideSensitive: boolean; // hide posts behind content warnings
  hideBots: boolean;
  /** Minimum interactions (favs+boosts+replies) for posts from outside your network. */
  minDiscoveryEngagement: number;
  maxAgeHours: number;
  mutedWords: string[]; // extra local muted words (server filters are applied too)
}

/** A topic the user cares about (or wants to avoid). */
export interface Interest {
  id: string;
  label: string;
  /** -3 block, -1.5 less, +1.5 more, +3 love */
  weight: number;
  tags: string[]; // lowercase, without '#'
  keywords: string[]; // lowercase phrases matched in post text
  communities: string[]; // servers whose local timeline is about this topic
  /** Fediverse communities (Lemmy/PieFed/Mbin…) as "name@host". */
  groups?: string[];
  /**
   * Per community server: 'matching' = only posts matching this topic's hashtags/keywords/
   * languages count, 'all' = every local post counts. Default: matching on general servers.
   */
  serverModes?: Record<string, 'matching' | 'all'>;
  /** Post languages (ISO 639-1) that count as this topic, e.g. ['de'] for German-language. */
  languages?: string[];
  /** Library-level: hide matching posts in every feed and topic. */
  hideEverywhere?: boolean;
}

/** A topic attached to a feed, with how strongly that feed should favour it. */
export interface FeedTopic {
  id: string;
  weight: number; // -1.5 less, +1.5 more, +3 love
}

export type ContentBudget = 'light' | 'normal' | 'aggressive' | 'max';

export interface ServerPrefs {
  /** Servers to pull trends from. Empty = automatic choice. */
  trend: string[];
  /** Also add servers many of your follows live on. */
  autoTrend: boolean;
  /** Extra servers whose local timeline should be included (besides interest communities). */
  communities: string[];
  /** Extra fediverse communities (Lemmy etc.) mixed into feeds that use that source. */
  groups?: string[];
  /** Id of the Mastodon list that holds the groups you joined (and keeps them out of Home). */
  groupsList?: string;
  /** Lemmy server used for community search, discovery and as a fallback reader (default lemmy.world). */
  lemmyHub?: string;
}

export interface LearningPrefs {
  enabled: boolean;
  rate: number; // 0..1
}

export interface Settings {
  /** Signed weights: positive = prefer, negative = avoid. */
  weights: Record<FeatureName, number>;
  halfLifeHours: number; // freshness half-life
  discoveryShare: number; // 0..1 target share of out-of-network posts
  diversity: number; // 0..1 how strongly repeated authors/tags are pushed down
  exploration: number; // 0..1 random jitter (serendipity / "chaos")
  caughtUpAfter: number; // show a "caught up" marker after N posts (0 = never)
  sources: Record<SourceId, boolean>;
  filters: Filters;
  /** Topics attached to this feed (stored with the feed). */
  topics?: FeedTopic[];
  /**
   * Runtime only: topics resolved for the engine. For ranking: the feed's attached
   * topics (with their weights) plus hidden topics (weight -3). For gathering: the
   * whole topic library.
   */
  interests: Interest[];
  servers: ServerPrefs;
  budget: ContentBudget;
  /** Keep at most this many posts (for slow devices). */
  poolLimit?: number;
  /** Leave out posts from Lemmy-style communities (and don't fetch them). */
  hideCommunities?: boolean;
  learning: LearningPrefs;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  settings: Settings;
  builtin?: boolean;
  /** Engagement-maximising presets (big-platform style). Shown with a 🌶️. */
  spicy?: boolean;
}

/**
 * Something the app shows: plain English, marked with an i18n comment where it's written so
 * the app can offer it for translation. With values: `id` is the English text with {names}.
 */
export type Text = string | { id: string; values: Record<string, unknown> };

export interface Reason {
  feature: FeatureName | 'source';
  text: Text;
  icon: string; // Phanpy icon name
}

export interface RankedPost {
  candidate: Candidate;
  score: number;
  features: Features;
  contributions: Partial<Record<FeatureName, number>>;
  reasons: Reason[];
  inNetwork: boolean;
}

/** Everything we know about the user, built from their account data. */
export interface UserProfile {
  builtAt: number;
  accountId: string;
  acct: string;
  instance: string;
  following: Set<string>; // normalized accts (user@domain)
  /** Lemmy-style communities you follow ("joined"), as name@host. */
  joinedGroups?: string[];
  followedTags: Set<string>; // lowercase
  /** Decayed interaction strength per account acct. */
  authorAffinity: Map<string, number>;
  /** People who interact with *you* (mentions, favs, boosts of your posts). */
  reciprocity: Map<string, number>;
  /** Tags you use, like or bookmark (not necessarily followed). */
  tagAffinity: Map<string, number>;
  languages: Map<string, number>; // languages you post in
  blocked: Set<string>; // muted + blocked accts
  blockedDomains: Set<string>;
  keywordFilters: { phrase: string; wholeWord: boolean }[];
  lists: { id: string; title: string }[];
  /** Servers your follows live on, by count (used to pick trending sources). */
  followedServers: Map<string, number>;
  /** Accounts who liked/boosted the same posts you liked (collaborative filtering). */
  neighbors?: { id: string; acct: string; score: number }[];
}

/** What you've seen and what was learned from it, stored locally. */
export interface FeedbackStore {
  seen: Record<string, number>; // candidate key -> times shown (decays)
  seenAt: Record<string, number>; // candidate key -> last time shown
  /** Learned weight adjustments (added on top of the preset). */
  learned?: Partial<Record<FeatureName, number>>;
  /** Thompson-sampling arms per source: [successes, trials]. */
  arms?: Partial<Record<SourceId, [number, number]>>;
  /** Engagement log size, for the UI. */
  events?: number;
}

/** Minimal key-value storage the engine persists through (idb-keyval in the app, Map in tests). */
export interface KV {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export interface Progress {
  phase: 'profile' | 'sources' | 'ranking' | 'done' | 'error';
  message: Text;
  done: number;
  total: number;
}
