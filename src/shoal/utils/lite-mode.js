// Shoal: Lite mode, for slow phones and computers. Kept per device, not per account.
// `html.lite` turns off the visual effects (lite-mode.css); code that can do less asks isLite().
import './lite-mode.css';

import store from '../../utils/store';

const KEY = 'shoal-lite';
let on = store.local.get(KEY) === '1';

export const isLite = () => on;

function apply() {
  document.documentElement.classList.toggle('lite', on);
  // Everything that uses view transitions checks for the function first.
  if (on) document.startViewTransition = undefined;
  else delete document.startViewTransition;
}

export function setLite(value) {
  on = !!value;
  if (on) store.local.set(KEY, '1');
  else store.local.del(KEY);
  apply();
}

apply();
