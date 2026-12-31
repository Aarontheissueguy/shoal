/**
 * Feature metadata, default settings and built-in presets.
 * Weights are signed (-5…+5): positive = prefer, negative = avoid.
 * See ALGORITHM.md.
 */
import type {
  FeatureName,
  Filters,
  LearningPrefs,
  Preset,
  ServerPrefs,
  Settings,
  SourceId,
} from './types.ts';

type FeatureGroup =
  | 'people'
  | 'topics'
  | 'popularity'
  | 'content'
  | 'wellbeing';

interface FeatureMeta {
  name: FeatureName;
  label: string;
  description: string;
  group: FeatureGroup;
  /** Labels for the two ends of the slider. */
  avoid: string;
  prefer: string;
}

const M = (
  name: FeatureName,
  group: FeatureGroup,
  label: string,
  description: string,
  avoid = /*i18n*/ 'Avoid',
  prefer = /*i18n*/ 'Prefer',
): FeatureMeta => ({ name, group, label, description, avoid, prefer });

export const FEATURES: FeatureMeta[] = [
  // People
  M(
    'authorAffinity',
    'people',
    /*i18n*/ 'People you interact with',
    /*i18n*/ 'Accounts you like, boost, reply to and bookmark most (recent interactions count more).',
  ),
  M(
    'followedAuthor',
    'people',
    /*i18n*/ 'People you follow',
    /*i18n*/ 'A flat bonus for posts written by accounts you follow.',
  ),
  M(
    'reciprocity',
    'people',
    /*i18n*/ 'People who interact with you',
    /*i18n*/ 'Accounts that recently mentioned, liked or boosted your posts.',
  ),
  M(
    'socialProof',
    'people',
    /*i18n*/ 'Boosted by your follows',
    /*i18n*/ 'How many people you follow boosted the post.',
  ),
  M(
    'tasteNeighbors',
    'people',
    /*i18n*/ 'Liked by people like you',
    /*i18n*/ 'Boosted or posted by accounts that liked the same posts you liked (collaborative filtering).',
  ),
  M(
    'mentionsFollowed',
    'people',
    /*i18n*/ 'Mentions people you know',
    /*i18n*/ 'Posts that mention accounts you follow or interact with.',
  ),
  // Topics
  M(
    'interestMatch',
    'topics',
    /*i18n*/ 'Topics in this feed',
    /*i18n*/ 'Posts about the topics added to this feed (set per topic under “Topics in this feed”).',
  ),
  M(
    'tagAffinity',
    'topics',
    /*i18n*/ 'Hashtags you use',
    /*i18n*/ 'Hashtags you follow, use, like or bookmark.',
  ),
  M(
    'trendingTopics',
    'topics',
    /*i18n*/ 'Trending topics',
    /*i18n*/ 'Hashtags or links trending across the fediverse.',
  ),
  // Popularity
  M(
    'engagement',
    'popularity',
    /*i18n*/ 'Popular',
    /*i18n*/ 'Total likes, boosts and replies (log-scaled, relative to the other posts).',
  ),
  M(
    'velocity',
    'popularity',
    /*i18n*/ 'Hot right now',
    /*i18n*/ 'Engagement per hour since posting: what is taking off at this moment.',
  ),
  M(
    'engagementRate',
    'popularity',
    /*i18n*/ 'Punching above weight',
    /*i18n*/ 'Engagement relative to audience size. Surfaces small accounts doing well.',
  ),
  M(
    'discussion',
    'popularity',
    /*i18n*/ 'Conversations',
    /*i18n*/ 'Posts with lively reply threads.',
  ),
  M(
    'controversy',
    'popularity',
    /*i18n*/ 'Controversial',
    /*i18n*/ 'Many replies compared to likes (“ratioed”). Debates and hot takes.',
    /*i18n*/ 'Avoid',
    /*i18n*/ 'Seek',
  ),
  M(
    'trending',
    'popularity',
    /*i18n*/ 'Trending posts',
    /*i18n*/ 'Posts trending on one or more servers.',
  ),
  M(
    'communityPost',
    'content',
    /*i18n*/ 'Group posts',
    /*i18n*/ 'Posts from groups on Lemmy, PieFed & co. (forum threads, often thoughtful). Neutral by default: they compete like any other post.',
    /*i18n*/ 'Fewer group posts',
    /*i18n*/ 'More group posts',
  ),
  M(
    'rarePoster',
    'popularity',
    /*i18n*/ 'Rare posters',
    /*i18n*/ 'People who post only now and then (a few times a month), so they aren’t drowned out by the very active.',
    /*i18n*/ 'Frequent posters',
    /*i18n*/ 'Rare posters',
  ),
  M(
    'smallAccount',
    'popularity',
    /*i18n*/ 'Smaller voices',
    /*i18n*/ 'Accounts with fewer followers. Counteracts rich-get-richer effects.',
    /*i18n*/ 'Big accounts',
    /*i18n*/ 'Small accounts',
  ),
  // Content
  M(
    'media',
    'content',
    /*i18n*/ 'Photos & video',
    /*i18n*/ 'Posts with images, video or audio.',
    /*i18n*/ 'Text',
    /*i18n*/ 'Media',
  ),
  M(
    'altText',
    'content',
    /*i18n*/ 'Described media',
    /*i18n*/ 'Media with alt text (and against media without it).',
  ),
  M(
    'richness',
    'content',
    /*i18n*/ 'Substance',
    /*i18n*/ 'Posts with some actual text rather than a bare link or a wall of hashtags.',
    /*i18n*/ 'Short',
    /*i18n*/ 'Long',
  ),
  M(
    'news',
    'content',
    /*i18n*/ 'News & links',
    /*i18n*/ 'Posts sharing a link/article.',
  ),
  M(
    'question',
    'content',
    /*i18n*/ 'Questions',
    /*i18n*/ 'Posts asking a question. Easy conversation starters.',
  ),
  // Wellbeing
  M(
    'outrage',
    'wellbeing',
    /*i18n*/ 'Outrage',
    /*i18n*/ 'Angry, hostile or shouty language (simple word list, EN + DE).',
    /*i18n*/ 'Calm',
    /*i18n*/ 'Spicy',
  ),
  M(
    'alreadySeen',
    'wellbeing',
    /*i18n*/ 'Already seen',
    /*i18n*/ 'Posts that already scrolled past in this feed.',
    /*i18n*/ 'Hide',
    /*i18n*/ 'Repeat',
  ),
  M(
    'hashtagSpam',
    'wellbeing',
    /*i18n*/ 'Hashtag spam',
    /*i18n*/ 'Posts stuffed with hashtags.',
  ),
  M(
    'outOfContextReply',
    'wellbeing',
    /*i18n*/ 'Out-of-context replies',
    /*i18n*/ 'Replies to conversations you are not part of.',
  ),
];

