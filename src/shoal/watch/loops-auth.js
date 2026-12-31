// Shoal: optional Loops login, read-only. The token is used only to read more videos for
// Watch (Loops' own For You, the creators you follow there, longer hashtag feeds). Liking,
// boosting, replying and following always go through your Mastodon account.
//
// Standard OAuth 2 (Laravel Passport) like Mastodon: register the app, sign in on the Loops
// server (popup, or a full redirect where popups don't work), exchange the code for a token.
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'preact/hooks';

import { openAuthPopup } from '../../utils/auth-popup';
import showToast from '../../utils/show-toast';
import store from '../../utils/store';
import { errorText } from '../utils/utils';

const AUTH_KEY = 'shoal-loops-auth';
const APPS_KEY = 'shoal-loops-apps';
const PENDING_KEY = 'shoal-loops-pending';
const SCOPES = 'user:read video:read';

const readAll = (key) => store.local.getJSON(key) || {};

/** Where to return after a sign-in by redirect: only a route inside the app. */
const safeBack = (hash) =>
  /^#\/[\w\-/%.?=&]*$/.test(hash || '') ? hash : '#/watch';

const redirectUri = () =>
  `${location.origin}${location.pathname}?loops-callback=1`;

function postJSON(host, path, body) {
  return fetch(`https://${host}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
}

/** The Loops login for a server, if any: { host, token, username, at }. */
export function loopsLogin(host) {
  return readAll(AUTH_KEY)[host] || null;
}

/** The login for a server, kept up to date. */
export function useLoopsLogin(host) {
  const [login, setLogin] = useState(() => loopsLogin(host));
  useEffect(() => {
    const update = () => setLogin(loopsLogin(host));
    update();
    window.addEventListener('shoal-loops-login', update);
    return () => window.removeEventListener('shoal-loops-login', update);
  }, [host]);
  return login;
}

function saveLogin(host, value) {
  const all = readAll(AUTH_KEY);
  if (value) all[host] = value;
  else delete all[host];
  store.local.setJSON(AUTH_KEY, all);
  window.dispatchEvent(new Event('shoal-loops-login'));
}

async function appFor(host) {
  const apps = readAll(APPS_KEY);
  const key = `${host}|${redirectUri()}`;
  if (apps[key]?.clientId) return apps[key];
  const res = await postJSON(host, '/api/v1/apps', {
    client_name: 'Shoal',
    redirect_uris: [redirectUri()],
    scopes: SCOPES,
    website: location.origin,
  });
  if (!res.ok)
    throw new Error(
      t`${host} didn’t accept the app registration (${res.status}).`,
    );
  const j = await res.json();
  apps[key] = { clientId: j.client_id, clientSecret: j.client_secret };
  store.local.setJSON(APPS_KEY, apps);
  return apps[key];
}

/** Sign in to Loops, and say how it went. */
export async function signInToLoops(host) {
  try {
    showSignedIn(await startLoopsLogin(host));
  } catch (e) {
    showToast(errorText(e));
  }
}

const showSignedIn = ({ username }) =>
  showToast(
    username
      ? t`Signed in to Loops as @${username}. Watch will now read more videos.`
      : t`Signed in to Loops. Watch will now read more videos.`,
  );

/** Start signing in (popup where possible, otherwise this page goes there and comes back). */
async function startLoopsLogin(host) {
  const app = await appFor(host);
  // Unguessable, so a sign-in someone else started can't be slipped in here.
  const state = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  store.local.setJSON(PENDING_KEY, {
    host,
    state,
    at: Date.now(),
    back: safeBack(location.hash),
  });
  const url = `https://${host}/oauth/authorize?${new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES,
    state,
  })}`;
  // Phanpy's sign-in popup. If the browser blocks it, this page goes there and comes back.
  const popup = openAuthPopup(url);
  if (!popup) {
    location.href = url;
    return new Promise(() => {});
  }
  return new Promise((resolve, reject) => {
    const onMessage = async (e) => {
      // Only the sign-in window we opened, on our own page, may answer.
      if (
        e.origin !== location.origin ||
        e.source !== popup ||
        e.data?.type !== 'loops-oauth-callback'
      )
        return;
      cleanup();
      if (e.data.error || !e.data.code) {
        store.local.del(PENDING_KEY);
        reject(
          new Error(
            e.data.error === 'access_denied'
              ? t`Loops sign-in was cancelled.`
              : t`Loops sign-in failed (${e.data.error || '?'}).`,
          ),
        );
        return;
      }
      try {
        resolve(await finishLoopsLogin(e.data.code, e.data.state));
      } catch (err) {
        reject(err);
      }
    };
    const timer = setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error(t`Sign-in window closed.`));
      }
    }, 700);
    function cleanup() {
      clearInterval(timer);
      window.removeEventListener('message', onMessage);
    }
    window.addEventListener('message', onMessage);
  });
}

/** Exchange the code from the Loops server for a read-only token. */
async function finishLoopsLogin(code, state) {
  const pending = store.local.getJSON(PENDING_KEY);
  if (!pending || !state || pending.state !== state)
    throw new Error(t`That Loops sign-in didn’t start here. Please try again.`);
  store.local.del(PENDING_KEY);
  // A sign-in left unfinished for long is stale.
  if (Date.now() - (pending.at || 0) > 30 * 60_000)
    throw new Error(t`That Loops sign-in took too long. Please try again.`);
  const { host } = pending;
  const app = await appFor(host);
  const res = await postJSON(host, '/oauth/token', {
    grant_type: 'authorization_code',
    client_id: app.clientId,
    client_secret: app.clientSecret,
    redirect_uri: redirectUri(),
    code,
  });
  if (!res.ok)
    throw new Error(t`${host} didn’t accept the sign-in (${res.status}).`);
  const tok = await res.json();
  let username = '';
  try {
    const me = await fetch(`https://${host}/api/v1/account/info/self`, {
      headers: {
        Authorization: `Bearer ${tok.access_token}`,
        Accept: 'application/json',
      },
    }).then((r) => r.json());
    username = me?.data?.username || me?.username || '';
  } catch (e) {}
  const login = { host, token: tok.access_token, username, at: Date.now() };
  saveLogin(host, login);
  return login;
}

