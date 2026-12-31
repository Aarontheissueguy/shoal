// Shoal: Loops (short videos for Watch): which server, and an optional read-only sign-in.
import { Trans, useLingui } from '@lingui/react/macro';
import { useState } from 'preact/hooks';

import ServerSetting from '../components/server-setting';

import { loopsLogout, signInToLoops, useLoopsLogin } from './loops-auth';
import {
  checkLoopsServer,
  getWatchPrefs,
  LOOPS_OPTIONS,
  setWatchPrefs,
} from './watch-store';

export default function LoopsSetting() {
  const { t } = useLingui();
  const [host, setHost] = useState(() => getWatchPrefs().loopsHost);
  const [busy, setBusy] = useState(false);
  const login = useLoopsLogin(host);

  return (
    <ServerSetting
      label={t`Loops server for Watch`}
      options={LOOPS_OPTIONS}
      value={host}
      onChange={(loopsHost) => {
        setWatchPrefs({ loopsHost });
        setHost(loopsHost);
      }}
      check={checkLoopsServer}
      placeholder={t`your.loops.server`}
      usedText={t`Videos now come from`}
      hint={t`Watch reads Loops without an account: creators from starter kits, top creators, trending hashtags. Signing in (optional) adds Loops’ own For You, the creators you follow on Loops and longer hashtag feeds. The sign-in is read-only and used only to fetch videos: liking, boosting, replying and following always happen from your Mastodon account, never from Loops.`}
    >
      <div class="loops-account">
        {login ? (
          <>
            <span>
              <Trans>Signed in to {host}</Trans>
              {!!login.username && (
                <>
                  {' '}
                  <Trans>as</Trans> <b>@{login.username}</b>
                </>
              )}
              .
            </span>
            <button
              type="button"
              class="plain6 small"
              onClick={() => loopsLogout(host)}
            >
              <Trans>Sign out of Loops</Trans>
            </button>
          </>
        ) : (
          <button
            type="button"
            class="small"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await signInToLoops(host);
              setBusy(false);
            }}
          >
            {busy ? t`Signing in…` : t`Sign in to ${host} for more videos`}
          </button>
        )}
      </div>
    </ServerSetting>
  );
}
