import { t } from '@lingui/core/macro';
// Shoal: groups stay out of Home with a list on your Mastodon account ("Groups") that hides
// its members' posts from Home. Your server does the hiding, so it works in every app.
// Groups you join from Shoal go into it by themselves; groups you already followed only when
// you ask for it (moveGroupsOutOfHome).
import { useEffect, useState } from 'preact/hooks';

import { api } from '../../utils/api';
import { addListStore } from '../../utils/lists';
import store from '../../utils/store';
import { getCurrentAccount } from '../../utils/store-utils';
import supports, { supportsVersion } from '../../utils/supports';

const TITLE = 'Groups';
const CHANGED = 'shoal-groups-list';

/** The signed-in account, for what's remembered per account. */
export const whoAmI = () =>
  `${getCurrentAccount()?.info?.id || 'anon'}@${api().instance}`;
const key = () => `shoal-groups-list:${whoAmI()}`;

/** Whether your server has lists that hide posts from Home (Mastodon 4.2, GoToSocial 0.17). */
export const canKeepOutOfHome = () =>
  supports('@mastodon/list-exclusive') ||
  supports('@gotosocial/list-exclusive');

/** What Mastodon calls lists since version 5. */
export const listWord = () =>
  supportsVersion('mastodon', '>=5') ? t`feed` : t`list`;

/**
 * As last seen: { id, title, exclusive, outside } (`outside`: ids of the groups you follow
 * that aren't in the list), or null if it was never checked. No id: there's no list yet.
 */
export const groupsList = () => store.local.getJSON(key());
export const groupsListId = () => groupsList()?.id;
function remember(list, outside) {
  const { id, title, exclusive } = list || {};
  store.local.setJSON(key(), { id, title, exclusive, outside });
  window.dispatchEvent(new Event(CHANGED));
}

export function useGroupsList() {
  const [list, setList] = useState(groupsList);
  useEffect(() => {
    const update = () => setList(groupsList());
    window.addEventListener(CHANGED, update);
    return () => window.removeEventListener(CHANGED, update);
  }, []);
  return list;
}

/** The list on your server: the one used before (also if renamed), or one that fits. */
async function findList() {
  const lists = await api().masto.v1.lists.list();
  const id = groupsListId();
  return (
    lists.find((l) => l.id === id) ||
    lists.find((l) => l.title === TITLE && l.exclusive)
  );
}
async function memberIds(list) {
  if (!list) return new Set();
  const { masto } = api();
  const accounts = await masto.v1.lists
    .$select(list.id)
    .accounts.list({ limit: 0 }); // 0: all of them
  return new Set(accounts.map((a) => a.id));
}

/** One change at a time, so two quick joins can't both make a list. */
let queue = Promise.resolve();
const inTurn =
  (fn) =>
  (...args) => {
    const result = queue.then(() => fn(...args));
    queue = result.catch(() => {});
    return result;
  };

/** Compare the list with the groups you follow (ids of their accounts). */
export const checkGroupsList = inTurn(async (groupIds) => {
  if (!canKeepOutOfHome()) return;
  const list = await findList();
  const members = await memberIds(list);
  remember(
    list,
    groupIds.filter((id) => !members.has(id)),
  );
});

/** Put groups in the list, which is made if there is none. Resolves to those that failed. */
export const keepOutOfHome = inTurn(async (groupIds) => {
  if (!canKeepOutOfHome() || !groupIds.length) return [];
  const { masto } = api();
  const others = (groupsList()?.outside || []).filter(
    (id) => !groupIds.includes(id),
  );
  let list;
  let missing = groupIds;
  try {
    list = await findList();
    if (!list) {
      list = await masto.v1.lists.create({ title: TITLE, exclusive: true });
      addListStore(list);
    }
    const members = await memberIds(list);
    missing = groupIds.filter((id) => !members.has(id));
    const add = (accountIds) =>
      masto.v1.lists.$select(list.id).accounts.create({ accountIds });
    if (missing.length) {
      try {
        await add(missing);
        missing = [];
      } catch (e) {
        // Your server takes all or none: one that can't be added must not stop the others.
        const failed = [];
        for (const id of missing) await add([id]).catch(() => failed.push(id));
        missing = failed;
      }
    }
  } catch (e) {
    console.warn('Groups list', e);
  }
  remember(list || groupsList(), [...others, ...missing]);
  return missing;
});

/** You left a group: your server takes it out of the list with the follow. */
export function forgetGroup(groupId) {
  const list = groupsList();
  if (list?.outside)
    remember(
      list,
      list.outside.filter((id) => id !== groupId),
    );
}

/** Move the groups you already followed into the list. Resolves to how many it moved. */
export async function moveGroupsOutOfHome() {
  const ids = groupsList()?.outside || [];
  const failed = await keepOutOfHome(ids);
  if (ids.length && failed.length === ids.length)
    throw new Error(t`Your server didn’t accept the change. Try again later.`);
  return ids.length - failed.length;
}
