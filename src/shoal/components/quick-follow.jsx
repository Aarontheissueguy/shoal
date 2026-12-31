import './quick-follow.css';

import { Trans, useLingui } from '@lingui/react/macro';
import { isGroupAccount, normAcct } from '@shoal/engine';
// Shoal: small Follow buttons next to authors you don't follow yet, in timelines and Watch.
// Who you follow comes from the For You profile (already loaded, no extra requests).
import { useEffect, useState } from 'preact/hooks';
import { proxy, useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Loader from '../../components/loader';
import { api } from '../../utils/api';
import showToast from '../../utils/show-toast';
import { getEngine } from '../foryou/store';
import { followAccount, resolveAccountOnHome } from '../utils/home-server';
import { errorText } from '../utils/utils';

/** People followed here since the app started: user@server -> 'following' | 'requested'. */
const followed = proxy({});

/** `id` is the account's id on your server; without it, it's looked up when you follow. */
function useFollow({ acct, id, engine }) {
  const { t } = useLingui();
  const state = useSnapshot(followed)[acct];
  const [busy, setBusy] = useState(false);
  async function follow(e) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    try {
      const next = await followAccount(
        id || (await resolveAccountOnHome(acct)).id,
      );
      if (next === 'following') engine.profile?.following.add(acct);
      followed[acct] = next;
      showToast(
        next === 'following'
          ? t`Following @${acct}`
          : t`Follow request sent to @${acct}`,
      );
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return { state, busy, follow };
}

/** Only microblog accounts: following a Lemmy user or a group here is no use. */
const isMicroblog = ({ url, ...account }) =>
  !isGroupAccount({ url, ...account }) &&
  (!url || /\/@[^/]+\/?$|\/users\//.test(url));

/** In a post's name row. */
export function QuickFollow({ account }) {
  const { t } = useLingui();
  const { authenticated, instance } = api();
  const engine = authenticated ? getEngine({ instance }) : null;
  const acct = normAcct(account?.acct, instance);
  const { state, busy, follow } = useFollow({ acct, id: account?.id, engine });
  const [, setLoaded] = useState(false);
  useEffect(() => {
    if (engine && !engine.profile) engine._loaded.then(() => setLoaded(true));
  }, [engine]);

  const profile = engine?.profile;
  if (!profile?.following.size) return null; // not known (yet)
  if (!account?.id || account.moved || !isMicroblog(account)) return null;
  if (acct === profile.acct || profile.following.has(acct)) return null;
  if (state === 'following') return null;

  const requested = state === 'requested';
  return (
    <button
      type="button"
      class={`quick-follow ${requested ? 'requested' : ''}`}
      disabled={busy || requested}
      onClick={follow}
      title={requested ? t`Follow requested` : t`Follow @${account.acct}`}
    >
      {requested ? (
        t`Requested`
      ) : (
        <>
          <span class="quick-follow-plus" aria-hidden="true">
            +
          </span>
          <Trans>Follow</Trans>
        </>
      )}
    </button>
  );
}

/** Next to a video's author. */
export function WatchFollow({ acct, engine }) {
  const { t } = useLingui();
  const { state, busy, follow } = useFollow({ acct, engine });
  if (state) {
    return (
      <span class="watch-followed">
        <Icon icon={state === 'following' ? 'check-circle' : 'time'} size="s" />{' '}
        {state === 'following' ? t`Following` : t`Requested`}
      </span>
    );
  }
  return (
    <button type="button" class="watch-follow" disabled={busy} onClick={follow}>
      {busy ? <Loader abrupt /> : <Icon icon="plus" size="s" />}{' '}
      <Trans>Follow</Trans>
    </button>
  );
}
