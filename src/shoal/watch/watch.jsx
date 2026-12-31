import './watch.css';

// Shoal Watch: full-screen vertical videos, one at a time.
//
// Same feeds and topics as For You (picked separately here), ranked by the same engine.
// Videos come from the post pool, from video timelines on your server and from a Loops
// server (optionally signed in, read-only). Gathering happens only while Watch is open.
// Liking, boosting, replying and following go through your Mastodon account.
//
// Playback uses ONE <video> element that moves to the video on screen. iOS/WebKit grants
// "may play with sound" per element after a tap; a single element keeps that permission
// from one video to the next (new elements would start blocked again).
import { Trans, useLingui } from '@lingui/react/macro';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';

import Icon from '../../components/icon';
import Loader from '../../components/loader';
import Modal from '../../components/modal';
import NavMenu from '../../components/nav-menu';
import { NotificationsLink } from '../../pages/home';
import { api } from '../../utils/api';
import getHTMLText from '../../utils/getHTMLText';
import useTitle from '../../utils/useTitle';
import BackOrHome from '../components/back-or-home';
import { FeedRow, StatusLine, TopicRow } from '../components/view-bar';
import SettingsSheet from '../foryou/settings-sheet';
import {
  activeTopic,
  getEngine,
  getFeed,
  listFeeds,
  loadConfig,
  rankSettings,
  saveConfig,
} from '../foryou/store';
import { isLite } from '../utils/lite-mode';
import { errorText, timeAgo } from '../utils/utils';

import CommentsPanel from './comments';
import { Rail, WatchItem } from './item';
import { signInToLoops, useLoopsLogin } from './loops-auth';
import {
  isLoops,
  needsReveal,
  prepareInteractions,
  srcOf,
  videoOf,
} from './video';
import {
  forgetWatchGathered,
  getWatchPrefs,
  markWatchGathered,
  setWatchPrefs,
  watchNeedsGather,
} from './watch-store';

/** A video counts as seen after this much watching. */
const SEEN_AFTER_S = 3;
/** Start looking for more when this close to the end. */
const MORE_AHEAD = 4;
/** Videos around the one on screen that get their full content (the rest are empty frames). */
const NEAR = 3;
/**
 * Each feed/topic keeps its list and position while you look at another one (or leave
 * Watch), so coming back continues where you were: no re-ranking, reloading or rewatching.
 */
const VIEW_KEEP_MS = 60 * 60_000;
const viewMemory = new Map(); // view key -> { list, active, ended, at }
/** Sound stays on for the rest of the session once you turn it on. */
let sessionMuted = true;

/** The one video element Watch plays everything in (see the note at the top). */
function createPlayer() {
  const v = document.createElement('video');
  v.className = 'watch-video';
  // Attributes as well as properties: WebKit's inline/autoplay checks read the attributes.
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.setAttribute('muted', '');
  v.setAttribute('loop', '');
  v.setAttribute('preload', 'auto');
  v.setAttribute('disableremoteplayback', '');
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  return v;
}

