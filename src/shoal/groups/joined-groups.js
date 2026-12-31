// Shoal: the groups you joined, from your Mastodon account.
//
// A join is a Mastodon follow of the group. Lemmy confirms follows asynchronously, so a
// fresh join can sit as a follow *request* for a while; those don't show in the following
// list yet. Joins made here are therefore remembered on the device and checked against the
// server's relationship until confirmed. Everything is kept per Mastodon account.
import { t } from '@lingui/core/macro';
import { isGroupAccount, MastoClient, parseGroup } from '@shoal/engine';

import { api } from '../../utils/api';
import store from '../../utils/store';
import { getCurrentAccount } from '../../utils/store-utils';

import {
  canKeepOutOfHome,
  checkGroupsList,
  forgetGroup,
  groupsList,
  keepOutOfHome,
  whoAmI,
} from './groups-list';
import { reader } from './lemmy';

const JOINED_TTL = 15 * 60_000;

const joinedKey = () => `shoal-joined-communities:${whoAmI()}`;
const metaKey = () => `${joinedKey()}:meta`;
const localJoinsKey = () => `shoal-local-joins:${whoAmI()}`;

/** handle -> { id, at, localOnly }: joins made here. */
const localJoins = () => store.local.getJSON(localJoinsKey()) || {};

let joined = null; // { who, at, set, pending, localOnly } (sets of handles)
const mine = () => (joined?.who === whoAmI() ? joined : null);
function setMine({ at = Date.now(), set, pending = [], localOnly = [] }) {
  joined = {
    who: whoAmI(),
    at,
    set,
    pending: new Set(pending),
    localOnly: new Set(localOnly),
  };
}

/** Last known joined groups (instant, from this device), or null. */
export function joinedCached() {
  if (mine()) return joined.set;
  const saved = store.local.getJSON(joinedKey());
  const local = Object.keys(localJoins());
  if (!saved && !local.length) return null;
  return new Set([...(saved || []), ...local]);
}

/** 'joined' | 'pending' | 'local' | null for a group (from the last refresh). */
export function joinState(handle) {
  const h = String(handle).toLowerCase();
  const known = mine();
  const local = localJoins()[h];
  if (local?.localOnly || known?.localOnly.has(h)) return 'local';
  if (known?.pending.has(h)) return 'pending';
  if (known?.set.has(h)) return 'joined';
  if (known) return local ? 'pending' : null;
  // Not refreshed yet since the app started: what the last refresh said.
  if (store.local.getJSON(metaKey())?.pending?.includes(h)) return 'pending';
  return joinedCached()?.has(h) ? 'joined' : null;
}

/** The accounts you follow that are groups (read the way the For You profile does). */
async function followedGroups() {
  const { instance } = api();
  const account = getCurrentAccount();
  const client = new MastoClient({
    instance,
    accessToken: account?.accessToken,
  });
  const list = await client.paginate(
    `/api/v1/accounts/${account?.info?.id}/following`,
    { limit: 80 },
    1200,
  );
  return list.filter(isGroupAccount).map(({ id, acct }) => {
    const a = acct.toLowerCase();
    return { id, handle: a.includes('@') ? a : `${a}@${instance}` };
  });
}

let reading = null; // { who, result }: several parts of a page ask at the same time
/** Groups you follow from Mastodon, including joins still pending. */
export function joinedGroups(force = false) {
  const who = whoAmI();
  if (!force && reading?.who === who) return reading.result;
  const mineNow = { who, result: readJoined(force) };
  reading = mineNow;
  const done = () => {
    if (reading === mineNow) reading = null;
  };
  mineNow.result.then(done, done);
  return mineNow.result;
}
async function readJoined(force) {
  const listKnown = !canKeepOutOfHome() || !!groupsList();
  const fresh = (at) => !force && listKnown && Date.now() - at < JOINED_TTL;
  if (mine() && fresh(joined.at)) return joined.set;
  // Reading the following list costs up to 15 requests: reuse a recent one across reloads.
  const meta = store.local.getJSON(metaKey());
  if (!mine() && meta && fresh(meta.at)) {
    setMine({ ...meta, set: joinedCached() || new Set() });
    return joined.set;
  }
  const { masto, authenticated } = api();
  if (!authenticated) return new Set();

  const set = new Set();
  const pending = new Set();
  const handleOf = new Map(); // the ids of the accounts you follow
  let listOk = false;
  try {
    const followed = await followedGroups();
    for (const { id, handle } of followed) {
      set.add(handle);
      handleOf.set(id, handle);
    }
    listOk = true;
    checkGroupsList(followed.map(({ id }) => id)).catch((e) => {
      console.warn('Groups list', e);
    });
  } catch (e) {
    console.warn('joined communities', e);
  }
  const local = localJoins();
  // Joins from before Shoal compared names could belong to a similarly named group your
  // server found instead. Your server can't follow the one you meant, so that's what they say now.
  for (const [h, join] of Object.entries(local)) {
    const other = join.id && !set.has(h) && handleOf.get(join.id);
    if (other && other !== h) local[h] = { ...join, id: null, localOnly: true };
  }
  const localOnly = Object.keys(local).filter(
    (h) => local[h].localOnly && !set.has(h),
  );
  for (const h of localOnly) set.add(h);
  // Joins made here that the following list doesn't show (yet): ask the server.
  const unknown = Object.keys(local).filter((h) => !set.has(h) && local[h].id);
  if (unknown.length) {
    let rels = [];
    try {
      rels = await masto.v1.accounts.relationships.fetch({
        id: unknown.map((h) => local[h].id),
      });
    } catch (e) {}
    for (const h of unknown) {
      const rel = rels.find((r) => r.id === local[h].id);
      if (rel && !rel.following && !rel.requested && listOk) {
        delete local[h]; // unfollowed elsewhere
        continue;
      }
      set.add(h); // also if it couldn't be checked: keep it for now
      if (rel?.requested) pending.add(h);
    }
  }
  store.local.setJSON(localJoinsKey(), local);
  // If the list couldn't be read, keep what we knew instead of showing nothing.
  if (!listOk) {
    for (const h of store.local.getJSON(joinedKey()) || []) set.add(h);
  }
  setMine({ set, pending, localOnly });
  store.local.setJSON(joinedKey(), [...set]);
  if (listOk) {
    store.local.setJSON(metaKey(), {
      at: joined.at,
      pending: [...pending],
      localOnly,
    });
  }
  return set;
}