export const WEIGHT_MIN = -5;
export const WEIGHT_MAX = 5;

export const FEATURE_META: Record<FeatureName, FeatureMeta> =
  Object.fromEntries(FEATURES.map((f) => [f.name, f])) as Record<
    FeatureName,
    FeatureMeta
  >;

export const GROUP_LABELS: Record<FeatureGroup, string> = {
  people: /*i18n*/ 'People',
  topics: /*i18n*/ 'Topics',
  popularity: /*i18n*/ 'Popularity',
  content: /*i18n*/ 'Content',
  wellbeing: /*i18n*/ 'Wellbeing',
};

interface SourceMeta {
  id: SourceId;
  label: string;
  description: string;
  inNetwork: boolean;
}

export const SOURCES: SourceMeta[] = [
  {
    id: 'home',
    inNetwork: true,
    label: /*i18n*/ 'Home timeline',
    description: /*i18n*/ 'Posts and boosts from people you follow.',
  },
  {
    id: 'lists',
    inNetwork: true,
    label: /*i18n*/ 'Your lists',
    description: /*i18n*/ 'Posts from your lists (including exclusive lists).',
  },
  {
    id: 'followedTags',
    inNetwork: true,
    label: /*i18n*/ 'Followed hashtags',
    description: /*i18n*/ 'Recent posts in hashtags you follow.',
  },
  {
    id: 'interests',
    inNetwork: false,
    label: /*i18n*/ 'Topic hashtags',
    description:
      /*i18n*/ 'Hashtags of your topics, on your server and on big servers.',
  },
  {
    id: 'search',
    inNetwork: false,
    label: /*i18n*/ 'Topic keyword search',
    description:
      /*i18n*/ 'Full-text search for your topics’ keywords (where servers allow it).',
  },
  {
    id: 'groups',
    inNetwork: false,
    label: /*i18n*/ 'Groups',
    description:
      /*i18n*/ 'Lemmy, PieFed & co.: the groups you joined mix into this feed. Groups that belong to topics show up in those topics.',
  },
  {
    id: 'communities',
    inNetwork: false,
    label: /*i18n*/ 'Community servers',
    description:
      /*i18n*/ 'Local timelines of your topics’ servers and of the extra servers in General.',
  },
  {
    id: 'tasteNeighbors',
    inNetwork: false,
    label: /*i18n*/ 'People like you',
    description:
      /*i18n*/ 'Boosts and posts of accounts that liked what you liked.',
  },
  {
    id: 'affinityTags',
    inNetwork: false,
    label: /*i18n*/ 'Hashtags you engage with',
    description: /*i18n*/ 'Hashtags you use or like but don’t follow.',
  },
  {
    id: 'friendsOfFriends',
    inNetwork: false,
    label: /*i18n*/ 'Friends of friends',
    description:
      /*i18n*/ 'Accounts your follows boost a lot, which you don’t follow yet.',
  },
  {
    id: 'homeTrending',
    inNetwork: false,
    label: /*i18n*/ 'Trending on your server',
    description: /*i18n*/ 'What is trending on your home server.',
  },
  {
    id: 'fediTrending',
    inNetwork: false,
    label: /*i18n*/ 'Trending in the fediverse',
    description: /*i18n*/ 'Trending posts on the servers set in General.',
  },
  {
    id: 'trendingLinks',
    inNetwork: false,
    label: /*i18n*/ 'Trending news',
    description:
      /*i18n*/ 'Posts discussing the most shared links (Mastodon 4.3+).',
  },
  {
    id: 'local',
    inNetwork: false,
    label: /*i18n*/ 'Your local timeline',
    description:
      /*i18n*/ 'Recent posts from your home server’s local timeline.',
  },
];

