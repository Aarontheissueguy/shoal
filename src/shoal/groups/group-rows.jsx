// Shoal: groups as rows (joined, found, recommended), and the Join button.
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useState } from 'preact/hooks';
import { useInView } from 'react-intersection-observer';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Link from '../../components/link';
import { api } from '../../utils/api';
import shortenNumber from '../../utils/shorten-number';
import showToast from '../../utils/show-toast';
import states from '../../utils/states';
import { errorText } from '../utils/utils';

import {
  joinState,
  joinedCached,
  joinedGroups,
  setJoined,
} from './joined-groups';
import {
  RECOMMENDED,
  cached,
  findGroups,
  groupPath,
  reader,
  remember,
} from './lemmy';

export function GroupIcon({ src, size = 32 }) {
  return src ? (
    <img
      class="group-icon"
      src={src}
      width={size}
      height={size}
      alt=""
      loading="lazy"
    />
  ) : (
    <span
      class="group-icon group-icon-blank"
      style={{ width: size, height: size }}
    >
      <Icon icon="group" size={size > 40 ? 'xl' : 'm'} />
    </span>
  );
}

export function JoinButton({ handle }) {
  const { t } = useLingui();
  const { authenticated } = api();
  const [state, setState] = useState(() =>
    joinedCached() ? joinState(handle) : undefined,
  ); // 'joined' | 'pending' | null
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    joinedGroups().then(() => alive && setState(joinState(handle)));
    return () => {
      alive = false;
    };
  }, [handle]);
  if (!authenticated) return null;
  const isIn = state === 'joined' || state === 'pending' || state === 'local';
  return (
    <button
      type="button"
      class={`group-join ${isIn ? 'joined' : ''}`}
      disabled={busy || state === undefined}
      title={
        state === 'pending'
          ? t`Waiting for the group to confirm (tap to cancel)`
          : state === 'local'
            ? t`Joined in Shoal: your server can’t follow this group, so its posts show in For You and here only`
            : undefined
      }
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setBusy(true);
        try {
          const next = await setJoined(handle, !isIn);
          setState(next);
          showToast(
            next === 'joined'
              ? t`Joined group`
              : next === 'pending'
                ? t`Join requested`
                : next === 'local'
                  ? t`Joined in Shoal (your server can’t follow this group)`
                  : t`Left group`,
          );
        } catch (err) {
          showToast(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      {state === 'joined' || state === 'local' ? (
        <>
          <Icon icon="check-circle" size="s" /> <Trans>Joined</Trans>
        </>
      ) : state === 'pending' ? (
        <>
          <Icon icon="time" size="s" /> <Trans>Pending</Trans>
        </>
      ) : (
        <>
          <Icon icon="plus" size="s" /> <Trans>Join</Trans>
        </>
      )}
    </button>
  );
}

export const RowSkeletons = () => (
  <div class="group-rows" aria-busy="true">
    {Array.from({ length: 6 }).map((_, i) => (
      <div key={i} class="group-skeleton">
        <span class="l1" />
        <span class="l2" />
      </div>
    ))}
  </div>
);

export function GroupRow({ c, right, rowRef }) {
  const { t } = useLingui();
  const { hideProfileMetrics } = useSnapshot(states).settings;
  return (
    <Link to={groupPath(c.handle)} class="group-row" ref={rowRef}>
      <GroupIcon src={c.icon} size={36} />
      <span class="group-row-text">
        <b>{c.title || c.handle}</b>
        <small class="insignificant">
          !{c.handle}
          {!hideProfileMetrics &&
            !!c.subscribers &&
            ` · ${shortenNumber(c.subscribers)} members`}
          {!hideProfileMetrics &&
            !!c.activeWeek &&
            t` · ${shortenNumber(c.activeWeek)} active this week`}
        </small>
        {(c.summary ||
          (typeof c.description === 'string' &&
            !c.description.startsWith('<') &&
            c.description)) && (
          <small class="group-row-desc">{c.summary || c.description}</small>
        )}
      </span>
      {right}
    </Link>
  );
}

/** A joined group's row; its icon and details load when it comes into view (and are cached). */
export function JoinedRow({ handle }) {
  const { t } = useLingui();
  const [info, setInfo] = useState(() => cached(`ci:${handle}`, 30 * 60_000));
  const { ref } = useInView({
    rootMargin: '200px',
    triggerOnce: true,
    skip: !!info,
    onChange: (inView) => {
      if (!inView) return;
      reader
        .community(handle)
        .then((c) => c && setInfo(remember(`ci:${handle}`, c)))
        .catch(() => {});
    },
  });
  const state = joinState(handle);
  return (
    <GroupRow
      rowRef={ref}
      c={{
        handle,
        title: handle.split('@')[0],
        ...(info || {}),
        description: '',
      }}
      right={
        state === 'pending' ? (
          <span
            class="group-pending"
            title={t`Waiting for the group to confirm`}
          >
            <Icon icon="time" size="s" /> <Trans>Pending</Trans>
          </span>
        ) : state === 'local' ? (
          <span
            class="group-pending"
            title={t`Your server can’t follow this group (a Lemmy user has the same name), so it lives in Shoal only`}
          >
            <Trans>In Shoal</Trans>
          </span>
        ) : null
      }
    />
  );
}

/** Search box for groups (Discover). */
export function GroupSearch() {
  const { t } = useLingui();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    const t = setTimeout(
      async () => setResults(await findGroups(q.trim(), 12)),
      300,
    );
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div class="group-search">
      <label class="group-search-field">
        <Icon icon="search" size="s" />
        <input
          type="search"
          placeholder={t`Search groups (e.g. linux, cooking, photography)…`}
          value={q}
          onInput={(e) => setQ(e.target.value)}
        />
      </label>
      {results && (
        <div class="group-search-results">
          {results.length ? (
            results.map((r) => <GroupRow key={r.handle} c={r} />)
          ) : (
            <p class="insignificant">
              <Trans>No groups found.</Trans>
            </p>
          )}
          {!!q.trim() && (
            <Link
              class="group-search-all"
              to={`/search?q=${encodeURIComponent(q.trim())}&type=groups`}
            >
              <Icon icon="search" size="s" />{' '}
              <Trans>All results in search</Trans>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export function Recommended({ exclude = [] }) {
  const list = RECOMMENDED.filter((c) => !exclude.includes(c.handle));
  const [info, setInfo] = useState(() => cached('recommended') || {});
  useEffect(() => {
    if (cached('recommended')) return;
    Promise.all(
      list.map((c) => reader.community(c.handle).catch(() => null)),
    ).then((rows) => {
      const map = {};
      rows.forEach((r, i) => r && (map[list[i].handle] = r));
      setInfo(remember('recommended', map));
    });
  }, []);
  if (!list.length) return null;
  return (
    <>
      <h2 class="group-h2">
        <Trans>Recommended</Trans>
      </h2>
      <div class="group-rows">
        {list.map((c) => {
          const full = info[c.handle];
          return (
            <GroupRow
              key={c.handle}
              c={{ ...c, ...(full || {}), description: '' }}
              right={<JoinButton handle={c.handle} />}
            />
          );
        })}
      </div>
    </>
  );
}