/** Read the list again from your server (part of a full reload). */
export function reloadJoined() {
  store.local.del(metaKey());
  return joinedGroups(true);
}

const groupAccounts = new Map(); // `${instance}|${handle}` -> account
/**
 * Look a group up on your server: { account, person, failed }. By its address
 * (https://host/c/name) first: on Lemmy a *user* can have the same name, and Mastodon knows
 * only one account per name (`person`: it's the user). The name has to match, because the
 * search also returns similar ones.
 */
async function lookUpGroup(handle) {
  const { masto, instance } = api();
  const key = `${instance}|${handle}`;
  if (groupAccounts.has(key)) return { account: groupAccounts.get(key) };
  const g = parseGroup(handle);
  if (!g) throw new Error(t`!${handle} isn’t a group address.`);
  const info = await reader.community(handle).catch(() => null);
  const addresses = new Set(
    [
      info?.apId,
      `https://${g.host}/c/${g.name}`,
      `https://${g.host}/m/${g.name}`,
      `@${handle}`,
    ].filter(Boolean),
  );
  const wanted = handle.replace(/^[!@]/, '').toLowerCase();
  const sameName = ({ acct }) =>
    (acct.includes('@') ? acct : `${acct}@${instance}`).toLowerCase() ===
    wanted;
  let person = false;
  let failed = false;
  for (const q of addresses) {
    try {
      const res = await masto.v2.search.list({
        q,
        type: 'accounts',
        resolve: true,
        limit: 5,
      });
      const found = res?.accounts?.filter(sameName) || [];
      const account = found.find((a) => isGroupAccount(a));
      if (account) {
        groupAccounts.set(key, account);
        return { account };
      }
      if (found.length) person = true;
    } catch (e) {
      failed = true;
    }
  }
  return { account: null, person, failed };
}

/** The group's account on your server, or null if your server can't reach it. */
const findGroupAccount = async (handle) => (await lookUpGroup(handle)).account;

/**
 * Would a post that mentions this group get there? 'yes' | 'person' (your server knows
 * only a person with that name) | 'no' | 'unknown' (your server didn't answer).
 */
export async function canPostTo(handle) {
  const state = joinState(handle);
  if (state === 'joined') return 'yes'; // your server follows it
  try {
    const { account, person, failed } = await lookUpGroup(handle);
    if (account) return 'yes';
    if (person) return 'person';
    return failed && state !== 'local' ? 'unknown' : 'no';
  } catch (e) {
    return 'unknown';
  }
}

/** Join (follow) or leave a group. Returns 'joined' | 'pending' | 'local' | null. */
export async function setJoined(handle, join) {
  const { masto } = api();
  const h = handle.toLowerCase();
  const here = localJoins()[h];
  const account =
    !join && here?.localOnly ? null : await findGroupAccount(handle);
  if (!join && !account && !here) {
    throw new Error(t`Your server can’t reach !${handle}`);
  }
  let state = null;
  if (join && account) {
    const rel = await masto.v1.accounts.$select(account.id).follow();
    state = rel?.following ? 'joined' : 'pending';
    await keepOutOfHome([account.id]);
  } else if (join) {
    // Your server can't follow it: keep it in Shoal (For You and Groups) anyway.
    state = 'local';
  } else if (account) {
    await masto.v1.accounts.$select(account.id).unfollow();
    forgetGroup(account.id);
  }
  const local = localJoins();
  if (join) {
    local[h] = {
      id: account?.id || null,
      localOnly: !account,
      at: Date.now(),
    };
  } else {
    delete local[h];
  }
  store.local.setJSON(localJoinsKey(), local);
  await joinedGroups();
  for (const s of [joined.set, joined.pending, joined.localOnly]) s.delete(h);
  if (join) {
    joined.set.add(h);
    if (state === 'pending') joined.pending.add(h);
    if (state === 'local') joined.localOnly.add(h);
  }
  store.local.setJSON(joinedKey(), [...joined.set]);
  // Let For You know: joined groups mix into feeds that use the groups source.
  window.dispatchEvent(
    new CustomEvent('shoal-joined', { detail: { handle: h, join } }),
  );
  return state;
}
