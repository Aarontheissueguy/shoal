import {
  DEFAULT_SETTINGS,
  ForYouEngine,
  normalizeSettings,
  PERSONAL_FIELDS,
  PRESETS,
  TOPICS,
} from '@shoal/engine';
// Shoal: glue between the For You engine and Phanpy (accounts, storage, settings).
//
// Mental model:
//   • Feeds   = HOW posts are ranked (Balanced, Friends, Trending, your own…).
//               Each feed keeps its own settings. Built-in feeds can be changed and reset.
//   • Topics  = WHAT you look at (Linux, Space…). A library of hashtag/keyword/server
//               bundles. Browse one at the top of For You — it's ranked by the current feed.
//               A topic only influences a feed if you add it to that feed.
//   • General = applies everywhere: search budget, servers, learning.
import { createStore, get, set } from 'idb-keyval';
import { proxy } from 'valtio';

import store from '../../utils/store';
import { getCurrentAccount } from '../../utils/store-utils';
import { groupsListId } from '../groups/groups-list';
import { joinedCached } from '../groups/joined-groups';
import { getHub } from '../groups/lemmy';
import { isLite } from '../utils/lite-mode';

const idb = createStore('shoal-foryou', 'kv');
const kv = {
  get: (k) => get(k, idb),
  set: (k, v) => set(k, v, idb),
};

const engines = new Map();

/**
 * Returns the engine for the current account, or a guest engine for `instance`
 * when not logged in (or when viewing another server's feed).
 */
export function getEngine({ instance, guest } = {}) {
  const account = getCurrentAccount();
  const useGuest =
    guest ||
    !account?.accessToken ||
    (instance && instance !== account.instanceURL?.toLowerCase());
  const host = (
    useGuest ? instance || 'mastodon.social' : account.instanceURL
  ).toLowerCase();
  const id = useGuest ? `guest:${host}` : `${account.info?.id}@${host}`;
  let engine = engines.get(id);
  if (!engine) {
    engine = new ForYouEngine({
      instance: host,
      accessToken: useGuest ? undefined : account.accessToken,
      storageKey: useGuest ? 'guest' : account.info?.id,
      kv,
    });
    engine._id = id;
    engine._loaded = engine.load().catch((e) => {
      console.warn('For You load', e);
    });
    engines.set(id, engine);
  }
  return engine;
}

// Joining/leaving a group (Groups page) updates For You right away: the profile
// learns it, and the next view gathers that group's posts.
window.addEventListener('shoal-joined', (e) => {
  const { handle, join } = e.detail;
  for (const engine of engines.values()) {
    if (engine.guest || !engine.profile) continue;
    const list = new Set(engine.profile.joinedGroups);
    if (join) list.add(handle);
    else list.delete(handle);
    engine.profile.joinedGroups = [...list];
    if (engine.coverage) engine.coverage = { ...engine.coverage, key: '' };
  }
});

export function getEngineById(id) {
  return engines.get(id);
}

// --- config (per account, in localStorage) ---------------------------------------

const SETTINGS_KEY = 'shoal-foryou-settings'; // engine id -> config
const readAll = () => store.local.getJSON(SETTINGS_KEY) || {};

export const defaultConfig = () => ({
  version: 3,
  activeFeedId: 'balanced',
  activeTopicId: null,
  overrides: {}, // built-in feed id -> changed settings
  customFeeds: [], // { id, name, description, settings }
  topics: [], // the topic library
  personal: {
    servers: structuredClone(DEFAULT_SETTINGS.servers),
    budget: DEFAULT_SETTINGS.budget,
    learning: { ...DEFAULT_SETTINGS.learning },
    hideCommunities: false,
  },
});

/** Strip runtime/personal fields so a feed's stored settings stay feed-only. */
function feedOnly(settings) {
  const s = normalizeSettings(settings);
  for (const field of PERSONAL_FIELDS) delete s[field];
  s.topics = (settings?.topics || []).filter((t) => t && t.id);
  return s;
}

