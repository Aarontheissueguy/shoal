import './foryou.css';

// Shoal: the algorithmic "For You" timeline.
//
// Two independent choices, combinable:
//   Feed  — HOW posts are ranked (Balanced, Friends, Trending, your own…)
//   Topic — WHAT you're looking at (All posts, or one topic like Linux)
import { msg } from '@lingui/core/macro';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { TOPICS, topicToInterest } from '@shoal/engine';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import { useParams } from 'react-router-dom';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Modal from '../../components/modal';
import Timeline from '../../components/timeline';
import { NotificationsLink } from '../../pages/home';
import { api } from '../../utils/api';
import states, { saveStatus } from '../../utils/states';
import store from '../../utils/store';
import useTitle from '../../utils/useTitle';
import { FeedRow, StatusLine, TopicRow } from '../components/view-bar';
import { reloadJoined } from '../groups/joined-groups';
import { resetCaches as resetLemmyCaches } from '../groups/lemmy';
import { isLite } from '../utils/lite-mode';
import { checkOwnPosts, recentOwnPosts } from '../utils/own-posts';
import { errorText, timeAgo } from '../utils/utils';

import SettingsSheet from './settings-sheet';
import {
  activeTopic,
  coverageKey,
  forgetTopicsGathered,
  foryouState,
  gatherSettings,
  getEngine,
  getFeed,
  listFeeds,
  loadConfig,
  markTopicsGathered,
  needsGather,
  ownItemKey,
  rankSettings,
  saveConfig,
  topicGatherSettings,
  topicsIn,
} from './store';

const pageSize = () => (isLite() ? 10 : 20);
/** The pool is topped up in the background when it's older than this. */
const STALE_MS = 60 * 60_000;
/**
 * A gather the phone cut off by closing the app isn't started over at once: what was gathered
 * before is shown, and the next try is this much later.
 */
const RETRY_MS = 10 * 60_000;
const triedKey = (engine) => `shoal-gather-tried:${engine._id}`;
const isDue = (engine) =>
  engine.isStale(STALE_MS) &&
  Date.now() - (+store.local.get(triedKey(engine)) || 0) > RETRY_MS;
/** The reload button gathers again only if the last gather is older than this. */
const RELOAD_GATHER_MS = 2 * 60_000;
const STARTING_OVER = {
  message: msg`Starting over: clearing everything…`,
  done: 0,
  total: 0,
};
const ONBOARD_KEY = 'shoal-onboard-dismissed';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Leaving For You (e.g. to open a group) and coming back restores this view. */
const VIEW_TTL = 30 * 60_000;
const viewCache = new Map(); // engine id -> { at, viewKey, ranked, cursor, caughtUp, items, scrollTop }

