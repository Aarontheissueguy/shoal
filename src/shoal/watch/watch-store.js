// Shoal Watch: settings and memory for the vertical video view.
//   - which Loops server videos come from (changeable, like the Lemmy server)
//   - which video sources are on
//   - the feed and topic picked in Watch, per account (its own choice; same feeds and
//     topics as For You)
//   - when each topic's videos were last gathered
import { msg } from '@lingui/core/macro';
import { DEFAULT_LOOPS } from '@shoal/engine';

import store from '../../utils/store';
import { checkServer } from '../utils/utils';

const PREFS_KEY = 'shoal-watch';

export const LOOPS_OPTIONS = [
  { host: DEFAULT_LOOPS, note: msg`the main Loops server` },
];

const readPrefs = () => store.local.getJSON(PREFS_KEY) || {};

export function getWatchPrefs() {
  const p = readPrefs();
  return {
    loopsHost: p.loopsHost || DEFAULT_LOOPS,
    sources: {
      videos: p.sources?.videos !== false,
      loops: p.sources?.loops !== false,
    },
    views: p.views || {}, // engine id -> { feedId, topicId }
    // The "sign in to Loops for more videos" hint in Watch, until closed with ×.
    loopsHintDismissed: !!p.loopsHintDismissed,
    commentsOpen: !!p.commentsOpen, // beside the video, on wide screens
  };
}

export function setWatchPrefs(patch) {
  store.local.setJSON(PREFS_KEY, { ...readPrefs(), ...patch });
  // Watch may be open underneath (e.g. the Loops server changed in Settings).
  window.dispatchEvent(new Event('shoal-watch-prefs'));
}

/** Checks that a server answers like Loops (for the custom server field). */
export const checkLoopsServer = (input) =>
  checkServer(input, {
    kind: 'Loops',
    path: '/api/v1/config',
    isKind: (res) => res?.app?.software === 'loops',
  });

// --- gathering memory -----------------------------------------------------------------

/** Videos are gathered again when Watch is opened after this long. */
const STALE_MS = 15 * 60_000;
const COVER_PREFIX = 'shoal-watch-cover:';
const coverKey = (engine) => COVER_PREFIX + engine._id;
const readCover = (engine) => store.local.getJSON(coverKey(engine)) || {};
const signature = (topic, { loopsHost, sources, loopsToken }) =>
  JSON.stringify([loopsHost, sources, topic?.tags || null, !!loopsToken]);

/** Does this view (a topic, or all videos) need a video gather? */
export function watchNeedsGather(engine, topic, prefs) {
  const hit = readCover(engine)[topic?.id || '*'];
  return hit?.sig !== signature(topic, prefs) || Date.now() - hit.at > STALE_MS;
}
export function markWatchGathered(engine, topic, prefs) {
  store.local.setJSON(coverKey(engine), {
    ...readCover(engine),
    [topic?.id || '*']: { at: Date.now(), sig: signature(topic, prefs) },
  });
}
export function forgetWatchGathered(engine) {
  store.local.del(coverKey(engine));
}
