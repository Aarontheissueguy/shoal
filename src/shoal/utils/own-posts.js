// Shoal: posts you just published show at the top of your feeds for a while, so you can
// see they went out. For You normally leaves your own posts out; Home reloads.
import { api } from '../../utils/api';
import states, { saveStatus, statusKey } from '../../utils/states';
import store from '../../utils/store';
import { getCurrentAccount } from '../../utils/store-utils';

/** How long a new post stays pinned at the top of For You. */
const PIN_MS = 2 * 60 * 60_000;
const MAX_PINNED = 10;
const key = (instance) => `shoal-own-posts:${instance}`;
const plainCopy = (status) => JSON.parse(JSON.stringify(status));

/** [{ id, at, status }], newest first, without the ones pinned long enough. */
const pinned = (instance) =>
  (store.local.getJSON(key(instance)) || []).filter(
    (p) => Date.now() - p.at < PIN_MS,
  );

/** Remember a post you just published, or update it after an edit (`onlyIfPinned`). */
export function addOwnPost(status, instance, { onlyIfPinned = false } = {}) {
  const list = pinned(instance);
  const old = list.find((p) => p.id === status.id);
  if (onlyIfPinned && !old) return;
  const post = { id: status.id, at: old?.at || Date.now(), status };
  const others = list.filter((p) => p !== old);
  store.local.setJSON(key(instance), [post, ...others].slice(0, MAX_PINNED));
  states.ownPostTick++;
}

/** A post you deleted must not come back on top. */
export function removeOwnPost(id, instance) {
  const list = pinned(instance);
  const rest = list.filter((p) => p.id !== id);
  if (rest.length < list.length) store.local.setJSON(key(instance), rest);
}

const checked = new Set();
/** Posts deleted somewhere else (another app or device): asks your server once per start. */
export function checkOwnPosts(instance) {
  const { masto } = api({ instance });
  for (const { id } of pinned(instance)) {
    const sKey = statusKey(id, instance);
    if (checked.has(sKey)) continue;
    checked.add(sKey);
    masto.v1.statuses
      .$select(id)
      .fetch()
      .catch((e) => {
        if (e?.statusCode !== 404) return;
        removeOwnPost(id, instance);
        if (states.statuses[sKey]) states.statuses[sKey]._deleted = true;
      });
  }
}

/** Your recent posts, newest first, as plain statuses (deleted ones left out). */
export function recentOwnPosts(instance) {
  // Two accounts on one server share the list.
  const me = getCurrentAccount()?.info?.id;
  return pinned(instance)
    .filter(({ status }) => status.account.id === me)
    .map(({ id, status }) => {
      const live = states.statuses[`${instance}/${id}`];
      if (live) return live._deleted ? null : plainCopy(live);
      saveStatus(plainCopy(status), instance, {
        skipThreading: true,
        sync: true,
      });
      return status;
    })
    .filter(Boolean);
}
