// Shoal: /groups: posts from your groups, popular posts, joined groups, and finding more.
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { InView } from 'react-intersection-observer';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';

import Icon from '../../components/icon';
import store from '../../utils/store';
import useTitle from '../../utils/useTitle';
import { timeAgo } from '../utils/utils';

import {
  GroupRow,
  GroupSearch,
  JoinButton,
  JoinedRow,
  Recommended,
  RowSkeletons,
} from './group-rows';
import { joinedCached, joinedGroups } from './joined-groups';
import { RECOMMENDED, getHub, reader, recentGroups } from './lemmy';
import MoveGroups from './move-groups';
import Page, { OptionRow, POST_SORTS, PageMenu, SortBar } from './page';
import { PostList, PostSkeletons } from './post-list';

const DAY = 24 * 60 * 60_000;

const DISCOVER_PAGE = 50;

const discoverKey = () => `shoal-discover:${getHub()}`;

const loadDiscover = () => store.local.getJSON(discoverKey()); // { at, list }

function saveDiscover(list) {
  const slim = list.map(({ description, banner, ...rest }) => rest);
  store.local.setJSON(discoverKey(), { at: Date.now(), list: slim });
}

/** Two or three pages at once, without the groups already in `known`. */
async function fetchDiscover(pageNumbers, known = []) {
  const pages = await Promise.all(
    pageNumbers.map((p) =>
      reader.topCommunities(p, DISCOVER_PAGE).catch(() => []),
    ),
  );
  const seen = new Set(known.map((c) => c.handle));
  return pages
    .flat()
    .filter((c) => c.handle && !seen.has(c.handle) && seen.add(c.handle));
}

/**
 * `fn` of every item, at most `n` running at once; whatever isn't done within `ms` is null
 * (slow servers don't hold up the page).
 */
