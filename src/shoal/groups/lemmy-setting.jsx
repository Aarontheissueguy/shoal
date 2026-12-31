// Shoal: which Lemmy server is used for group search, discovery and as a fallback.
import { useLingui } from '@lingui/react/macro';
import { useState } from 'preact/hooks';

import ServerSetting from '../components/server-setting';

import { checkHub, getHub, HUB_OPTIONS, setHub } from './lemmy';

export default function LemmySetting() {
  const { t } = useLingui();
  const [hub, setHubState] = useState(getHub);
  return (
    <ServerSetting
      label={t`Lemmy server for groups`}
      options={HUB_OPTIONS}
      value={hub}
      onChange={(host) => {
        setHub(host);
        setHubState(host);
      }}
      check={checkHub}
      placeholder={t`your.lemmy.server`}
      usedText={t`Groups now come from`}
      hint={t`Used to search and discover groups, for popular posts, and to read groups whose own server can’t be read directly. If groups are missing, try another one.`}
    />
  );
}
