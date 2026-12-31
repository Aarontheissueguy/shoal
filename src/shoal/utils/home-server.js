// Shoal: liking, boosting, replying to and following what was read from other servers
// (Lemmy, Loops, other Mastodon servers), through your Mastodon account. Your server has
// to know a post or account first, so it's looked up there by its address and remembered.
// Everything returns your server's real answer.
import { t } from '@lingui/core/macro';

import { api } from '../../utils/api';
import showCompose from '../../utils/show-compose';
import states, { saveStatus, statusKey } from '../../utils/states';

import { rememberGroup, withGroup } from './group-replies';

const MAX_REMEMBERED = 400;
const statuses = new Map(); // `${instance}|${uri}` -> status on your server
const accounts = new Map(); // `${instance}|${acct}` -> promise of the account

const keyOf = (address) => `${api().instance}|${address}`;
function rememberStatus(uri, status) {
  statuses.set(keyOf(uri), status);
  if (statuses.size > MAX_REMEMBERED) {
    statuses.delete(statuses.keys().next().value);
  }
}

/** Find a post on your server (it fetches the post if it doesn't have it yet). */
export async function resolveOnHome(uri) {
  const known = statuses.get(keyOf(uri));
  if (known) return known;
  const { masto, instance } = api();
  const res = await masto.v2.search.list({
    q: uri,
    type: 'statuses',
    resolve: true,
    limit: 1,
  });
  const status = res?.statuses?.[0];
  if (!status) {
    throw new Error(
      t`Your server couldn’t load this post yet. Try again in a moment.`,
    );
  }
  saveStatus(status, instance);
  rememberStatus(uri, status);
  return status;
}

/**
 * What your server already told us about a post from elsewhere, without asking it: your like,
 * boost and save, and the likes it knows of. Posts you saw in Home or For You count too.
 */
let index = { at: 0, instance: null, byUri: new Map() };
export function knownOnHome(uri) {
  const known = statuses.get(keyOf(uri));
  if (known) return known;
  const { instance } = api();
  if (Date.now() - index.at > 3000 || index.instance !== instance) {
    index = { at: Date.now(), instance, byUri: new Map() };
    for (const [key, s] of Object.entries(states.statuses)) {
      if (!s?.uri || (key.includes('/') && !key.startsWith(`${instance}/`)))
        continue;
      index.byUri.set(s.uri, s);
    }
  }
  return index.byUri.get(uri) || null;
}

/** Your server's answer to a like, boost or save: remembered, and shown wherever the post is. */
function rememberAnswer(uri, status, changes) {
  const next = { ...status, ...changes };
  if (uri) rememberStatus(uri, next);
  const shown = states.statuses[statusKey(status.id, api().instance)];
  if (shown) Object.assign(shown, changes);
}

/**
 * Like a post or take the like back (Lemmy counts a like as an upvote). `on` is what you want,
 * left out it toggles; `id` is the post's id on your server, if known.
 */
export async function setLiked(uri, { on, id } = {}) {
  const status = id ? { id } : await resolveOnHome(uri);
  const post = api().masto.v1.statuses.$select(status.id);
  const next =
    (on ?? !status.favourited)
      ? await post.favourite()
      : await post.unfavourite();
  rememberAnswer(id ? null : uri, status, {
    favourited: !!next.favourited,
    favouritesCount: next.favouritesCount,
  });
  return !!next.favourited;
}

/** Boost a post or take the boost back; same arguments as `setLiked`. */
export async function setBoosted(uri, { on, id } = {}) {
  const status = id ? { id } : await resolveOnHome(uri);
  const post = api().masto.v1.statuses.$select(status.id);
  const boosted = on ?? !status.reblogged;
  if (boosted) await post.reblog();
  else await post.unreblog();
  rememberAnswer(id ? null : uri, status, { reblogged: boosted });
  return boosted;
}

/** Save a post on your server (or take it back). */
export async function setBookmarked(uri, { on } = {}) {
  const status = await resolveOnHome(uri);
  const post = api().masto.v1.statuses.$select(status.id);
  const bookmarked = on ?? !status.bookmarked;
  if (bookmarked) await post.bookmark();
  else await post.unbookmark();
  rememberAnswer(uri, status, { bookmarked });
  return bookmarked;
}

/** `group`: the group (name@server) the post or comment is in, if any. */
export async function replyTo(uri, group) {
  const status = await resolveOnHome(uri);
  rememberGroup(status.uri, group);
  showCompose({ replyToStatus: withGroup(status, api().instance) });
}

/** Open a post from elsewhere as a thread on your server. */
export async function openOnHome(uri) {
  const status = await resolveOnHome(uri);
  location.hash = `#/${api().instance}/s/${status.id}`;
}

/** Find an account (user@server) on your server. */
export function resolveAccountOnHome(acct) {
  const key = keyOf(acct);
  if (!accounts.has(key)) {
    const lookup = (async () => {
      const res = await api().masto.v2.search.list({
        q: acct,
        type: 'accounts',
        resolve: true,
        limit: 1,
      });
      const account = res?.accounts?.[0];
      if (!account) {
        throw new Error(t`Your server couldn’t find this account yet.`);
      }
      return account;
    })();
    accounts.set(key, lookup);
    lookup.catch(() => accounts.delete(key));
  }
  return accounts.get(key);
}

/** Follow an account by its id on your server. Returns 'following' or 'requested'. */
export async function followAccount(id) {
  const rel = await api().masto.v1.accounts.$select(id).follow();
  return rel?.following ? 'following' : 'requested';
}