export default function Watch() {
  const { _, t } = useLingui();
  const { instance: currentInstance, authenticated } = api();
  const engine = useMemo(
    () => getEngine({ guest: !authenticated }),
    [currentInstance, authenticated],
  );
  useTitle(t`Watch`, '/watch');
  const [config, setConfig] = useState(() => loadConfig(engine._id));
  const [prefs, setPrefs] = useState(getWatchPrefs);
  const login = useLoopsLogin(prefs.loopsHost);
  const feeds = listFeeds(config);
  // Watch has its own feed choice (Balanced to start), so it doesn't follow For You's.
  const choice = prefs.views[engine._id] || {};
  const feedId =
    choice.feedId && feeds.some((f) => f.id === choice.feedId)
      ? choice.feedId
      : 'balanced';
  const topicId =
    choice.topicId && config.topics.some((t) => t.id === choice.topicId)
      ? choice.topicId
      : null;
  const viewConfig = useMemo(
    () => ({ ...config, activeFeedId: feedId, activeTopicId: topicId }),
    [config, feedId, topicId],
  );
  const feed = getFeed(viewConfig);
  const topic = activeTopic(viewConfig);
  const gatherPrefs = useMemo(
    () => ({ ...prefs, loopsToken: login?.token || null }),
    [prefs, login],
  );

  const [list, setList] = useState([]);
  const listRef = useRef([]);
  const [active, setActive] = useState(0);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [ended, setEnded] = useState(false);
  const [muted, setMuted] = useState(sessionMuted);
  const [needsTap, setNeedsTap] = useState(false); // the browser refused to start (Low Power Mode, policies)
  const [userPaused, setUserPaused] = useState(false); // you paused it (tap)
  const [loading, setLoading] = useState(false);
  const [revealed, setRevealed] = useState(() => new Set());
  const [showSettings, setShowSettings] = useState(false);
  const [panel, setPanel] = useState(false); // feeds, topics and the rest, behind ⋯
  const [commentsFor, setCommentsFor] = useState(null); // phones: the video whose comments are open
  const [wide, setWide] = useState(
    () => window.matchMedia('(min-width: 64em)').matches,
  );
  const scrollerRef = useRef(null);
  const activeRef = useRef(0);
  activeRef.current = active;
  const endedRef = useRef(false);
  endedRef.current = ended;
  const stageRef = useRef(null);
  const viewRef = useRef(0);
  const player = useMemo(createPlayer, []);
  const nextLoader = useMemo(() => {
    const v = document.createElement('video');
    v.muted = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.preload = isLite() ? 'metadata' : 'auto';
    return v;
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 64em)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    const onPrefs = () => setPrefs(getWatchPrefs());
    window.addEventListener('shoal-watch-prefs', onPrefs);
    return () => {
      mq.removeEventListener('change', on);
      window.removeEventListener('shoal-watch-prefs', onPrefs);
      player.pause();
      player.removeAttribute('src');
      player.load();
      nextLoader.removeAttribute('src');
    };
  }, []);

  // Desktop: size the video column from the space available (9:16), and line the header
  // up with video + buttons + comments.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const fit = () => {
      const h = el.clientHeight;
      const w = Math.min(Math.round((h * 9) / 16), 520);
      el.closest('.watch-page')?.style.setProperty(
        '--watch-video-w',
        `${Math.max(280, w)}px`,
      );
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wide]);

  const rankNow = useCallback(
    () => engine.rankVideos(rankSettings(viewConfig), { viewTopic: topic }),
    [engine, viewConfig, topic],
  );

  /** Show the ranking: from scratch, or adding new videos after the ones already in the list. */
  const show = useCallback(
    (fresh) => {
      const ranked = rankNow();
      if (fresh) listRef.current = ranked;
      else {
        const have = new Set(listRef.current.map((r) => r.candidate.key));
        listRef.current = [
          ...listRef.current,
          ...ranked.filter((r) => !have.has(r.candidate.key)),
        ];
      }
      setList(listRef.current);
      return listRef.current.length;
    },
    [rankNow],
  );

  const gather = useCallback(
    async ({ more = false } = {}) => {
      const view = viewRef.current;
      setError(null);
      setProgress(more ? t`Looking for more videos…` : t`Gathering videos…`);
      try {
        await engine.gatherVideos({
          loopsHost: gatherPrefs.loopsHost,
          loopsToken: gatherPrefs.loopsToken || undefined,
          topic,
          more,
          sources: gatherPrefs.sources,
          onProgress: setProgress,
        });
        const errs = engine.videoState.errors || {};
        if (errs.loops || errs.videos)
          setError(
            [
              errs.loops && `Loops: ${errs.loops}`,
              errs.videos && `Mastodon: ${errs.videos}`,
            ]
              .filter(Boolean)
              .join(' · '),
          );
        if (!more && !errs.loops && !errs.videos)
          markWatchGathered(engine, topic, gatherPrefs);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setProgress(null);
      }
      if (view !== viewRef.current) return 0;
      const before = listRef.current.length;
      return show(!before) - before;
    },
    [engine, gatherPrefs, topic, show],
  );

  // Opening Watch, or picking another feed or topic, or changing sources. A view seen
  // within the last hour comes back as it was (list and position).
  const viewKey = `${engine._id}|${feedId}|${topicId || '*'}|${gatherPrefs.loopsHost}|${!!gatherPrefs.loopsToken}|${gatherPrefs.sources.videos}|${gatherPrefs.sources.loops}`;
  useEffect(() => {
    viewRef.current++;
    const mem = viewMemory.get(viewKey);
    const back = mem && Date.now() - mem.at < VIEW_KEEP_MS && mem.list.length;
    let alive = true;
    if (back) {
      listRef.current = mem.list;
      setList(mem.list);
      setActive(mem.active);
      setEnded(mem.ended);
      requestAnimationFrame(() => {
        const el = scrollerRef.current;
        if (el) el.scrollTop = mem.active * el.clientHeight;
      });
      // New videos (if the sources are due) are added after the ones you had.
      if (watchNeedsGather(engine, topic, gatherPrefs)) gather();
    } else {
      setEnded(false);
      setActive(0);
      scrollerRef.current?.scrollTo({ top: 0 });
      (async () => {
        await engine._loaded;
        if (!alive) return;
        show(true);
        // The browser would keep the video you were on in view (it may sit far down the new
        // list): start the new view at its top.
        requestAnimationFrame(() => {
          if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
          setActive(0);
        });
        if (watchNeedsGather(engine, topic, gatherPrefs)) await gather();
      })();
    }
    return () => {
      alive = false;
      // Remember this view for when you come back.
      if (listRef.current.length) {
        for (const [key, view] of viewMemory)
          if (Date.now() - view.at > VIEW_KEEP_MS) viewMemory.delete(key);
        viewMemory.set(viewKey, {
          list: listRef.current,
          active: activeRef.current,
          ended: endedRef.current,
          at: Date.now(),
        });
      }
    };
  }, [viewKey, config]);

  // Near the end: look for more; only then say it's the end.
  const lookingMore = useRef(false);
  useEffect(() => {
    if (
      !list.length ||
      ended ||
      lookingMore.current ||
      engine.isGatheringVideos
    )
      return;
    if (active < list.length - MORE_AHEAD) return;
    lookingMore.current = true;
    (async () => {
      try {
        // 1. videos that arrived meanwhile, 2. further down creators' lists, 3. a fresh gather.
        let added = show(false) - list.length;
        for (let i = 0; i < 3 && added <= 0 && engine.moreVideos; i++)
          added = await gather({ more: true });
        if (added <= 0 && watchNeedsGather(engine, topic, gatherPrefs))
          added = await gather();
        if (added <= 0) setEnded(true);
      } finally {
        lookingMore.current = false;
      }
    })();
  }, [active, list.length, ended]);

  // Which video is on screen.
  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) setActive(Number(e.target.dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root
      .querySelectorAll('.watch-item[data-index]')
      .forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [list]);

  // --- the player -------------------------------------------------------------------------

  const current = list[active];
  const currentKey = current?.candidate.key;
  const watched = useRef({ key: null, s: 0, last: 0, done: false });

  const tryPlay = useCallback(async () => {
    try {
      await player.play();
      setNeedsTap(false);
    } catch (e) {
      // "Interrupted" (the video was swapped or is still loading) isn't a refusal: it is
      // started again once it can play (see the canplay listener).
      if (e?.name === 'AbortError') return;
      // Sound not allowed here (no tap yet on this device): play silently instead.
      if (!player.muted) {
        player.muted = true;
        sessionMuted = true;
        setMuted(true);
        try {
          await player.play();
          setNeedsTap(false);
          return;
        } catch (e2) {}
      }
      // Still refused (e.g. iPhone Low Power Mode): a tap starts it.
      setNeedsTap(true);
    }
  }, [player]);

  // Put the player into the video on screen and start it.
  useEffect(() => {
    const item = scrollerRef.current?.querySelector(
      `.watch-item[data-index="${active}"]`,
    );
    const slot = item?.querySelector('.watch-slot');
    const v = current && videoOf(current.candidate.status);
    if (
      !slot ||
      !v ||
      (needsReveal(current.candidate.status) && !revealed.has(currentKey))
    ) {
      player.pause();
      player.remove();
      return;
    }
    if (player.parentNode !== slot) slot.appendChild(player);
    let alive = true;
    (async () => {
      if (player.dataset.key !== currentKey) {
        player.dataset.key = currentKey;
        delete player.dataset.userPaused;
        setUserPaused(false);
        setNeedsTap(false);
        setLoading(true);
        const src = await srcOf(current.candidate.status);
        if (!alive || player.dataset.key !== currentKey) return;
        if (!src) {
          setLoading(false);
          return;
        }
        player.poster = v.previewUrl || '';
        player.src = src;
        player.setAttribute(
          'aria-label',
          v.description ||
            getHTMLText(current.candidate.status.content).slice(0, 120) ||
            t`Video`,
        );
        watched.current = { key: currentKey, s: 0, last: 0, done: false };
      }
      player.muted = sessionMuted;
      // Start right away (muted autoplay is allowed inline); "canplay" retries if it was early.
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        tryPlay();
      else setNeedsTap(true);
      // Warm up the next video.
      const next = list[active + 1]?.candidate.status;
      const nsrc = next && (await srcOf(next));
      if (alive && nsrc && nextLoader.dataset.src !== nsrc) {
        nextLoader.dataset.src = nsrc;
        nextLoader.src = nsrc;
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, currentKey, revealed, list.length]);

  useEffect(() => {
    const onPlaying = () => setLoading(false);
    const onWaiting = () => setLoading(true);
    // Loaded enough: start (again) unless you paused it or it's already going.
    const onCanPlay = () => {
      setLoading(false);
      if (player.paused && !player.dataset.userPaused && player.isConnected)
        tryPlay();
    };
    // Seen after 3 seconds of actual playback.
    const onTime = () => {
      const w = watched.current;
      if (w.done || w.key !== player.dataset.key) return;
      const t = player.currentTime;
      if (t > w.last && t - w.last < 1.5) w.s += t - w.last;
      w.last = t;
      if (w.s >= SEEN_AFTER_S) {
        w.done = true;
        engine.markSeen([w.key]);
      }
    };
    const onVisibility = () => {
      if (document.hidden) player.pause();
    };
    player.addEventListener('playing', onPlaying);
    player.addEventListener('waiting', onWaiting);
    player.addEventListener('canplay', onCanPlay);
    player.addEventListener('timeupdate', onTime);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      player.removeEventListener('playing', onPlaying);
      player.removeEventListener('waiting', onWaiting);
      player.removeEventListener('canplay', onCanPlay);
      player.removeEventListener('timeupdate', onTime);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [engine, tryPlay]);

  // Watching for a moment: get the likes/follows ready on your server.
  useEffect(() => {
    if (!authenticated || !current) return;
    const t = setTimeout(() => prepareInteractions(current), 1500);
    return () => clearTimeout(t);
  }, [currentKey, authenticated]);

  // Taps (real user gestures): these are what unlock playback and sound on iOS.
  const togglePlay = () => {
    if (player.paused) {
      delete player.dataset.userPaused;
      setUserPaused(false);
      tryPlay();
    } else {
      player.dataset.userPaused = '1';
      setUserPaused(true);
      player.pause();
    }
  };
  const toggleMute = () => {
    sessionMuted = !sessionMuted;
    player.muted = sessionMuted;
    setMuted(sessionMuted);
    if (!sessionMuted && player.paused) tryPlay();
  };
  const reveal = (key) => setRevealed(new Set([...revealed, key]));

  // Keyboard: ↑/↓ or j/k to move, m for sound, space to pause.
  useEffect(() => {
    const onKey = (e) => {
      if (
        e.target.closest?.('input, textarea, select, [contenteditable]') ||
        document.querySelector('#modal-container > *')
      )
        return;
      const el = scrollerRef.current;
      if (!el) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        el.scrollBy({ top: el.clientHeight, behavior: 'smooth' });
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        el.scrollBy({ top: -el.clientHeight, behavior: 'smooth' });
      } else if (e.key === 'Escape') setPanel(false);
      else if (e.key === 'm') toggleMute();
      else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pick = (patch) =>
    setWatchPrefs({
      views: { ...prefs.views, [engine._id]: { feedId, topicId, ...patch } },
    });

  /** Full reload: forget the videos gathered here and gather from scratch (seen marks stay). */
  const [resetting, setResetting] = useState(false);
  const fullReload = async () => {
    if (resetting) return;
    setResetting(true);
    setProgress(t`Starting over: clearing the videos gathered…`);
    try {
      await engine.resetVideos();
      forgetWatchGathered(engine);
      viewMemory.clear();
      listRef.current = [];
      setList([]);
      setEnded(false);
      setActive(0);
      scrollerRef.current?.scrollTo({ top: 0 });
      await gather();
    } finally {
      setResetting(false);
    }
  };
  const gathered = useMemo(
    () => engine.allVideos().length,
    [engine, list, progress],
  );
  const changeConfig = (c) => {
    viewMemory.clear(); // the ranking changed: views start fresh
    setConfig(c);
    saveConfig(engine._id, c);
  };
  const closeSettings = () => setShowSettings(false);
  const showHint = prefs.sources.loops && !login && !prefs.loopsHintDismissed;
  const fromLoops = list.filter((r) => isLoops(r.candidate)).length;
  const rail = (r) => (
    <Rail
      r={r}
      authenticated={authenticated}
      commentsOpen={wide && prefs.commentsOpen}
      onComments={() =>
        wide
          ? setWatchPrefs({ commentsOpen: !prefs.commentsOpen })
          : setCommentsFor(r)
      }
      panel={panel}
      onPanel={() => setPanel(!panel)}
    />
  );

  return (
    <div
      id="watch-page"
      class={`deck-container watch-page ${wide ? 'wide' : 'narrow'} ${wide && prefs.commentsOpen ? 'with-comments' : ''}`}
      tabIndex="-1"
    >
      <div class="watch-deck deck">
        {panel && (
          <header>
            <div class="watch-head">
              <div class="header-grid">
                <div class="header-side">
                  <NavMenu />
                  <BackOrHome />
                </div>
                <h1 class="watch-title">
                  <Icon icon="play" /> <Trans>Watch</Trans>
                </h1>
                <div class="header-side">
                  <button
                    type="button"
                    class="plain4"
                    title={muted ? t`Sound on (m)` : t`Sound off (m)`}
                    onClick={toggleMute}
                  >
                    <Icon
                      icon={muted ? 'mute' : 'unmute'}
                      size="l"
                      alt={muted ? t`Sound on` : t`Sound off`}
                    />
                  </button>
                  <button
                    type="button"
                    class="plain4"
                    title={t`For You settings (feeds, topics, Watch sources)`}
                    onClick={() => setShowSettings(true)}
                  >
                    <Icon icon="tune" size="l" alt={t`Settings`} />
                  </button>
                  {authenticated && <NotificationsLink />}
                  <button
                    type="button"
                    class="plain4 watch-panel-close"
                    onClick={() => setPanel(false)}
                  >
                    <Icon icon="x" size="l" alt={t`Close`} />
                  </button>
                </div>
              </div>
              <div class="watch-chips">
                <FeedRow
                  feeds={feeds}
                  activeId={feed.id}
                  onSelect={(id) => pick({ feedId: id })}
                />
                <TopicRow
                  topics={config.topics}
                  activeId={topic?.id}
                  allText={t`All videos`}
                  onSelect={(id) => pick({ topicId: id })}
                  onAdd={() => setShowSettings('topics')}
                />
              </div>
              <StatusLine
                progress={
                  progress && (
                    <span>
                      <Loader abrupt /> {_(progress)}
                    </span>
                  )
                }
                error={error}
                onRetry={() => gather()}
                ranked={list}
                reloading={resetting}
                reloadTitle={t`Full reload: forget the videos gathered and gather again from scratch`}
                onReload={fullReload}
              >
                <b>{_(feed.name)}</b>
                {topic ? (
                  <>
                    {' '}
                    · <b>{_(topic.label)}</b>
                  </>
                ) : (
                  ''
                )}
                <span class="insignificant">
                  {' '}
                  ·{' '}
                  <Trans>
                    <span
                      title={t`Gathered: every video collected from your server and Loops. Ranked: the ones that pass this feed's filters, in the order shown. Sources: For You settings → General → Watch.`}
                    >
                      {gathered.toLocaleString()} gathered,{' '}
                      {list.length.toLocaleString()} ranked
                    </span>{' '}
                    · {(list.length - fromLoops).toLocaleString()} Mastodon,{' '}
                    {fromLoops.toLocaleString()} Loops · updated{' '}
                    {timeAgo(engine.videoState.lastGather)}
                  </Trans>
                </span>
              </StatusLine>
              {showHint && (
                <div class="watch-hint">
                  <Icon icon="play" size="s" />
                  <span class="watch-hint-text">
                    <Trans>
                      Sign in to <b>{prefs.loopsHost}</b> to get more videos:
                      Loops’ own For You and the creators you follow there.
                      Read-only; likes and replies still go through Mastodon.
                    </Trans>
                  </span>
                  <button
                    type="button"
                    class="small"
                    onClick={() => signInToLoops(prefs.loopsHost)}
                  >
                    <Trans>Sign in</Trans>
                  </button>
                  <button
                    type="button"
                    class="plain4 small"
                    title={t`Don’t show again`}
                    onClick={() => setWatchPrefs({ loopsHintDismissed: true })}
                  >
                    <Icon icon="x" size="s" alt={t`Don’t show again`} />
                  </button>
                </div>
              )}
            </div>
          </header>
        )}

        <div class="watch-body" ref={stageRef}>
          {muted && !!current && (
            <button
              type="button"
              class="watch-unmute"
              title={t`Sound on (m)`}
              onClick={toggleMute}
            >
              <Icon icon="mute" alt="" />{' '}
              <span>
                <Trans>Tap for sound</Trans>
              </span>
            </button>
          )}
          <div class="watch-stage">
            <div class="watch-scroller" ref={scrollerRef}>
              {list.map((r, i) => (
                <WatchItem
                  key={r.candidate.key}
                  r={r}
                  index={i}
                  near={Math.abs(i - active) <= NEAR}
                  revealed={
                    !needsReveal(r.candidate.status) ||
                    revealed.has(r.candidate.key)
                  }
                  onReveal={() => reveal(r.candidate.key)}
                  showPlay={i === active && (needsTap || userPaused)}
                  loading={i === active && loading && !needsTap && !userPaused}
                  onTogglePlay={() => (panel ? setPanel(false) : togglePlay())}
                  rail={wide ? null : rail(r)}
                  authenticated={authenticated}
                  engine={engine}
                />
              ))}
              {!list.length && (
                <div class="watch-item watch-empty">
                  {progress ? (
                    <>
                      <Loader abrupt />
                      <p>{_(progress)}</p>
                    </>
                  ) : (
                    <p>
                      {error
                        ? t`Couldn’t gather videos right now.`
                        : topic
                          ? t`No videos about ${_(topic.label)} yet.`
                          : t`No videos yet.`}
                    </p>
                  )}
                  {!progress && (
                    <button
                      type="button"
                      class="plain6"
                      onClick={() => (error ? gather() : setPanel(true))}
                    >
                      {error ? t`Try again` : t`Pick another feed or topic`}
                    </button>
                  )}
                </div>
              )}
              {!!list.length && ended && (
                <div class="watch-item watch-end">
                  <Icon icon="check-circle" size="xxl" />
                  <h3>
                    <Trans>That’s every video for now</Trans>
                  </h3>
                  <p>
                    <Trans>
                      You’ve reached the end of what these sources have. Check
                      back later, or try another feed or topic.
                    </Trans>
                  </p>
                  <button
                    type="button"
                    class="plain6"
                    onClick={() => {
                      setEnded(false);
                      gather();
                    }}
                  >
                    <Icon icon="refresh" />{' '}
                    <span>
                      <Trans>Look again</Trans>
                    </span>
                  </button>
                </div>
              )}
            </div>
            {wide && current && (
              <div class="watch-rail-col">{rail(current)}</div>
            )}
            {wide && prefs.commentsOpen && current && (
              <CommentsPanel
                key={current.candidate.key}
                r={current}
                authenticated={authenticated}
              />
            )}
          </div>
        </div>
      </div>

      {!wide && commentsFor && (
        <Modal onClose={() => setCommentsFor(null)}>
          <div class="sheet watch-comments-sheet">
            <button
              type="button"
              class="sheet-close"
              onClick={() => setCommentsFor(null)}
            >
              <Icon icon="x" alt={t`Close`} />
            </button>
            <CommentsPanel r={commentsFor} authenticated={authenticated} />
          </div>
        </Modal>
      )}
      {showSettings && (
        <Modal onClose={closeSettings}>
          <SettingsSheet
            initialSection={
              typeof showSettings === 'string' ? showSettings : null
            }
            config={config}
            onChange={changeConfig}
            onClose={closeSettings}
            engine={engine}
            ranked={list}
          />
        </Modal>
      )}
    </div>
  );
}
