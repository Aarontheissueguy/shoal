// Shoal: posts you just published show at the top of your feeds for a while, so you can
// see they went out. For You normally leaves your own posts out; Home reloads.
import states, { saveStatus } from '../../utils/states';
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
