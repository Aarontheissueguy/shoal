import './move-groups.css';

// Shoal: the offer to move groups you already followed out of Home (Groups page, Settings and
// the introduction). Shows nothing when there's nothing to move.
import { plural } from '@lingui/core/macro';
import { Plural, useLingui } from '@lingui/react/macro';
import { useEffect, useState } from 'preact/hooks';

import Icon from '../../components/icon';
import showToast from '../../utils/show-toast';
import { errorText } from '../utils/utils';

import { listWord, moveGroupsOutOfHome, useGroupsList } from './groups-list';
import { joinedGroups } from './joined-groups';

export default function MoveGroups({ onDismiss }) {
  const { t } = useLingui();
  const list = useGroupsList();
  const count = list?.outside?.length;
  const [busy, setBusy] = useState(false);
  // Reading the groups you follow also checks the list.
  useEffect(() => {
    joinedGroups();
  }, []);
  // A list that isn't exclusive: you chose to see groups in Home.
  if (!count || (list.id && !list.exclusive)) return null;
  const move = async () => {
    setBusy(true);
    try {
      const moved = await moveGroupsOutOfHome();
      showToast(
        plural(moved, {
          one: 'Moved # group. New posts stay out of Home, the ones already there scroll away over time.',
          other:
            'Moved # groups. New posts stay out of Home, the ones already there scroll away over time.',
        }),
      );
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="move-groups">
      <span>
        <Plural
          value={count}
          one="# group you follow is still in your Home."
          other="# groups you follow are still in your Home."
        />
      </span>
      <button type="button" class="small" disabled={busy} onClick={move}>
        {busy ? t`Moving…` : t`Move to the Groups ${listWord()}`}
      </button>
      {onDismiss && (
        <button
          type="button"
          class="plain4 small"
          title={t`Leave them in Home`}
          onClick={onDismiss}
        >
          <Icon icon="x" size="s" alt={t`Leave them in Home`} />
        </button>
      )}
    </div>
  );
}
