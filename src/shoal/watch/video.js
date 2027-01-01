// Shoal Watch: what's in a video's post, and finding that post on your own server.
import { LoopsReader, normAcct } from '@shoal/engine';

import { api, getPreferences } from '../../utils/api';
import { resolveAccountOnHome, resolveOnHome } from '../utils/home-server';

export const videoOf = (s) =>
  (s.mediaAttachments || []).find(
    (m) => m.type === 'video' || m.type === 'gifv',
  );
export const isLoops = (c) => c.sources.has('loops') || !!c.status._loops;
export const sourceLabel = (c) =>
  isLoops(c)
    ? `Loops · ${c.status._loops?.host || c.instance}`
    : `Mastodon · ${c.instance}`;
/** Waits for a tap, unless your server's preferences say to show such posts right away. */
export function needsReveal(s) {
  const prefs = getPreferences();
  if (s.spoilerText) return !prefs['reading:expand:spoilers'];
  return (
    !!s.sensitive && prefs['reading:expand:media']?.toLowerCase() !== 'show_all'
  );
}
/** user@server for the video's author (local accounts come without the server). */
export const authorOf = (c) => normAcct(c.status.account.acct, c.instance);

// Your server has to look a remote video or account up before it can like or follow it,
// which can take seconds (it fetches it from Loops). Watch does that lookup in the
// background while you watch, so a tap only has to do the like itself. Buttons show the
// server's real answer: they change only once the like, boost or follow happened.

export const uriOf = (c) => c.status.uri || c.status.url;
/** The id of this video's post on your own server, if it already is one (no lookup needed). */
export function localId(c) {
  const { instance } = api();
  return c.instance === instance && !c.status._loops ? c.status.id : c.localId;
}
export const homeIdOf = async (c) =>
  localId(c) || (await resolveOnHome(uriOf(c))).id;
/** Look the video (and its author) up on your server ahead of a tap. */
export function prepareInteractions(r) {
  const c = r.candidate;
  homeIdOf(c).catch(() => {});
  if (!r.inNetwork) resolveAccountOnHome(authorOf(c)).catch(() => {});
}

/** The playable file of a video (Loops search results get theirs when they're about to play). */
const lazyReaders = new Map();
export async function srcOf(s) {
  const v = videoOf(s);
  if (!v) return null;
  if (v.url) return v.url;
  const l = s._loops;
  if (!l?.lazy) return null;
  let r = lazyReaders.get(l.host);
  if (!r) lazyReaders.set(l.host, (r = new LoopsReader(l.host)));
  const full = await r.video(l.id).catch(() => null);
  const fv = full && videoOf(full);
  if (fv?.url) {
    v.url = fv.url;
    v.previewUrl = v.previewUrl || fv.previewUrl;
  }
  return v.url || null;
}