/** Forget the Loops login (and ask the server to revoke the token). */
export function loopsLogout(host) {
  const login = loopsLogin(host);
  saveLogin(host, null);
  if (login?.token) {
    const app = readAll(APPS_KEY)[`${host}|${redirectUri()}`];
    postJSON(host, '/oauth/revoke', {
      token: login.token,
      client_id: app?.clientId,
      client_secret: app?.clientSecret,
    }).catch(() => {});
  }
}

/**
 * Called once at startup, before the app reads ?code= as a Mastodon sign-in: a Loops
 * sign-in coming back. In the sign-in popup, which closes itself, or in the app's window.
 */
export function handleLoopsCallback() {
  const params = new URLSearchParams(location.search);
  if (!params.has('loops-callback')) return;
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  // Signed in from a popup: hand the code to the window that opened it.
  if (window.name === 'auth-popup' && window.opener && !window.opener.closed) {
    try {
      window.opener.postMessage(
        { type: 'loops-oauth-callback', code, state, error },
        location.origin,
      );
    } catch (e) {}
    history.replaceState({}, '', location.pathname); // not a Mastodon sign-in
    setTimeout(() => window.close(), 100);
    return;
  }
  // Came back after a full redirect: finish here, then return to where we were.
  const pending = store.local.getJSON(PENDING_KEY);
  history.replaceState(
    {},
    '',
    `${location.pathname}${safeBack(pending?.back)}`,
  );
  if (code) {
    finishLoopsLogin(code, state).then(showSignedIn, (e) =>
      showToast(errorText(e)),
    );
  } else if (error) showToast(t`Loops sign-in was cancelled.`);
}