const DEFAULT_FILTERS: Filters = {
  languages: [],
  hideReplies: false,
  mediaOnly: false,
  hideSensitive: false,
  hideBots: false,
  minDiscoveryEngagement: 2,
  maxAgeHours: 48,
  mutedWords: [],
};

const DEFAULT_SERVERS: ServerPrefs = {
  trend: [],
  autoTrend: true,
  communities: [],
};
/** Learning is experimental: off unless you switch it on. */
const DEFAULT_LEARNING: LearningPrefs = { enabled: false, rate: 0.5 };

const ALL_SOURCES_ON: Record<SourceId, boolean> = {
  home: true,
  lists: true,
  followedTags: true,
  interests: true,
  search: true,
  communities: true,
  groups: true,
  tasteNeighbors: true,
  affinityTags: true,
  friendsOfFriends: true,
  homeTrending: true,
  fediTrending: true,
  trendingLinks: true,
  local: false,
  // Watch only (gathered when Watch is open; not shown in feed settings).
  videos: true,
  loops: true,
};

/**
 * "Balanced" — the default. Rationale (ALGORITHM.md):
 * relationships and stated interests dominate;
 * popularity is modest and normalised for audience size; a gentle outrage
 * penalty; ~30% discovery; variety and a little serendipity.
 */
