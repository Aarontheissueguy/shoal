// Shoal: Lemmy-style groups, read anonymously from Lemmy.
// (Joining is in joined-groups.js, liking and replying in home-server.js.)
import { msg } from '@lingui/core/macro';
import {
  GROUP_SEARCH_HUB,
  LemmyReader,
  MastoClient,
  searchGroups,
  setLemmyLinks,
} from '@shoal/engine';

import getHTMLText from '../../utils/getHTMLText';
import store from '../../utils/store';
import { checkServer } from '../utils/utils';

// --- paths ---------------------------------------------------------------------------

export const groupPath = (handle) => `/groups/${encodeURIComponent(handle)}`;
export const postPath = (post) =>
  `${groupPath(post.community.handle)}/post/${encodeURIComponent(post.server)}/${encodeURIComponent(post.id)}`;
export const personPath = (handle) => `/groups/u/${encodeURIComponent(handle)}`;

// Links inside Lemmy text open Shoal's own group and person pages.
setLemmyLinks({
  communityHref: (handle) => `#${groupPath(handle)}`,
  personHref: (handle) => `#${personPath(handle)}`,
});

// --- the Lemmy server ----------------------------------------------------------------

/**
 * The Lemmy server Shoal asks for group search, discovery, popular posts, and as a
 * fallback reader for servers it can't read directly. Any Lemmy server works.
 */
export const HUB_OPTIONS = [
  { host: 'lemmy.ml', note: msg`the original Lemmy server` },
  { host: 'lemmy.world', note: msg`largest, sees the most groups` },
  { host: 'sh.itjust.works', note: msg`large, general` },
  { host: 'lemmy.zip', note: msg`large, general` },
  { host: 'lemmy.ca', note: msg`Canada` },
  { host: 'feddit.org', note: msg`German-speaking` },
  { host: 'programming.dev', note: msg`tech & programming` },
  { host: 'lemmy.dbzer0.com', note: msg`privacy-minded` },
  { host: 'discuss.tchncs.de', note: msg`Germany, general` },
];
const HUB_KEY = 'shoal-lemmy-hub';
export const getHub = () => store.local.get(HUB_KEY) || GROUP_SEARCH_HUB;

/** Checks that a server answers the Lemmy API (for the custom server field). */
export const checkHub = (input) =>
  checkServer(input, {
    kind: 'Lemmy',
    path: '/api/v3/site',
    isKind: (res) => !!res?.siteView,
  });

/** Switch the Lemmy server. */
export function setHub(host) {
  if (host === GROUP_SEARCH_HUB) store.local.del(HUB_KEY);
  else store.local.set(HUB_KEY, host);
  resetCaches();
}

// Which servers speak the Lemmy API directly (vs. read via the hub), remembered between visits.
const KNOWN_KEY = 'shoal-lemmy-hosts';

/** Reads groups, posts, comments and people. */
export let reader = makeReader();
function makeReader() {
  const r = new LemmyReader(
    new MastoClient({ instance: getHub() }),
    getHub(),
    store.local.getJSON(KNOWN_KEY) || {},
  );
  r.onLearn = (known) => store.local.setJSON(KNOWN_KEY, known);
  return r;
}

export function findGroups(q, limit = 12) {
  return searchGroups(new MastoClient({ instance: getHub() }), q, limit).catch(
    () => [],
  );
}

/** Warm up a post page (post + comments) before it's opened. */
const prefetched = new Set();
export function prefetchPost(post) {
  const key = `${post.server}/${post.id}`;
  if (prefetched.has(key)) return;
  prefetched.add(key);
  reader.know(post);
  reader.post(post.server, post.id).catch(() => {});
  reader.comments(post.server, post.id).catch(() => {});
}

// --- remembered answers --------------------------------------------------------------

/**
 * Loaded lists and group details are remembered for this session, so going back to a
 * page shows it instantly.
 */
