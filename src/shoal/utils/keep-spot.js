// Shoal: coming back to a page takes you to the post you were at, not to a number of pixels:
// posts that aren't on screen yet have no real height (content-visibility), and pictures load
// late, so the same number can be a different post.

/** How long to wait for that post to be there, and then to hold it while things load. */
const FIND_MS = 10_000;
const HOLD_MS = 4000;
const USER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/** What counts as a post: these on Shoal's own pages and in threads, others for Phanpy's. */
const SPOTS = { selector: '[data-spot]', idOf: (item) => item.dataset.spot };
export const TIMELINE_SPOTS = {
  selector: '.timeline > li',
  idOf: (li) => li.querySelector('[data-state-post-id]')?.dataset.statePostId,
};

/** Replies in a closed <details> have a position too, but nobody sees them. */
const isHidden = (item) => !!item.parentElement.closest('details:not([open])');

/** All with that id: a post can be in a list twice (pinned, or boosted as well). */
const withId = (el, { selector, idOf }, id) =>
  [...el.querySelectorAll(selector)].filter((item) => idOf(item) === id);

/**
 * { y, anchor, nth, off }: the post that starts closest to the top of `el`, and how far from it.
 * The closest, because things can still load between it and the top of the screen.
 */
function readSpot(el, spots) {
  const spot = { y: el.scrollTop };
  if (spot.y <= 0) return spot;
  const { top, bottom } = el.getBoundingClientRect();
  let closest;
  let past; // measuring what's inside an off-screen post would make the browser lay it out
  for (const item of el.querySelectorAll(spots.selector)) {
    if (past?.contains(item)) continue;
    const r = item.getBoundingClientRect();
    if (r.top > bottom) break;
    if (r.bottom < top) past = item;
    const off = r.top - top;
    if (!r.height || Math.abs(off) >= Math.abs(spot.off ?? Infinity)) continue;
    const id = spots.idOf(item);
    if (!id || isHidden(item)) continue;
    closest = item;
    spot.anchor = id;
    spot.off = off;
  }
  if (closest) spot.nth = withId(el, spots, spot.anchor).indexOf(closest);
  return spot;
}

/**
 * Goes to `spot` (as soon as its post is there; stops when you scroll yourself) and calls
 * `onSpot` with the new one whenever it changes. Returns { stop, restoring, end }: `stop` gives
 * up going there, `end` is for when the page closes.
 */
export default function keepSpot(el, spot, onSpot, spots = SPOTS) {
  let raf = 0;
  let reading = 0;
  let item = null;
  let until = Date.now() + FIND_MS;
  let going = spot?.y > 0;

  // The decks scroll smoothly by default, which would be a visible ride.
  const jump = (top) => el.scrollTo({ top, behavior: 'instant' });
  const stop = () => {
    going = false;
    cancelAnimationFrame(raf);
  };
  const go = () => {
    if (!going) return;
    if (spot.anchor === undefined) {
      if (el.scrollHeight - el.clientHeight >= spot.y) jump(spot.y);
    } else {
      if (!item?.isConnected) {
        const same = withId(el, spots, spot.anchor);
        const found = same[spot.nth] || same[0];
        if (found && !item) until = Date.now() + HOLD_MS;
        item = found;
      }
      if (item) {
        const top = el.getBoundingClientRect().top;
        const away = item.getBoundingClientRect().top - top - spot.off;
        if (Math.abs(away) > 1) jump(el.scrollTop + away);
      }
    }
    if (Date.now() < until) raf = requestAnimationFrame(go);
    else stop();
  };
  go();

  const read = () => {
    if (!going && el.isConnected && el.clientHeight)
      onSpot(readSpot(el, spots));
  };
  const onScroll = () => {
    if (going || reading) return;
    reading = requestAnimationFrame(() => {
      reading = 0;
      read();
    });
  };
  const onUser = () => {
    stop();
    read(); // things may have moved since the last scroll
  };
  el.addEventListener('scroll', onScroll, { passive: true });
  for (const name of USER_EVENTS)
    el.addEventListener(name, onUser, { passive: true, capture: true });
  return {
    stop,
    restoring: () => going,
    end() {
      stop();
      cancelAnimationFrame(reading);
      el.removeEventListener('scroll', onScroll);
      for (const name of USER_EVENTS)
        el.removeEventListener(name, onUser, { capture: true });
    },
  };
}