export const DEFAULT_SETTINGS: Settings = {
  weights: {
    authorAffinity: 2.0,
    followedAuthor: 0.8,
    reciprocity: 1.0,
    socialProof: 1.5,
    tasteNeighbors: 1.2,
    mentionsFollowed: 0.4,
    interestMatch: 2.5,
    tagAffinity: 1.2,
    trendingTopics: 0.4,
    engagement: 0.8,
    velocity: 0.6,
    engagementRate: 0.8,
    discussion: 0.6,
    controversy: 0,
    trending: 0.6,
    smallAccount: 0.3,
    rarePoster: 0.3,
    communityPost: 0,
    media: 0.3,
    altText: 0.3,
    richness: 0.4,
    news: 0,
    question: 0.2,
    outrage: -1.5,
    alreadySeen: -3.5,
    hashtagSpam: -1.0,
    outOfContextReply: -0.8,
  },
  halfLifeHours: 8,
  discoveryShare: 0.3,
  diversity: 0.6,
  exploration: 0.08,
  caughtUpAfter: 150,
  sources: { ...ALL_SOURCES_ON },
  filters: { ...DEFAULT_FILTERS },
  interests: [],
  servers: { ...DEFAULT_SERVERS },
  budget: 'aggressive',
  learning: { ...DEFAULT_LEARNING },
};

type Patch = Partial<Omit<Settings, 'weights' | 'filters' | 'sources'>> & {
  weights?: Partial<Settings['weights']>;
  filters?: Partial<Filters>;
  sources?: Partial<Record<SourceId, boolean>>;
};

function preset(
  id: string,
  name: string,
  description: string,
  patch: Patch = {},
  spicy = false,
): Preset {
  const { weights, filters, sources, ...rest } = patch;
  return {
    id,
    name,
    description,
    builtin: true,
    spicy,
    settings: {
      ...DEFAULT_SETTINGS,
      ...rest,
      weights: { ...DEFAULT_SETTINGS.weights, ...weights },
      filters: { ...DEFAULT_SETTINGS.filters, ...filters },
      sources: { ...DEFAULT_SETTINGS.sources, ...sources },
    },
  };
}

const ZERO_POSITIVE = Object.fromEntries(
  FEATURES.map((f) => f.name)
    .filter((n) => (DEFAULT_SETTINGS.weights[n] ?? 0) > 0)
    .map((n) => [n, 0]),
) as Partial<Settings['weights']>;

