import './groups.css';

// Shoal: what every group page has: header, ⋯ menu, sorting, and the scroll position for when
// you come back.
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem } from '@szhsin/react-menu';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'preact/hooks';
import { useLocation } from 'react-router-dom';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Menu2 from '../../components/menu2';
import NavMenu from '../../components/nav-menu';
import {
  useJHotkeys,
  useKHotkeys,
  useOHotkeys,
} from '../../components/timeline';
import { NotificationsLink } from '../../pages/home';
import { api } from '../../utils/api';
import setRef from '../../utils/set-ref';
import states from '../../utils/states';
import store from '../../utils/store';
import useScrollFn from '../../utils/useScrollFn';
import BackOrHome from '../components/back-or-home';
import { Chip, ChipRow } from '../components/view-bar';

import { getLayout, setLayout } from './lemmy';

export const POST_SORTS = [
  ['Hot', msg`Hot`],
  ['New', msg`New`],
  ['Active', msg`Active`],
  ['TopDay', msg`Top today`],
  ['TopWeek', msg`Top week`],
  ['TopMonth', msg`Top month`],
];

/**
 * Remembers where you were on each group page: the post at the top of the screen (and
 * how far it was scrolled past), plus the raw offset as a fallback. Kept on the device (not
 * just this session) for 30 minutes, like the lists themselves, so it survives the phone
 * closing the app in the background.
 */
const SCROLL_KEY = 'shoal-communities-scroll';

const SCROLL_KEEP_MS = 30 * 60_000;

const recent = (positions) =>
  Object.fromEntries(
    Object.entries(positions).filter(
      ([, v]) => Date.now() - v.at < SCROLL_KEEP_MS,
    ),
  );

let scrollPositions = recent(store.local.getJSON(SCROLL_KEY) || {});

let scrollWrite = null;

function writeScroll() {
  clearTimeout(scrollWrite);
  scrollWrite = null;
  scrollPositions = recent(scrollPositions);
  store.local.setJSON(SCROLL_KEY, scrollPositions);
}

function saveScroll(key, pos) {
  scrollPositions[key] = { ...pos, at: Date.now() };
  // Written to storage at most a few times a second (it's synchronous and phones feel it).
  scrollWrite ??= setTimeout(writeScroll, 300);
}

// The app may be closed right after a scroll (phones): write what's pending.
window.addEventListener('pagehide', () => {
  if (scrollWrite) writeScroll();
});

/** The post (its data-group-key) you were at on a page (`key`: its path), if any. */
export const lastSeenPost = (key) => scrollPositions[key]?.anchor;

/** The first post whose bottom is below the top of the scroller. */
function topAnchor(el) {
  const top = el.getBoundingClientRect().top;
  for (const a of el.querySelectorAll('[data-group-key]')) {
    const r = a.getBoundingClientRect();
    if (r.bottom > top + 1)
      return { anchor: a.dataset.groupKey, off: r.top - top };
  }
  return null;
}

function readPos(el) {
  return { y: el.scrollTop, ...(el.scrollTop > 0 ? topAnchor(el) : null) };
}