const answers = new Map(); // key -> { at, value }
export function cached(key, maxAgeMs = 3 * 60_000) {
  const hit = answers.get(key) || storedLists()[key];
  return hit && Date.now() - hit.at < maxAgeMs ? hit.value : null;
}
export function remember(key, value) {
  answers.set(key, { at: Date.now(), value });
  if (answers.size > 120) answers.delete(answers.keys().next().value);
  if (key.startsWith('list:')) storeList(key, value);
  return value;
}

// Post lists are also kept on the device for a while: phones often close the app in the
// background (e.g. while you read an article), and coming back should still show the
// list you were in, at your spot.
const LISTS_KEY = 'shoal-communities-lists';
const LISTS_KEEP_MS = 30 * 60_000;
const LISTS_KEPT = 5;
const EXCERPT_LENGTH = 600;
const storedLists = () => store.local.getJSON(LISTS_KEY) || {};

/**
 * Lists only show the start of each post (the post window loads the post itself), so
 * the copy kept on the device holds that instead of the whole text: it stays well inside
 * the browser's storage quota.
 */
function slimList(list) {
  const posts = list.posts.map((post) => {
    if (!(post.body?.length > EXCERPT_LENGTH * 1.25)) return post;
    const p = document.createElement('p');
    p.textContent = getHTMLText(post.body).slice(0, EXCERPT_LENGTH);
    return { ...post, body: p.outerHTML };
  });
  return { ...list, posts };
}

let storeTimer = null;
const unstored = new Map();
function storeList(key, value) {
  unstored.set(key, value);
  clearTimeout(storeTimer);
  storeTimer = setTimeout(() => {
    const now = Date.now();
    const lists = storedLists();
    for (const [k, list] of unstored) {
      lists[k] = { at: now, value: slimList(list) };
    }
    unstored.clear();
    const kept = Object.entries(lists)
      .filter(([, list]) => now - list.at < LISTS_KEEP_MS)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, LISTS_KEPT);
    store.local.setJSON(LISTS_KEY, Object.fromEntries(kept));
  }, 500);
}

/** Forget the remembered lists and details, and read from the server in use now. */
export function resetCaches() {
  answers.clear();
  store.local.del(LISTS_KEY);
  reader = makeReader();
}

// --- on this device ------------------------------------------------------------------

/** A few big, active, general-interest groups to start with. */
export const RECOMMENDED = [
  { handle: 'technology@lemmy.world', title: 'Technology' },
  { handle: 'asklemmy@lemmy.world', title: 'Ask Lemmy' },
  { handle: 'world@lemmy.world', title: 'World News' },
  { handle: 'linux@lemmy.ml', title: 'Linux' },
  { handle: 'selfhosted@lemmy.world', title: 'Selfhosted' },
  { handle: 'science@lemmy.world', title: 'Science' },
  { handle: 'nostupidquestions@lemmy.world', title: 'No Stupid Questions' },
  { handle: 'showerthoughts@lemmy.world', title: 'Showerthoughts' },
  { handle: 'privacy@lemmy.ml', title: 'Privacy' },
  { handle: 'pcgaming@lemmy.ca', title: 'PC Gaming' },
  { handle: 'movies@piefed.social', title: 'Movies' },
  { handle: 'cat@lemmy.world', title: 'Cat' },
];

/** Groups visited lately (so the Groups page has something before you join). */
const RECENT_KEY = 'shoal-recent-communities';
export const recentGroups = () => store.local.getJSON(RECENT_KEY) || [];
export function rememberGroup({ handle, title, icon }) {
  const others = recentGroups().filter((c) => c.handle !== handle);
  store.local.setJSON(
    RECENT_KEY,
    [{ handle, title, icon }, ...others].slice(0, 12),
  );
}

/** Whole posts ('card'), or titles with a small picture ('compact'), on every group page. */
const LAYOUT_KEY = 'shoal-communities-layout';
export const getLayout = () =>
  store.local.get(LAYOUT_KEY) === 'compact' ? 'compact' : 'card';
export function setLayout(layout) {
  store.local.set(LAYOUT_KEY, layout);
  window.dispatchEvent(new Event('shoal-layout'));
}