export const PRESETS: Preset[] = [
  preset(
    'chrono',
    /*i18n*/ 'Chronological+',
    /*i18n*/ 'Newest first, minus duplicates, floods and posts you’ve seen. No ranking magic.',
    {
      weights: {
        ...ZERO_POSITIVE,
        outrage: 0,
        hashtagSpam: 0,
        outOfContextReply: 0,
      },
      halfLifeHours: 2,
      discoveryShare: 0,
      diversity: 0.25,
      exploration: 0,
      sources: {
        affinityTags: false,
        friendsOfFriends: false,
        homeTrending: false,
        fediTrending: false,
        trendingLinks: false,
        local: false,
        interests: false,
        search: false,
        communities: false,
        tasteNeighbors: false,
        groups: false,
      },
    },
  ),
  preset(
    'balanced',
    /*i18n*/ 'Balanced',
    /*i18n*/ 'A bit of everything: your people first, plus fresh discoveries.',
  ),
  preset(
    'friends',
    /*i18n*/ 'Friends',
    /*i18n*/ 'People you follow and talk to, first and foremost. No groups, little discovery.',
    {
      weights: {
        authorAffinity: 4.0,
        reciprocity: 3.0,
        followedAuthor: 2.5,
        socialProof: 1.2,
        mentionsFollowed: 1.0,
        tasteNeighbors: 0.3,
        trending: 0.1,
        trendingTopics: 0.1,
        engagement: 0.3,
        engagementRate: 0.3,
        velocity: 0,
        communityPost: 0,
      },
      halfLifeHours: 16,
      discoveryShare: 0.05,
      sources: {
        fediTrending: false,
        trendingLinks: false,
        homeTrending: false,
        communities: false,
        search: false,
        groups: false,
        local: false,
        friendsOfFriends: false,
        affinityTags: false,
      },
    },
  ),
  preset(
    'discover',
    /*i18n*/ 'Discover',
    /*i18n*/ 'New to you: people you don’t follow yet and posts you haven’t seen, around your tastes.',
    {
      weights: {
        followedAuthor: -1.5,
        authorAffinity: 0,
        reciprocity: 0,
        mentionsFollowed: 0,
        socialProof: 1.0,
        tasteNeighbors: 3.0,
        tagAffinity: 2.0,
        engagementRate: 2.0,
        smallAccount: 1.2,
        rarePoster: 0.8,
        velocity: 1.0,
        trending: 0.6,
        alreadySeen: -5.0,
      },
      halfLifeHours: 10,
      discoveryShare: 0.85,
      exploration: 0.15,
      diversity: 0.9,
      sources: { local: true },
    },
  ),
  preset(
    'visual',
    /*i18n*/ 'Visual',
    /*i18n*/ 'Photos, art and video, with alt text.',
    {
      weights: {
        media: 3.0,
        altText: 1.2,
        richness: 0,
        discussion: 0.2,
        news: -1,
      },
      filters: { mediaOnly: true },
      halfLifeHours: 24,
      discoveryShare: 0.45,
    },
  ),
  preset(
    'quiet',
    /*i18n*/ 'Quiet voices',
    /*i18n*/ 'People who post rarely or have few followers, easy to miss elsewhere.',
    {
      weights: {
        rarePoster: 3.5,
        smallAccount: 2.5,
        engagement: 0,
        velocity: 0,
        trending: -0.5,
        trendingTopics: 0,
        socialProof: 0.5,
        engagementRate: 0.6,
        followedAuthor: 1.2,
        authorAffinity: 1.0,
        richness: 0.6,
        outOfContextReply: -1.2,
        hashtagSpam: -1.5,
      },
      halfLifeHours: 36,
      discoveryShare: 0.45,
      diversity: 0.95,
      caughtUpAfter: 100,
      sources: { local: true },
    },
  ),

  // ---- Spicy: how engagement-maximising platforms rank. Your choice. ----
  preset(
    'viral',
    /*i18n*/ 'Viral',
    /*i18n*/ 'X/Twitter-style: replies and velocity count most, no caught-up marker.',
    {
      // Mirrors the 2023 Twitter heavy-ranker emphasis: replies >> boosts > likes.
      weights: {
        discussion: 3.0,
        velocity: 3.0,
        engagement: 2.5,
        socialProof: 2.0,
        trending: 2.0,
        controversy: 0.8,
        outrage: 0,
        smallAccount: 0,
        altText: 0,
        richness: 0,
        outOfContextReply: 0,
        alreadySeen: -3.0,
        followedAuthor: 0.3,
      },
      halfLifeHours: 5,
      discoveryShare: 0.65,
      diversity: 0.3,
      caughtUpAfter: 0,
      filters: { minDiscoveryEngagement: 10 },
    },
    true,
  ),
  preset(
    'slots',
    /*i18n*/ 'Slot machine',
    /*i18n*/ 'Variable rewards: hits mixed with surprises, media-heavy, infinite.',
    {
      weights: {
        velocity: 2.0,
        engagement: 2.0,
        media: 1.5,
        trending: 1.0,
        smallAccount: 0,
        richness: 0,
        altText: 0,
      },
      exploration: 0.6,
      halfLifeHours: 12,
      discoveryShare: 0.6,
      diversity: 0.7,
      caughtUpAfter: 0,
      filters: { minDiscoveryEngagement: 3 },
    },
    true,
  ),
];

/** Fields that belong to the user, not to a preset (kept when switching presets). */
export const PERSONAL_FIELDS = [
  'interests',
  'servers',
  'budget',
  'learning',
  'hideCommunities',
] as const;

/** Deep-merge stored (possibly partial) settings onto the defaults. */
export function normalizeSettings(
  s: Partial<Settings> | undefined | null,
): Settings {
  const d = DEFAULT_SETTINGS;
  if (!s) return structuredClone(d);
  const weights = { ...d.weights, ...(s.weights || {}) };
  for (const k of Object.keys(weights) as FeatureName[]) {
    weights[k] = Math.max(
      WEIGHT_MIN,
      Math.min(WEIGHT_MAX, Number(weights[k]) || 0),
    );
  }
  return {
    ...d,
    ...s,
    weights,
    filters: { ...d.filters, ...(s.filters || {}) },
    sources: { ...d.sources, ...(s.sources || {}) },
    interests: Array.isArray(s.interests) ? s.interests : [],
    servers: { ...d.servers, ...(s.servers || {}) },
    budget: s.budget || d.budget,
    learning: { ...d.learning, ...(s.learning || {}) },
  };
}
