// Shoal: Back (the button, or the swipe on phones) closes an opened picture, sheet or window
// instead of leaving the page under it. While one is open, an extra history entry for the same
// page sits on top; closing it any other way takes that entry away again. Part of <Modal>.
import { useEffect, useRef } from 'preact/hooks';

const open = []; // { id, close }
const overlayAt = () => window.history.state?.shoalOverlay;

window.addEventListener('popstate', () => {
  const id = overlayAt();
  while (open.length && open.at(-1).id !== id) open.pop().close();
  // An entry whose window is long closed (it was left by a link, or by Forward)
  if (id && !open.length) window.history.back();
});
// Reloaded with one open: it is gone now.
if (overlayAt()) window.history.back();

export default function BackToClose({ onClose }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const id = `${Date.now()}-${Math.random()}`;
    open.push({ id, close: () => closeRef.current?.() });
    // The same address: nav-trail.js knows it isn't a new page.
    window.history.pushState({ ...window.history.state, shoalOverlay: id }, '');
    return () => {
      const i = open.findIndex((o) => o.id === id);
      if (i === -1) return; // closed by Back
      open.splice(i, 1);
      // Later: a link in a sheet closes it and then opens its own page.
      setTimeout(() => {
        if (overlayAt() === id) window.history.back();
      });
    };
  }, []);
  return null;
}
