// Shoal: what keeps groups out of Home, in Settings.
import { Trans, useLingui } from '@lingui/react/macro';
import { Link } from 'react-router-dom';

import { canKeepOutOfHome, listWord, useGroupsList } from './groups-list';
import MoveGroups from './move-groups';

export default function GroupsListSetting({ onClose }) {
  const { t } = useLingui();
  const list = useGroupsList();
  return (
    <div class="shoal-server-setting">
      <span>
        <Trans>Groups and Home</Trans>
      </span>
      <small class="insignificant">
        {!canKeepOutOfHome() ? (
          t`Your server can’t hide groups from Home yet (Mastodon can since version 4.2), so posts of groups you join show there.`
        ) : !list?.id ? (
          t`Groups you join go into a ${listWord()} on your Mastodon account that keeps them out of Home, in every app.`
        ) : (
          <>
            <Trans>
              Groups you join go into your Mastodon {listWord()}{' '}
              <Link to={`/l/${list.id}`} onClick={onClose}>
                {list.title}
              </Link>
              .{' '}
              {list.exclusive
                ? t`It keeps them out of Home, in every app. To see them there, edit the ${listWord()}.`
                : t`It’s set to show them in Home too. To hide them there, edit the ${listWord()}.`}
            </Trans>
          </>
        )}
      </small>
      <MoveGroups />
    </div>
  );
}
