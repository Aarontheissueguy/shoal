// Shoal: opened posts you may come Back to stay in memory, so they show at once, as you left
// them. Opened anew they start fresh. For Mastodon threads (pages/status.jsx) and group posts.
import { isRevisiting } from './nav-trail';

const MAX_KEPT = 10;
const KEEP_MS = 30 * 60_000;

/** `onDrop(key)`: that page isn't kept any more. */
export default function keepPages(onDrop) {
  const kept = new Map(); // key -> { at, ...page }
  const drop = (key) => {
    kept.delete(key);
    onDrop?.(key);
  };
  return {
    drop,
    /** The page as it was, if Back brought you here and it isn't too old. */
    get(key) {
      const page = kept.get(key);
      if (page && isRevisiting() && Date.now() - page.at < KEEP_MS) return page;
      return null;
    },
    /** Remember what was loaded. */
    keep(key, page) {
      const before = kept.get(key);
      kept.delete(key);
      kept.set(key, { ...before, ...page, at: Date.now() });
      if (kept.size > MAX_KEPT) drop(kept.keys().next().value);
    },
    /** Note a change (scrolled, more shown), without making it any younger. */
    update(key, change) {
      const page = kept.get(key);
      if (page) Object.assign(page, change);
    },
  };
}
