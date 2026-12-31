// Shoal: the people in groups. Most have no Mastodon account, so they are shown as one.
import { api } from '../../utils/api';
import states from '../../utils/states';

import { personPath } from './lemmy';

/** Mastodon's own placeholder picture for people without one (as in normal threads). */
export function missingAvatar() {
  const { instance } = api();
  return instance ? `https://${instance}/avatars/original/missing.png` : '';
}

/** Lemmy avatars that fail to load fall back to the placeholder (after Phanpy's own
 * retry without CORS, which comes first). */
export function avatarFallback(e) {
  const img = e.target;
  if (
    img?.tagName !== 'IMG' ||
    !img.closest('.avatar') ||
    img.crossOrigin ||
    img.dataset.fallback
  )
    return;
  img.dataset.fallback = '1';
  img.src = missingAvatar();
}

/**
 * Open a person from a group thread. Lemmy, PieFed and Mbin users (…/u/name) get their
 * group profile (posts and comments); anyone else, e.g. a Mastodon user who replied,
 * opens in the normal profile window, like everywhere else in the app.
 */
const isLemmyPerson = (p) => /\/u\/[^/]+\/?$/i.test(p.apId || '');

export function openPerson(p) {
  if (isLemmyPerson(p)) location.hash = `#${personPath(p.handle)}`;
  else states.showAccount = p.handle;
}

/** A Lemmy person as a Mastodon-style account (for Phanpy's name component). */
export const asAccount = (p) => ({
  id: p.handle,
  acct: p.handle,
  username: p.name,
  displayName: p.displayName,
  url: p.apId,
  avatar: p.avatar || missingAvatar(),
  avatarStatic: p.avatar || missingAvatar(),
  emojis: [],
  bot: p.bot,
});
