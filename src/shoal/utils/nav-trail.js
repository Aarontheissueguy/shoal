// Shoal: where you came from, read from the browser's own history (the Navigation API, which
// Phanpy's status page uses too). Headers use it for a real Back button, and closing a post
// goes *back* to the page it was opened from instead of adding another entry (which made ×
// and Back loop between a post and a profile). Browsers without it get Phanpy's prevLocation.
import states from '../../utils/states';

const nav = window.navigation?.currentEntry ? window.navigation : null;
const POST_PATH = /\/s\/|^\/groups\/[^/]+\/post\//;
export const GROUP_POST_PATH = '/groups/:handle/post/:server/:id';

const isPostPath = (path) => POST_PATH.test(path.split('?')[0]);

function pathOf(entry) {
  const url = entry?.url && URL.parse(entry.url);
  if (!url || url.pathname !== window.location.pathname) return null;
  return url.hash.slice(1) || '/';
}

/** The entries behind the current page, newest first. */
function behind() {
  if (!nav) {
    const { pathname, search } = states.prevLocation || {};
    return pathname ? [{ path: pathname + (search || '') }] : [];
  }
  const here = pathOf(nav.currentEntry);
  const entries = nav
    .entries()
    .slice(0, nav.currentEntry.index)
    .reverse()
    .map((entry) => ({ path: pathOf(entry), key: entry.key }));
  // An open picture has an entry of its own on top of its page (back-to-close.js).
  while (entries[0]?.path === here) entries.shift();
  return entries.filter((entry) => entry.path);
}

let revisiting = false;
nav?.addEventListener('currententrychange', ({ navigationType, from }) => {
  if (!navigationType || navigationType === 'replace') return; // still the same page
  if (pathOf(from) === pathOf(nav.currentEntry)) return; // a picture opened or closed
  revisiting = navigationType === 'traverse';
});

/** Did Back (or Forward) bring you to the current page? */
export const isRevisiting = () => revisiting;

/** The page right before this one, if it's in Shoal. */
export const previousPath = () => behind()[0]?.path || null;

const underlay = () => behind().find((entry) => !isPostPath(entry.path));

/** The page an open post lies over: the nearest one behind it that isn't a post. */
export const underlayPath = () => underlay()?.path || '/';

/** The same as a location, for the router; null if nothing is behind the post. */
export function underlayLocation() {
  const [pathname, query] = underlay()?.path.split('?') || [];
  return pathname ? { pathname, search: query ? `?${query}` : '' } : null;
}

/** Close an open post: back to the page it lies over. */
export function closePost() {
  const { key, path = '/' } = underlay() || {};
  if (key) nav.traverseTo(key).finished?.catch(() => {});
  else window.location.hash = path;
}

/** For the × and the area next to a post, which are links (so they can open in a new tab). */
export function onCloseClick(e) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  closePost();
}