function ForYou(props) {
  const { _, t } = useLingui();
  const params = useParams();
  const { instance: currentInstance, authenticated } = api();
  const guest =
    !authenticated ||
    (!!params.instance && params.instance !== currentInstance);
  const engine = useMemo(
    () => getEngine({ instance: params.instance || currentInstance, guest }),
    [params.instance, currentInstance, guest],
  );
  const instance = guest ? engine.client.instance : currentInstance;
  useTitle(t`For You`, guest ? `/${instance}/foryou` : '/foryou');

  const [config, setConfig] = useState(() => loadConfig(engine._id));
  const configRef = useRef(config);
  configRef.current = config;
  const [ranked, setRanked] = useState([]);
  const rankedRef = useRef([]);
  const cursor = useRef(0);
  const caughtUpShown = useRef(false);
  const loadedItems = useRef([]);
  const viewKey = (c) => `${c.activeFeedId}|${c.activeTopicId || ''}`;
  // Restore the view you left (same feed and topic, not too long ago).
  const restore = useRef(null);
  if (restore.current === null) {
    const saved = viewCache.get(engine._id);
    restore.current =
      saved &&
      Date.now() - saved.at < VIEW_TTL &&
      saved.viewKey === viewKey(config)
        ? saved
        : false;
    if (restore.current) {
      rankedRef.current = saved.ranked;
      cursor.current = saved.cursor;
      caughtUpShown.current = saved.caughtUp;
    }
  }
  const pageId = guest ? `foryou-${instance}` : 'foryou';
  const lastScroll = useRef(0);
  useEffect(() => {
    // Track the scroll position while you're here (the element is gone by unmount time).
    let el = null;
    const onScroll = () => {
      lastScroll.current = el.scrollTop;
    };
    const attach = setInterval(() => {
      el = document.getElementById(`${pageId}-page`);
      if (el) {
        clearInterval(attach);
        el.addEventListener('scroll', onScroll, { passive: true });
      }
    }, 200);
    return () => {
      clearInterval(attach);
      el?.removeEventListener('scroll', onScroll);
      viewCache.set(engine._id, {
        at: Date.now(),
        viewKey: viewKey(configRef.current),
        ranked: rankedRef.current,
        cursor: cursor.current,
        caughtUp: caughtUpShown.current,
        items: loadedItems.current,
        scrollTop: lastScroll.current,
      });
    };
  }, [engine]);
  const [refreshTick, setRefreshTick] = useState(0);
  const [moreTick, setMoreTick] = useState(0);
  const [progress, setProgress] = useState(null);
  const [addedBelow, setAddedBelow] = useState(0);
  const [error, setError] = useState(null);
  const [, forceRender] = useState(0);
  const snap = useSnapshot(foryouState);
  const snapStates = useSnapshot(states);
  const gatherRun = useRef(null); // the running gather (promise)
  const waitingForPool = useRef(false);
  const endSearched = useRef(false); // looked for more at the bottom already

  const feed = getFeed(config);
  const topic = activeTopic(config);

  const rankNow = useCallback(
    () =>
      engine.rank(rankSettings(configRef.current), {
        viewTopic: activeTopic(configRef.current),
      }),
    [engine],
  );

  /** Replace the whole ranking and restart the visible list from the top. */
  const applyRanking = useCallback((list) => {
    rankedRef.current = list;
    setRanked(list);
    setAddedBelow(0);
    endSearched.current = false;
    setRefreshTick((t) => t + 1);
  }, []);

  /**
   * Mix newly gathered posts into the part you haven't scrolled to yet. What's on screen
   * stays exactly where it is; the new posts appear as you keep scrolling.
   */
  const mergeTail = useCallback(() => {
    const prev = rankedRef.current;
    const shown = prev.slice(0, cursor.current);
    const shownKeys = new Set(shown.map((r) => r.candidate.key));
    const prevKeys = new Set(prev.map((r) => r.candidate.key));
    const rest = rankNow().filter((r) => !shownKeys.has(r.candidate.key));
    const added = rest.filter((r) => !prevKeys.has(r.candidate.key)).length;
    rankedRef.current = [...shown, ...rest];
    setRanked(rankedRef.current);
    if (added) {
      endSearched.current = false;
      setAddedBelow((n) => n + added);
      if (cursor.current >= prev.length) setMoreTick((t) => t + 1); // list had ended: allow "more"
    }
    return added;
  }, [rankNow]);

  /** Apply new pool contents without disturbing what you're reading. */
  const absorb = useCallback(() => {
    if (waitingForPool.current) return; // the first page is being built from it right now
    if (!cursor.current) applyRanking(rankNow()); // nothing shown yet: nothing to lose
    else mergeTail();
  }, [applyRanking, mergeTail, rankNow]);

  /**
   * Gather in the background. Results stream in (absorb) while slow sources still run.
   * Only one gather runs at a time; asking again returns the running one.
   */
  const gather = useCallback(
    ({ forceProfile = false, full: wantFull = false } = {}) => {
      if (gatherRun.current) return gatherRun.current;
      let full = wantFull;
      setError(null);
      store.local.set(triedKey(engine), Date.now());
      const run = (async () => {
        try {
          // If what-to-fetch changed meanwhile (e.g. topics added during a run), gather again.
          for (let i = 0; i < 3; i++) {
            const c = configRef.current;
            const need = needsGather(c, engine);
            if (need === 'topic' && !forceProfile && !full) {
              // Only the topic you opened is missing: fetch just that topic.
              const ts = topicGatherSettings(c);
              await engine.refresh(ts, setProgress, {
                onPartial: absorb,
                topicOnly: true,
              });
              markTopicsGathered(engine, topicsIn(ts));
            } else {
              const gs = gatherSettings(c, engine);
              await engine.refresh(gs, setProgress, {
                forceProfile: forceProfile && i === 0,
                coverageKey: coverageKey(c),
                onPartial: absorb,
              });
              markTopicsGathered(engine, topicsIn(gs));
            }
            full = false;
            if (!needsGather(configRef.current, engine)) break;
          }
          absorb();
        } catch (e) {
          console.error('For You gather failed', e);
          setError(errorText(e));
        } finally {
          setProgress(null);
          gatherRun.current = null;
        }
      })();
      gatherRun.current = run;
      return run;
    },
    [engine, absorb],
  );

  /**
   * The full reload: throw away everything gathered and cached (posts, trends, your
   * profile, group lists, network answers) and build the feed again from scratch.
   */
  const [resetting, setResetting] = useState(false);
  const fullReload = useCallback(async () => {
    if (resetting) return;
    setResetting(true);
    setProgress(STARTING_OVER);
    try {
      await gatherRun.current?.catch(() => {});
      setProgress(STARTING_OVER);
      viewCache.delete(engine._id);
      forgetTopicsGathered(engine);
      await engine.reset();
      resetLemmyCaches();
      if (!engine.guest) await reloadJoined();
      cursor.current = 0;
      caughtUpShown.current = false;
      loadedItems.current = [];
      applyRanking([]);
      await gather({ forceProfile: !engine.guest });
      applyRanking(rankNow());
    } finally {
      setResetting(false);
      setProgress(null);
    }
  }, [engine, resetting, applyRanking, gather, rankNow]);

  /** Best posts first, from the top; gathers too unless it just did. */
  const reload = useCallback(() => {
    if (engine.candidates.size) applyRanking(rankNow());
    if (
      engine.isStale(RELOAD_GATHER_MS) ||
      needsGather(configRef.current, engine)
    )
      gather({ full: engine.isStale(RELOAD_GATHER_MS) });
  }, [engine, applyRanking, rankNow, gather]);

  // Initial load: cached ranking immediately; gather only if needed or stale.
  useEffect(() => {
    let cancelled = false;
    setConfig(loadConfig(engine._id));
    (async () => {
      await engine._loaded;
      if (cancelled) return;
      // Back from somewhere: keep the view (its list may already have been handed to the
      // timeline, which clears restore.current, so go by what's there).
      if (cursor.current && rankedRef.current.length)
        setRanked(rankedRef.current);
      else if (engine.candidates.size && !cursor.current)
        applyRanking(rankNow());
      if (needsGather(configRef.current, engine) || isDue(engine))
        gather({ full: engine.isStale(STALE_MS) });
    })();
    return () => {
      cancelled = true;
    };
  }, [engine]);

  // Coming back to the app (e.g. phone unlocked) after a while: top up in the background.
  useEffect(() => {
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        engine.candidates.size &&
        isDue(engine)
      )
        gather({ full: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [engine, gather]);

  // Persist + re-rank on any change; gather only if the new view needs posts the pool lacks.
  const lastConfigJSON = useRef(null);
  const pickedChip = useRef(false);
  useEffect(() => {
    saveConfig(engine._id, config);
    // Only real changes re-rank (reloading the same settings must not reset the view).
    const json = JSON.stringify(config);
    const first = lastConfigJSON.current === null;
    const same = json === lastConfigJSON.current;
    lastConfigJSON.current = json;
    if (first || same) return;
    // Tapping a feed or topic applies at once; dragging a slider settles first.
    const delay = pickedChip.current ? 0 : 300;
    pickedChip.current = false;
    const t = setTimeout(() => {
      if (engine.candidates.size) applyRanking(rankNow());
      if (!foryouState.showTune && needsGather(config, engine)) gather();
    }, delay);
    return () => clearTimeout(t);
  }, [config]);

  // You published a post: show the feed from the top, with it first.
  const ownTick = useRef(snapStates.ownPostTick);
  useEffect(() => {
    if (snapStates.ownPostTick === ownTick.current) return;
    ownTick.current = snapStates.ownPostTick;
    viewCache.delete(engine._id);
    cursor.current = 0;
    setRefreshTick((t) => t + 1);
    document.getElementById(`${pageId}-page`)?.scrollTo({ top: 0 });
  }, [snapStates.ownPostTick]);

  // Forgetting the posts you've seen re-ranks what you haven't scrolled to yet.
  useEffect(() => {
    if (snap.seenReset) mergeTail();
  }, [snap.seenReset]);

  // When the settings sheet closes, gather if the changes need it.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (snap.showTune) wasOpen.current = true;
    else if (wasOpen.current) {
      wasOpen.current = false;
      if (needsGather(configRef.current, engine)) gather();
    }
  }, [snap.showTune]);

  // Keeps "updated … ago" right.
  useEffect(() => {
    const t = setInterval(() => forceRender((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const openSettings = (section) => {
    foryouState.tuneTab = section || null;
    foryouState.showTune = true;
  };
  const selectFeed = (id) => {
    pickedChip.current = true;
    setConfig({ ...configRef.current, activeFeedId: id });
  };
  const selectTopic = (id) => {
    pickedChip.current = true;
    setConfig({ ...configRef.current, activeTopicId: id });
  };

  // Quick topic picker (first run, and the "+ Topic" button)
  const [picking, setPicking] = useState(false);
  const [onboardDismissed, setOnboardDismissed] = useState(
    () => store.local.get(ONBOARD_KEY) === '1',
  );
  const showPicker = picking || (!onboardDismissed && !config.topics.length);
  const toggleQuickTopic = (t) => {
    setPicking(true); // keep the picker open while choosing several
    const c = configRef.current;
    const has = c.topics.some((x) => x.id === t.id);
    setConfig({
      ...c,
      topics: has
        ? c.topics.filter((x) => x.id !== t.id)
        : [...c.topics, topicToInterest(t)],
      activeTopicId: has && c.activeTopicId === t.id ? null : c.activeTopicId,
    });
  };
  const closePicker = () => {
    store.local.set(ONBOARD_KEY, '1');
    setOnboardDismissed(true);
    setPicking(false);
  };

  async function fetchItems(firstLoad) {
    await engine._loaded;
    if (firstLoad && !guest) checkOwnPosts(instance);
    // Coming back: show exactly what you had loaded, and where you were.
    const back = restore.current;
    if (firstLoad && back?.items?.length) {
      restore.current = false;
      loadedItems.current = back.items;
      const top = back.scrollTop;
      // Keep putting it back for a moment: the timeline scrolls to the top when it mounts
      // and images load in after the first paint.
      let until = Date.now() + 1500;
      const stop = () => {
        until = 0; // you started scrolling: don't fight it
      };
      window.addEventListener('wheel', stop, { once: true, passive: true });
      window.addEventListener('touchstart', stop, {
        once: true,
        passive: true,
      });
      window.addEventListener('keydown', stop, { once: true });
      const put = () => {
        const el = document.getElementById(`${pageId}-page`);
        if (
          el &&
          Math.abs(el.scrollTop - top) > 30 &&
          el.scrollHeight - el.clientHeight >= top
        )
          el.scrollTo({ top, behavior: 'instant' }); // the decks scroll smoothly
        if (Date.now() < until) requestAnimationFrame(put);
      };
      setTimeout(put, 0);
      return { done: false, value: back.items };
    }
    restore.current = false;
    if (firstLoad) {
      cursor.current = 0;
      caughtUpShown.current = false;
    }
    if (!rankedRef.current.length || firstLoad) {
      if (!engine.candidates.size) {
        // Nothing cached: start gathering and show the first posts as soon as some arrive.
        waitingForPool.current = true;
        try {
          gather();
          while (!engine.candidates.size && gatherRun.current) await sleep(250);
        } finally {
          waitingForPool.current = false;
        }
      }
      if (!rankedRef.current.length) {
        rankedRef.current = rankNow();
        setRanked(rankedRef.current);
      }
    }
    const list = rankedRef.current;
    const caughtUpAt = getFeed(configRef.current).settings.caughtUpAfter;
    const value = [];
    const page = pageSize();
    while (value.length < page && cursor.current < list.length) {
      const batch = list.slice(
        cursor.current,
        cursor.current + page - value.length,
      );
      const startIdx = cursor.current;
      cursor.current += batch.length;
      const resolved = await engine.resolveLocal(batch.map((r) => r.candidate));
      batch.forEach((r, i) => {
        const pos = startIdx + i;
        if (caughtUpAt && !caughtUpShown.current && pos >= caughtUpAt) {
          caughtUpShown.current = true;
          value.push({
            id: 'foryou-caughtup',
            _fyCaughtUp: true,
            _fyCount: pos,
          });
        }
        const original = resolved.get(r.candidate.key);
        if (!original) return;
        // Phanpy's store (valtio) wraps objects it is given in place; give it its own copy
        // so the engine's pool stays plain data that can be saved.
        const status = JSON.parse(JSON.stringify(original));
        saveStatus(status, instance);
        value.push({
          ...status,
          _fy: {
            key: r.candidate.key,
            reasons: r.reasons,
            inNetwork: engine.guest || r.inNetwork,
            engineId: engine._id,
            group: r.candidate.group,
            upvotes: status._upvotes,
          },
        });
      });
    }
    // Reached the bottom: look for more posts instead of stopping (once per time you get
    // here; new posts arriving re-arms it).
    if (
      !value.length &&
      !firstLoad &&
      cursor.current >= rankedRef.current.length &&
      !endSearched.current &&
      !engine.guest
    ) {
      endSearched.current = true;
      await gather({ full: true });
      if (cursor.current < rankedRef.current.length) return fetchItems(false);
    }
    const done = cursor.current >= list.length;
    if (done && caughtUpAt && !caughtUpShown.current && list.length) {
      caughtUpShown.current = true;
      value.push({
        id: 'foryou-caughtup',
        _fyCaughtUp: true,
        _fyCount: list.length,
      });
    }
    // Your own posts from the last while go first (For You otherwise leaves them out), so
    // you can see they went out.
    if (firstLoad && !guest) {
      const own = recentOwnPosts(instance).map((s) => ({
        ...s,
        _fy: {
          key: ownItemKey(s.id),
          reasons: [{ icon: 'check-circle', text: t`Your new post` }],
          inNetwork: true,
          engineId: engine._id,
        },
      }));
      value.unshift(...own);
    }
    loadedItems.current = firstLoad
      ? value
      : [...loadedItems.current, ...value];
    return { done: done && !value.length, value };
  }

  const gathering = !!progress;

  return (
    <>
      <Timeline
        key={engine._id}
        title={t`For You`}
        titleComponent={
          <h1 class="foryou-title">
            <Icon icon="foryou" class="foryou-title-icon" />
            <span>
              <Trans>For You</Trans>
            </span>
          </h1>
        }
        id={pageId}
        instance={instance}
        emptyText={
          gathering
            ? t`Gathering posts…`
            : error
              ? t`Couldn’t gather posts right now. See the message above and tap Retry.`
              : topic
                ? t`No ${_(topic.label)} posts yet. Tap ⟳ next to the post count to search again, or add hashtags to the topic in settings.`
                : t`Nothing matched this feed’s filters. Try another feed, or adjust it in settings.`
        }
        errorText={t`Unable to load the For You feed.`}
        fetchItems={fetchItems}
        useItemID
        refresh={refreshTick}
        moreAvailable={moreTick}
        clearWhenRefresh
        filterContext={guest ? 'public' : 'home'}
        showFollowedTags
        showReplyParent
        headerEnd={
          <>
            <button
              type="button"
              class="plain4"
              onClick={() => openSettings('feeds')}
              title={t`For You settings`}
            >
              <Icon icon="tune" size="l" alt={t`Settings`} />
            </button>
            {!guest && <NotificationsLink />}
          </>
        }
        timelineStart={
          <div class="foryou-start">
            <FeedRow
              feeds={listFeeds(config)}
              activeId={feed.id}
              onSelect={selectFeed}
            />
            <TopicRow
              topics={config.topics}
              activeId={topic?.id}
              allText={t`All posts`}
              onSelect={selectTopic}
              onAdd={() => setPicking((p) => !p)}
            />

            {showPicker && (
              <div class="foryou-onboard">
                <div class="foryou-onboard-head">
                  <b>
                    <Trans>Topics you might want to browse</Trans>
                  </b>
                  <button
                    type="button"
                    class="plain4 small"
                    title={t`Close`}
                    onClick={closePicker}
                  >
                    <Icon icon="x" size="s" alt={t`Close`} />
                  </button>
                </div>
                <p class="insignificant">
                  <Trans>
                    Topics are like channels: they appear in the bar above, and
                    tapping one shows only those posts. They don’t change your
                    feeds unless you add them to one in settings.
                  </Trans>
                </p>
                <div class="foryou-onboard-topics">
                  {TOPICS.slice(0, 20).map((t) => {
                    const on = config.topics.some((i) => i.id === t.id);
                    return (
                      <button
                        type="button"
                        key={t.id}
                        class={`shoal-topic ${on ? 'active' : ''}`}
                        onClick={() => toggleQuickTopic(t)}
                      >
                        {_(t.label)}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    class="shoal-topic custom"
                    onClick={() => {
                      closePicker();
                      openSettings('topics');
                    }}
                  >
                    <Trans>More & custom…</Trans>
                  </button>
                </div>
                {!!config.topics.length && (
                  <button
                    type="button"
                    class="foryou-onboard-done"
                    onClick={closePicker}
                  >
                    <Trans>Done</Trans>
                  </button>
                )}
              </div>
            )}

            <StatusLine
              progress={
                gathering && (
                  <>
                    <span class="foryou-progress">
                      <span
                        style={{
                          width: progress.total
                            ? `${Math.round((progress.done / progress.total) * 100)}%`
                            : '30%',
                        }}
                      />
                    </span>
                    <span>
                      {resetting && progress !== STARTING_OVER && (
                        <b>
                          <Trans>Full reload ·</Trans>{' '}
                        </b>
                      )}
                      {_(progress.message)}
                      {engine.candidates.size > 0 && (
                        <span class="insignificant">
                          {' '}
                          ·{' '}
                          <Trans>
                            {engine.candidates.size.toLocaleString()} gathered
                            so far
                          </Trans>
                        </span>
                      )}
                      {!!ranked.length && !resetting && (
                        <span class="insignificant">
                          {' '}
                          <Trans>
                            · new posts will appear below as you scroll
                          </Trans>
                        </span>
                      )}
                    </span>
                  </>
                )
              }
              error={error}
              onRetry={() => gather()}
              ranked={ranked}
              reloading={resetting}
              reloadTitle={t`Full reload: forget everything gathered and build the feed again from scratch`}
              onReload={fullReload}
            >
              {topic ? (
                <>
                  <Trans>
                    Showing <b>{_(topic.label)}</b>, ranked by{' '}
                    <b>{_(feed.name)}</b>
                  </Trans>
                </>
              ) : (
                <>
                  <b>{_(feed.name)}</b>
                  {!!feed.settings.topics?.length && (
                    <>
                      {' + '}
                      <Plural
                        value={feed.settings.topics.length}
                        one="# topic"
                        other="# topics"
                      />
                    </>
                  )}
                </>
              )}
              <span class="insignificant">
                {' '}
                ·{' '}
                <Trans>
                  <span
                    title={t`Gathered: every post collected from your timeline, trends, topics and groups. Ranked: the ones that pass this feed's filters, in the order shown.`}
                  >
                    {engine.candidates.size.toLocaleString()} gathered,{' '}
                    {ranked.length.toLocaleString()} ranked
                  </span>{' '}
                  · updated {timeAgo(engine.lastRefresh)}
                </Trans>
                {guest && (
                  <>
                    {' '}
                    · <Trans>guest preview of {instance}</Trans>
                  </>
                )}
              </span>
            </StatusLine>
            {addedBelow > 0 && !gathering && (
              <div class="foryou-added">
                <Icon icon="check-circle" size="s" />
                <span>
                  <Plural
                    value={addedBelow}
                    one="# new post mixed in below"
                    other="# new posts mixed in below"
                  />
                </span>
                <button type="button" class="plain6 small" onClick={reload}>
                  <Icon icon="arrow-up" size="s" /> <Trans>Best first</Trans>
                </button>
              </div>
            )}
          </div>
        }
        {...props}
      />
      {snap.showTune && (
        <Modal onClose={() => (foryouState.showTune = false)}>
          <SettingsSheet
            initialSection={snap.tuneTab}
            config={config}
            onChange={setConfig}
            onClose={() => (foryouState.showTune = false)}
            engine={engine}
            ranked={ranked}
            onRebuildProfile={() => {
              foryouState.showTune = false;
              gather({ forceProfile: true });
            }}
          />
        </Modal>
      )}
    </>
  );
}

export default ForYou;
