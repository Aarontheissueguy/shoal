// Shoal: Back to a post builds the page under it again. On phones the post covers that page,
// so the post shows first and the page under it follows a moment later.
import { useEffect, useRef, useState } from 'preact/hooks';

const DELAY_MS = 800;
const pathOf = ({ pathname, search }) => pathname + (search || '');

/**
 * Should the page under an open post wait? `location`: the current page, `under`: the page
 * under the open post, or null if no post is open (or nothing is under it).
 */
export default function useLateUnderlay(location, under) {
  const path = under ? pathOf(under) : null;
  const [builtFor, setBuiltFor] = useState(null);
  const shown = useRef(null); // the page that is on screen or under the post
  const waiting =
    !!path &&
    path !== shown.current &&
    path !== builtFor &&
    window.matchMedia('(max-width: 40em)').matches;
  useEffect(() => {
    if (waiting) {
      const timer = setTimeout(() => setBuiltFor(path), DELAY_MS);
      return () => clearTimeout(timer);
    }
    shown.current = path || pathOf(location);
    if (!path) {
      setBuiltFor(null);
      return;
    }
    if (path !== builtFor) return;
    // The post couldn't switch off a page that wasn't there yet.
    const decks = [
      ...document.querySelectorAll('.deck-container:not([inert])'),
    ];
    decks.forEach((deck) => deck.setAttribute('inert', ''));
    return () => decks.forEach((deck) => deck.removeAttribute('inert'));
  }, [waiting, path, builtFor, pathOf(location)]);
  return waiting;
}