async function mapWithin(ms, n, items, fn) {
  const out = items.map(() => null);
  const queue = [...items.keys()];
  const worker = async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      out[i] = await fn(items[i]).catch(() => null);
    }
  };
  let timer;
  await Promise.race([
    Promise.all(Array.from({ length: n }, worker)),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
  return [...out];
}

/** What you looked at last ("tab=popular&sort=New"; '' is your groups, Hot), also after a restart. */
const VIEW_KEY = 'shoal-groups-view';

export default function GroupsHome() {
  const { t } = useLingui();
  useTitle(t`Groups`, '/groups');
  const [params, setParams] = useSearchParams();
  const view = params.toString();
  const lastView = store.local.get(VIEW_KEY);
  const tab = params.get('tab') || 'yours';
  const sort = params.get('sort') || 'Hot';
  const show = (next) => {
    store.local.set(VIEW_KEY, next.toString());
    setParams(next, { replace: true });
  };
  const setSort = (v) => {
    const next = new URLSearchParams(params);
    if (v === 'Hot') next.delete('sort');
    else next.set('sort', v);
    show(next);
  };
  const [joined, setJoinedList] = useState(() => {
    const c = joinedCached();
    return c ? [...c].sort() : null;
  });
  const [top, setTop] = useState(() => loadDiscover()?.list || null);
  const [topBusy, setTopBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const recent = useMemo(() => recentGroups(), []);
  const [moveDismissed, setMoveDismissed] = useState(
    () => !!store.account.get('groupsMoveDismissed'),
  );

  useEffect(() => {
    // Shown instantly from this device, refreshed in the background.
    joinedGroups().then((set) => setJoinedList([...set].sort()));
  }, []);
  async function refreshDiscover(force = false) {
    const saved = loadDiscover();
    if (!force && saved && Date.now() - saved.at < DAY) return;
    setTopBusy(true);
    try {
      const list = await fetchDiscover([1, 2, 3]); // the ~150 most active groups
      if (list.length) {
        saveDiscover(list);
        setTop(list);
      } else if (!saved) setTop([]);
    } finally {
      setTopBusy(false);
    }
  }
  const [shown, setShown] = useState(40);
  const [moreTop, setMoreTop] = useState(true);
  // Show the next ones; past what's loaded, fetch the next pages from the server (no end
  // until the server runs out).
  async function showMoreTop() {
    if (!top) return;
    if (top.length > shown + 40) return setShown(shown + 40);
    setTopBusy(true);
    try {
      const from = Math.floor(top.length / DISCOVER_PAGE) + 1;
      const fresh = await fetchDiscover([from, from + 1], top);
      if (fresh.length) {
        const list = [...top, ...fresh];
        saveDiscover(list);
        setTop(list);
      } else setMoreTop(top.length > shown + 40);
      setShown(shown + 40);
    } finally {
      setTopBusy(false);
    }
  }
  useEffect(() => {
    if (tab === 'discover') refreshDiscover();
  }, [tab]);
  useEffect(() => {
    if (view) store.local.set(VIEW_KEY, view); // opened by a link
  }, [view]);

  const joinedList = joined || [];
  const setTab = (t) => {
    const next = new URLSearchParams(params);
    if (t === 'yours') next.delete('tab');
    else next.set('tab', t);
    show(next);
  };
  const recentOnly = recent.filter((c) => !joinedList.includes(c.handle));
  const hasPosts =
    tab === 'popular' || (tab === 'yours' && !!joinedList.length);

  // Only when this is the page itself, not the one under an open post.
  if (!view && lastView && window.location.hash === '#/groups')
    return <Navigate to={`/groups?${lastView}`} replace />;

  return (
    <Page
      id="groups-home"
      title={
        <span class="foryou-title">
          <Icon icon="group" class="foryou-title-icon" />{' '}
          <span>
            <Trans>Groups</Trans>
          </span>
        </span>
      }
      headerEnd={<PageMenu />}
    >
      <div class="foryou-start">
        <OptionRow
          label={t`Show`}
          title={t`What you’re looking at`}
          value={tab}
          options={[
            ['yours', t`Your groups`],
            ['popular', t`Popular`],
            ['joined', joined ? t`Joined (${joinedList.length})` : t`Joined`],
            ['discover', t`Find groups`],
          ]}
          onChange={setTab}
        />
        {hasPosts && (
          <SortBar value={sort} options={POST_SORTS} onChange={setSort} />
        )}
      </div>
      {!moveDismissed && (tab === 'yours' || tab === 'joined') && (
        <MoveGroups
          onDismiss={() => {
            store.account.set('groupsMoveDismissed', true);
            setMoveDismissed(true);
          }}
        />
      )}

      {tab === 'yours' && (
        <>
          {joined === null ? (
            <PostSkeletons />
          ) : joinedList.length ? (
            <PostList
              listKey={`joined:${sort}:${joinedList.join()}`}
              load={async (page) => {
                // Every group you joined, interleaved best first (fewer posts each when
                // you've joined many, so a page stays a page). Slow servers are skipped after
                // a few seconds instead of holding up the whole list; a few at a time per page.
                const per = Math.max(
                  3,
                  Math.min(8, Math.ceil(48 / joinedList.length)),
                );
                const lists = await mapWithin(
                  page === 1 ? 6000 : 9000,
                  6,
                  joinedList,
                  (h) => reader.posts(h, sort, page, per),
                );
                // A group's own pinned posts belong on its page, not at the top of the mix.
                const clean = lists.map((l) =>
                  (l || []).filter((p) => !p.pinnedInCommunity),
                );
                const merged = [];
                for (let i = 0; i < per; i++)
                  for (const l of clean) if (l[i]) merged.push(l[i]);
                return merged;
              }}
            />
          ) : (
            <div class="group-empty">
              <p>
                <b>
                  <Trans>You haven’t joined any groups yet.</Trans>
                </b>
              </p>
              <p class="insignificant">
                <Trans>
                  Groups are forums from across the fediverse (Lemmy, PieFed,
                  Mbin…). Join a few below, or look for more in Find groups.
                </Trans>
              </p>
            </div>
          )}
          {joined !== null && !joinedList.length && <Recommended />}
        </>
      )}

      {tab === 'popular' && (
        <PostList
          listKey={`popular:${sort}`}
          load={(page) => reader.popular(sort, page, 20)}
        />
      )}

      {tab === 'joined' && (
        <>
          {joinedList.length > 8 && (
            <div class="group-search">
              <label class="group-search-field">
                <Icon icon="search" size="s" />
                <input
                  type="search"
                  placeholder={t`Filter your groups`}
                  value={filter}
                  onInput={(e) => setFilter(e.target.value)}
                />
              </label>
            </div>
          )}
          {joined === null ? (
            <RowSkeletons />
          ) : (
            <div class="group-rows">
              {joinedList
                .filter((h) => h.includes(filter.trim().toLowerCase()))
                .map((h) => (
                  <JoinedRow key={h} handle={h} />
                ))}
            </div>
          )}
          {!!recentOnly.length && !filter && (
            <>
              <h2 class="group-h2">
                <Trans>Visited lately</Trans>
              </h2>
              <div class="group-rows">
                {recentOnly.map((c) => (
                  <GroupRow key={c.handle} c={c} />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {tab === 'discover' && (
        <>
          <GroupSearch />
          <p class="group-intro insignificant">
            <Trans>
              Search and suggestions come from {getHub()}. You can pick another
              Lemmy server in Settings.
            </Trans>
          </p>
          <Recommended exclude={joinedList} />
          <div class="group-h2-row">
            <h2 class="group-h2">
              <Trans>Most active{top?.length ? ` (${top.length})` : ''}</Trans>
            </h2>
            <button
              type="button"
              class={`plain4 small group-reload ${topBusy ? 'spinning' : ''}`}
              disabled={topBusy}
              title={t`Reload from ${getHub()} (updated ${timeAgo(loadDiscover()?.at)})`}
              onClick={() => refreshDiscover(true)}
            >
              <Icon icon="refresh" size="s" alt={t`Reload`} />
            </button>
          </div>
          <div class="group-rows">
            {top === null ? (
              <RowSkeletons />
            ) : (
              top
                .filter((c) => !RECOMMENDED.some((r) => r.handle === c.handle))
                .slice(0, shown)
                .map((c) => (
                  <GroupRow
                    key={c.handle}
                    c={c}
                    right={<JoinButton handle={c.handle} />}
                  />
                ))
            )}
          </div>
          {!!top && moreTop && (
            <InView
              rootMargin="0px 0px 800px 0px"
              onChange={(v) => v && !topBusy && showMoreTop()}
            >
              <button
                type="button"
                class="plain block group-more"
                disabled={topBusy}
                onClick={showMoreTop}
              >
                {topBusy ? t`Loading…` : t`Show more groups…`}
              </button>
            </InView>
          )}
        </>
      )}
    </Page>
  );
}

/** What groups were called before: old links and shortcuts. */
export function OldGroupsRoute() {
  const { pathname, search } = useLocation();
  return (
    <Navigate to={pathname.replace('communities', 'groups') + search} replace />
  );
}