export default function Page({ id, title, children, headerEnd }) {
  const deckRef = useRef(null);
  const headerRef = useRef(null);
  const location = useLocation();
  const key = location.pathname + location.search;

  // Like the other timelines: j, k and o move through the posts, and the bars hide while
  // you scroll down (not while the page puts you back where you were).
  const jRef = useJHotkeys(deckRef);
  const kRef = useKHotkeys(deckRef);
  const oRef = useOHotkeys();
  const setDeck = useCallback((node) => {
    for (const ref of [deckRef, jRef, kRef, oRef]) setRef(ref, node);
  }, []);
  const restoringRef = useRef(false);
  const { resetScrollDirection } = useScrollFn(
    { scrollableRef: deckRef, distanceFromEnd: 2, scrollThresholdStart: 44 },
    ({ scrollDirection, nearReachStart }) => {
      if (!headerRef.current) return;
      headerRef.current.hidden =
        states.settings.autoHideBars &&
        !states.composerState.minimized &&
        !restoringRef.current &&
        scrollDirection === 'end' &&
        !nearReachStart;
    },
  );
  const { composerState } = useSnapshot(states);
  const showBars = () => {
    if (headerRef.current) headerRef.current.hidden = false;
    resetScrollDirection();
  };
  useEffect(showBars, [key, composerState.minimized]);

  // Restore where you were. Content from this session renders at once, but images above
  // the spot keep loading and shift it, so keep re-pinning the remembered post for a few
  // seconds (stopping as soon as you scroll yourself). Keep saving while you scroll.
  // Before the page is painted, and without the decks' smooth scrolling: no movement to see.
  useLayoutEffect(() => {
    const el = deckRef.current;
    if (!el) return;
    const pos = scrollPositions[key] || { y: 0 };
    let raf;
    let restoring = pos.y > 0;
    restoringRef.current = restoring;
    const until = Date.now() + 4000;
    const stop = () => {
      restoring = false;
      restoringRef.current = false;
    };
    const jump = (top) => el.scrollTo({ top, behavior: 'instant' });
    let a = null;
    const apply = () => {
      if (!restoring) return;
      if (pos.anchor && !a?.isConnected)
        a = [...el.querySelectorAll('[data-group-key]')].find(
          (x) => x.dataset.groupKey === pos.anchor,
        );
      if (a) {
        const d =
          a.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          (pos.off || 0);
        if (Math.abs(d) > 1) jump(el.scrollTop + d);
      } else if (el.scrollHeight - el.clientHeight >= pos.y) jump(pos.y);
      if (Date.now() < until) raf = requestAnimationFrame(apply);
      else stop();
    };
    apply();
    const userEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    userEvents.forEach((n) => el.addEventListener(n, stop, { passive: true }));
    // Save on every scroll (once per frame). Not on leaving: by then the page may already
    // be detached and report 0.
    let pending = 0;
    const onScroll = () => {
      if (restoring || pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        if (el.isConnected) saveScroll(key, readPos(el));
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(pending);
      el.removeEventListener('scroll', onScroll);
      userEvents.forEach((n) => el.removeEventListener(n, stop));
    };
  }, [key]);

  return (
    <div
      id={id}
      class="deck-container groups-page"
      tabIndex="-1"
      ref={setDeck}
      onClick={(e) => {
        // The bars are back when you return from a post.
        if (e.target.closest('.timeline-item')) setTimeout(showBars, 250);
      }}
    >
      <div class="timeline-deck deck">
        <header
          ref={headerRef}
          onClick={(e) => {
            // Like the other timelines: tap the header to jump back to the top.
            if (e.target.closest('a, button, input, select')) return;
            deckRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <div class="header-grid">
            <div class="header-side">
              <NavMenu />
              <BackOrHome />
            </div>
            <h1>{title}</h1>
            <div class="header-side">
              {headerEnd}
              {/* The bell is always the right-most icon, like in For You and Home. */}
              {api().authenticated && <NotificationsLink />}
            </div>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}

/** Pick one of `options` ([value, name] pairs, `msg` names), in a row like For You's Feed and Topic. */
export function OptionRow({ label, title, value, options, onChange }) {
  const { _ } = useLingui();
  return (
    <ChipRow label={label} title={title} activeKey={value}>
      {options.map(([v, name]) => (
        <Chip
          key={v}
          active={value === v}
          class="topic"
          onClick={() => onChange(v)}
        >
          {_(name)}
        </Chip>
      ))}
    </ChipRow>
  );
}

export function SortBar(props) {
  const { t } = useLingui();
  return (
    <OptionRow label={t`Sort`} title={t`Which posts come first`} {...props} />
  );
}

/** Whole posts or a compact list; shared by all group pages. */
export function useLayout() {
  const [layout, set] = useState(getLayout);
  useEffect(() => {
    const on = () => set(getLayout());
    window.addEventListener('shoal-layout', on);
    return () => window.removeEventListener('shoal-layout', on);
  }, []);
  return layout;
}

/** Lets a menu close on screen first, then does something that takes a slow phone a while. */
export const afterMenu = (fn) => requestAnimationFrame(() => setTimeout(fn));

/** The ⋯ menu in the header (`children`: more entries). */
export function PageMenu({ children }) {
  const { t } = useLingui();
  const compact = useLayout() === 'compact';
  return (
    <Menu2
      portal
      overflow="auto"
      position="anchor"
      align="end"
      menuButton={
        <button type="button" class="plain4 group-page-menu">
          <Icon icon="more" size="l" alt={t`More`} />
        </button>
      }
    >
      <MenuItem
        type="checkbox"
        checked={compact}
        onClick={() => afterMenu(() => setLayout(compact ? 'card' : 'compact'))}
      >
        <Icon icon="check-circle" />{' '}
        <span class="menu-grow">
          <Trans>Compact list</Trans>
        </span>
      </MenuItem>
      {children}
      <MenuItem onClick={() => (states.showIntro = 'groups')}>
        <Icon icon="info" />{' '}
        <span>
          <Trans>How groups work</Trans>
        </span>
      </MenuItem>
    </Menu2>
  );
}