/**
 * Catalog revision: bump when catalog topics gain groups. Saved topics are copies, so
 * on load they pick up new catalog groups (except ones you removed).
 */
const CATALOG_REV = 4;
function syncCatalog(topic) {
  if (topic.catalogRev >= CATALOG_REV) return topic;
  const catalog = TOPICS.find((t) => t.id === topic.id);
  const removed = topic.removedGroups || [];
  const added = (catalog?.groups || []).filter((g) => !removed.includes(g));
  return {
    ...topic,
    groups: [...new Set([...(topic.groups || []), ...added])],
    catalogRev: CATALOG_REV,
  };
}

export function loadConfig(engineId) {
  const defaults = defaultConfig();
  const saved = readAll()[engineId];
  const c = {
    ...defaults,
    ...saved,
    topics: (saved?.topics || []).map(syncCatalog),
    personal: { ...defaults.personal, ...saved?.personal },
  };
  if (!findFeed(c, c.activeFeedId)) c.activeFeedId = defaults.activeFeedId;
  if (!topicById(c, c.activeTopicId)) c.activeTopicId = null;
  return c;
}

export function saveConfig(engineId, config) {
  store.local.setJSON(SETTINGS_KEY, { ...readAll(), [engineId]: config });
}

// --- feeds -------------------------------------------------------------------------

function findFeed(c, id) {
  return (
    PRESETS.find((p) => p.id === id) || c.customFeeds.find((f) => f.id === id)
  );
}

/** All feeds with their effective settings and state. */
export function listFeeds(c) {
  const builtins = PRESETS.map((p) => ({
    ...p,
    builtin: true,
    modified: !!c.overrides[p.id],
    settings: feedOnly(c.overrides[p.id] || p.settings),
    original: feedOnly(p.settings),
  }));
  const custom = c.customFeeds.map((f) => ({
    ...f,
    builtin: false,
    modified: false,
    settings: feedOnly(f.settings),
    original: null,
  }));
  return [...builtins, ...custom];
}

export function getFeed(c, id = c.activeFeedId) {
  const feeds = listFeeds(c);
  return feeds.find((f) => f.id === id) || feeds[0];
}

/** Returns a new config with the feed's settings replaced. */
export function setFeedSettings(c, id, settings) {
  const s = feedOnly(settings);
  if (PRESETS.some((p) => p.id === id)) {
    return { ...c, overrides: { ...c.overrides, [id]: s } };
  }
  return {
    ...c,
    customFeeds: c.customFeeds.map((f) =>
      f.id === id ? { ...f, settings: s } : f,
    ),
  };
}

export function resetFeed(c, id) {
  const overrides = { ...c.overrides };
  delete overrides[id];
  return { ...c, overrides };
}

/** A new feed, starting as a copy of another one. */
export function createFeed(c, { name, from }) {
  const base = getFeed(c, from);
  const id = `custom-${Date.now()}`;
  const feed = {
    id,
    name,
    description: /*i18n*/ 'Your feed',
    settings: structuredClone(base.settings),
  };
  return { ...c, customFeeds: [...c.customFeeds, feed], activeFeedId: id };
}

export function renameFeed(c, id, name) {
  return {
    ...c,
    customFeeds: c.customFeeds.map((f) => (f.id === id ? { ...f, name } : f)),
  };
}

export function deleteFeed(c, id) {
  return {
    ...c,
    customFeeds: c.customFeeds.filter((f) => f.id !== id),
    activeFeedId: c.activeFeedId === id ? 'balanced' : c.activeFeedId,
  };
}

/** Feeds that include a topic (for "used in" labels). */
export function feedsUsingTopic(c, topicId) {
  return listFeeds(c).filter((f) =>
    (f.settings.topics || []).some((t) => t.id === topicId && t.weight !== 0),
  );
}

// --- engine settings ----------------------------------------------------------------

function topicById(c, id) {
  return c.topics.find((t) => t.id === id);
}

