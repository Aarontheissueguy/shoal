// Shoal: Phanpy's timelines (profiles, hashtags, Following, lists...) start again from the top
// whenever you open another page. With Back they show the same posts, at the one you were at.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'react-router-dom';

import { saveStatus } from '../../utils/states';

import keepSpot, { TIMELINE_SPOTS } from './keep-spot';
import keepPages from './kept-pages';

// key -> { items, showMore, source, spot }. `source` is how the page that loaded them got them:
// it knows where to go on, a new one would start with the first posts again.
const keptLists = keepPages();

/** The posts themselves may have been cleaned up since (the timer in app.jsx). */
function keepStatuses(items, instance) {
  for (const item of items)
    for (const status of item.items || [item])
      saveStatus(status, instance, { override: false, skipThreading: true });
}

export default function useKeptList({ id, instance, view, refresh, off }) {
  const { pathname, search } = useLocation();
  const key = [pathname + search, id, instance, view, refresh].join(' ');
  const [back] = useState(() => {
    const kept = !off && keptLists.get(key);
    if (!kept || !(kept.spot?.y > 0)) return null; // at the top you want what's new
    keepStatuses(kept.items, instance);
    return kept;
  });
  const source = useRef(back?.source);
  const now = useRef({});
  now.current.key = key;

  return {
    back,
    fetchItems(firstLoad) {
      if (firstLoad) source.current = null;
      return (source.current || now.current.source).fetchItems(firstLoad);
    },
    checkForUpdates: () =>
      (source.current || now.current.source).checkForUpdates(),
    /** Called on every render with what the list shows. */
    track(scrollableRef, { items, showMore, ...pageSource }) {
      Object.assign(now.current, { items, showMore, source: pageSource });
      useLayoutEffect(() => {
        const el = scrollableRef.current;
        if (off || !el || el.closest('#columns')) return; // columns share one address
        let spot = back?.spot;
        const keeper = keepSpot(
          el,
          spot,
          (s) => {
            spot = s;
          },
          TIMELINE_SPOTS,
        );
        return () => {
          keeper.end();
          const { key, items, showMore } = now.current;
          if (!items.length) return;
          keptLists.keep(key, {
            items,
            showMore,
            source: source.current || now.current.source,
            spot,
          });
        };
      }, []);
    },
  };
}