/** Settings for ranking with the active feed: its attached topics + hidden topics. */
export function rankSettings(c) {
  const feed = getFeed(c);
  const attached = (feed.settings.topics || [])
    .map((ft) => {
      const t = topicById(c, ft.id);
      return t && !t.hideEverywhere ? { ...t, weight: ft.weight } : null;
    })
    .filter(Boolean);
  const hidden = c.topics
    .filter((t) => t.hideEverywhere)
    .map((t) => ({ ...t, weight: -3 }));
  const servers = {
    ...c.personal.servers,
    groups: [...(joinedCached() || [])],
  };
  return {
    ...feed.settings,
    ...c.personal,
    servers,
    interests: [...attached, ...hidden],
  };
}

/**
 * Settings for gathering: the active feed's sources, plus topic sources for the whole
 * topic library (so browsing a topic is instant). Topic posts are tagged with their
 * topic and stay out of feeds that don't include it.
 */
const LITE_POOL = 1000;

function fetchSettings(c, { withView = true } = {}) {
  const ranked = rankSettings(c);
  // Keep the pool as long as the longest-reaching feed needs, so switching feeds doesn't re-gather.
  const maxAgeHours = Math.max(
    ...listFeeds(c).map((f) => f.settings.filters?.maxAgeHours || 0),
    ranked.filters.maxAgeHours,
  );
  const base = { ...ranked, filters: { ...ranked.filters, maxAgeHours } };
  if (isLite()) {
    // Fewer posts to load, keep and rank.
    base.poolLimit = LITE_POOL;
    if (base.budget !== 'light') base.budget = 'normal';
  }
  const feed = getFeed(c);
  const attachedIds = new Set(
    (feed.settings.topics || []).filter((t) => t.weight > 0).map((t) => t.id),
  );
  // Only topics this feed includes, plus the one you're looking at, are gathered. Other
  // topics are fetched when you open them (see needsGather / topicGatherSettings).
  const library = c.topics
    .filter(
      (t) =>
        !t.hideEverywhere &&
        (attachedIds.has(t.id) || (withView && t.id === c.activeTopicId)),
    )
    .map((t) => ({ ...t, weight: 3 }));
  const hasTopics = library.length > 0;
  // Groups you joined (including joins your server is still confirming).
  const joined = [...(joinedCached() || [])];
  const hasGroups =
    library.some((t) => (t.groups || []).length) || joined.length > 0;
  return {
    ...base,
    servers: {
      ...base.servers,
      lemmyHub: getHub(),
      groups: joined,
      groupsList: groupsListId(),
    },
    interests: [
      ...library,
      ...c.topics
        .filter((t) => t.hideEverywhere)
        .map((t) => ({ ...t, weight: -3 })),
    ],
    sources: {
      ...base.sources,
      interests: base.sources.interests || hasTopics,
      search: base.sources.search || hasTopics,
      communities: base.sources.communities || hasTopics,
      groups: !c.personal.hideCommunities && (base.sources.groups || hasGroups),
    },
  };
}

export function activeTopic(c) {
  return topicById(c, c.activeTopicId) || null;
}

/** Key of the parts of a gather that aren't sources (topics, servers, budget, age). */
export function coverageKey(c) {
  // The topic you're only looking at isn't part of it (it has its own coverage below).
  const s = fetchSettings(c, { withView: false });
  return JSON.stringify([
    s.interests.map((i) => [
      i.id,
      i.tags,
      i.keywords,
      i.communities,
      i.groups,
      i.hideEverywhere,
      i.serverModes || null,
    ]),
    // The same groups in another order are no reason to gather again.
    { ...s.servers, groups: [...s.servers.groups].sort() },
    s.budget,
    s.filters.maxAgeHours,
  ]);
}

/** Sources gathered recently stay in the gather for a day, so switching feeds back is free. */
const COVERAGE_KEEP_MS = 24 * 60 * 60_000;

/**
 * What to gather for this config: the active feed's sources plus the sources gathered
 * recently (so other feeds you use keep working without a new gather).
 */
export function gatherSettings(c, engine) {
  const s = fetchSettings(c);
  const cov = engine?.coverage;
  if (cov && Date.now() - engine.lastRefresh < COVERAGE_KEEP_MS) {
    const sources = { ...s.sources };
    for (const id of cov.sources || []) sources[id] = true;
    return { ...s, sources };
  }
  return s;
}

/**
 * Whether the current view needs a gather: no pool yet, or it asks for a source or
 * topic/server setup the last gather didn't cover. (Staleness is handled separately.)
 */
export function needsGather(c, engine) {
  if (!engine?.candidates?.size) return true;
  const cov = engine.coverage;
  if (!cov) return true;
  if (cov.key !== coverageKey(c)) return true;
  if (engine.guest) {
    // Guests always gather the same public sources, plus a topic's hashtags when opened.
    const t = activeTopic(c);
    return t && !topicCovered(engine, t) ? 'topic' : false;
  }
  const have = new Set(cov.sources || []);
  const want = fetchSettings(c, { withView: false }).sources;
  if (Object.keys(want).some((id) => want[id] && !have.has(id))) return true;
  // Browsing a topic that hasn't been gathered lately: fetch just that topic.
  const topic = activeTopic(c);
  if (topic && !topicCovered(engine, topic)) return 'topic';
  return false;
}

// --- topics are gathered on demand -----------------------------------------------------

/** A topic counts as gathered for this long (then opening it fetches fresh posts). */
const TOPIC_FRESH_MS = 30 * 60_000;
const topicSig = (t) =>
  JSON.stringify([
    t.tags,
    t.keywords,
    t.communities,
    t.groups,
    t.serverModes || null,
  ]);
const topicCoverKey = (engine) => `shoal-topic-cover:${engine._id}`;
const readTopicCover = (engine) =>
  store.local.getJSON(topicCoverKey(engine)) || {};
function topicCovered(engine, t) {
  const hit = readTopicCover(engine)[t.id];
  return (
    !!hit && hit.sig === topicSig(t) && Date.now() - hit.at < TOPIC_FRESH_MS
  );
}
/** Forget which topics were gathered (after a full reload). */
export function forgetTopicsGathered(engine) {
  store.local.del(topicCoverKey(engine));
}
/** Remember that these topics were just gathered. */
export function markTopicsGathered(engine, topics) {
  const all = readTopicCover(engine);
  const now = Date.now();
  for (const t of topics) all[t.id] = { at: now, sig: topicSig(t) };
  store.local.setJSON(topicCoverKey(engine), all);
}
/** The topics a gather with these settings fetches. */
export function topicsIn(settings) {
  return (settings.interests || []).filter(
    (i) => i.weight > 0 && !i.hideEverywhere,
  );
}
/** Settings for gathering only the topic you opened (its hashtags, searches, servers, communities). */
export function topicGatherSettings(c) {
  const base = fetchSettings(c);
  const topic = activeTopic(c);
  const off = Object.fromEntries(
    Object.keys(base.sources).map((k) => [k, false]),
  );
  return {
    ...base,
    servers: { ...base.servers, groupsList: undefined }, // not about this topic
    interests: [
      { ...topic, weight: 3 },
      ...base.interests.filter((i) => i.hideEverywhere || i.weight < 0),
    ],
    sources: {
      ...off,
      interests: true,
      search: true,
      communities: true,
      groups: !c.personal.hideCommunities && (topic.groups || []).length > 0,
    },
  };
}

/** Your own new posts are pinned on top of the feed, with a key of their own. */
export const ownItemKey = (statusId) => `own:${statusId}`;
export const isOwnItem = (fy) => !!fy?.key.startsWith('own:');

/** UI state shared between the page, the timeline items and the settings sheet. */
export const foryouState = proxy({
  showTune: false,
  tuneTab: null, // 'feeds' | 'topics' | 'general'
  // Bumped when you make it forget the posts you've seen, so the page can re-rank.
  seenReset: 0,
});
