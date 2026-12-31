import './groups.css';

// Shoal: /groups/:handle/post/:server/:id: a group post with its comments, in the same window
// as any other post.
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { sortComments } from '@shoal/engine';
import { MenuDivider, MenuHeader, MenuItem } from '@szhsin/react-menu';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import { useParams, useSearchParams } from 'react-router-dom';

import Avatar from '../../components/avatar';
import Icon from '../../components/icon';
import Link from '../../components/link';
import Loader from '../../components/loader';
import Menu2 from '../../components/menu2';
import NameText from '../../components/name-text';
import TranslationBlock from '../../components/translation-block';
import getHTMLText from '../../utils/getHTMLText';
import niceDateTime from '../../utils/nice-date-time';
import useTitle from '../../utils/useTitle';
import { collapseOnHeaderTap } from '../utils/collapse-replies';
import keepPages from '../utils/kept-pages';
import { closePost, onCloseClick, underlayPath } from '../utils/nav-trail';
import { errorText } from '../utils/utils';

import { PostActions, useActions } from './actions';
import { CommentItem, countReplies } from './comments';
import { GroupIcon } from './group-rows';
import { groupPath, personPath, reader } from './lemmy';
import { afterMenu } from './page';
import { asAccount, avatarFallback, openPerson } from './people';
import { PostBody } from './post-list';

const COMMENT_SORTS = [
  ['Hot', msg`Hot`],
  ['Top', msg`Top`],
  ['New', msg`New`],
  ['Old', msg`Old`],
];

const OPEN_ALL_LIMIT = 10;

/** The post itself, laid out like the main post of a Mastodon thread. */
function HeroPost({ post }) {
  const [translate, setTranslate] = useState(false);
  const a = useActions(post.apId, {
    ask: true,
    group: post.community.handle,
  });
  const author = asAccount(post.author);
  const openAuthor = (e) => {
    e.preventDefault();
    openPerson(post.author);
  };
  return (
    <li class="hero">
      <div class="status-focus" tabIndex={0}>
        <article class="status large">
          <a
            href={`#${personPath(post.author.handle)}`}
            tabIndex={-1}
            onClick={openAuthor}
          >
            <Avatar url={author.avatar} size="xxl" alt="" />
          </a>
          <div class="container">
            <div class="meta">
              <span class="meta-name">
                <span class="meta-name-inner">
                  <NameText account={author} showAcct onClick={openAuthor} />
                </span>
              </span>
            </div>
            <PostBody post={post} large>
              {translate && (
                <TranslationBlock
                  forceTranslate
                  text={`${post.title}\n\n${getHTMLText(post.body)}`.trim()}
                />
              )}
            </PostBody>
            <div class="extra-meta">
              <a href={post.apId} target="_blank" rel="noopener">
                <time class="created" datetime={post.published}>
                  {niceDateTime(post.published)}
                </time>
              </a>{' '}
              &bull;{' '}
              <Link
                to={groupPath(post.community.handle)}
                class="group-post-group"
              >
                <GroupIcon src={post.community.icon} size={16} />{' '}
                {post.community.title || post.community.handle}
              </Link>
            </div>
            <PostActions
              post={post}
              a={a}
              large
              onTranslate={() => setTranslate(true)}
            />
          </div>
        </article>
      </div>
    </li>
  );
}

/** The ⋯ at the top of a post window. */
function PostWindowMenu({ sort, onSort, onReload, scroller }) {
  const { t, _ } = useLingui();
  return (
    <Menu2
      align="end"
      // Inside the post window, else opening the menu makes it jump (as in Phanpy).
      portal={{ target: scroller?.current }}
      menuButton={
        <button type="button" class="plain4 group-post-menu" title={t`More`}>
          <Icon icon="more" size="l" alt={t`More`} />
        </button>
      }
    >
      <MenuItem onClick={onReload}>
        <Icon icon="refresh" />{' '}
        <span>
          <Trans>Reload comments</Trans>
        </span>
      </MenuItem>
      <MenuDivider />
      <MenuHeader className="plain">
        <Trans>Sort comments</Trans>
      </MenuHeader>
      {COMMENT_SORTS.map(([v, l]) => (
        <MenuItem
          key={v}
          type="checkbox"
          checked={v === sort}
          onClick={() => afterMenu(() => onSort(v))}
        >
          <Icon icon="check-circle" /> <span class="menu-grow">{_(l)}</span>
        </MenuItem>
      ))}
    </Menu2>
  );
}

const keptPosts = keepPages(); // { post, comments, scrollTop }

/**
 * A group post opens like a normal post: a window over the page you came from, which
 * stays where it was underneath.
 */
export default function GroupPostPage() {
  const { t } = useLingui();
  const { handle: rawHandle, server: rawServer, id } = useParams();
  const handle = decodeURIComponent(rawHandle || '');
  const server = decodeURIComponent(rawServer || '');
  const key = `${server}/${id}`;
  const [params, setParams] = useSearchParams();
  const sort = params.get('sort') || 'Hot';
  const [post, setPost] = useState(() => keptPosts.get(key)?.post || null);
  const [loaded, setLoaded] = useState(
    () => keptPosts.get(key)?.comments || null,
  );
  const comments = useMemo(
    () => loaded && sortComments(loaded, sort),
    [loaded, sort],
  );
  const setSort = (v) =>
    setParams(v === 'Hot' ? {} : { sort: v }, { replace: true });
  const [error, setError] = useState(null);
  const [commentsFailed, setCommentsFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const closeLink = underlayPath();
  const deckRef = useRef(null);
  useTitle(post?.title || t`Post`, `/groups/${handle}/post/${server}/${id}`);

  // Answers for a post you already left are ignored (a slow server could answer late).
  useEffect(() => {
    let alive = true;
    setError(null);
    const kept = keptPosts.get(key)?.post;
    setPost(kept || null);
    if (kept) return;
    reader
      .post(server, Number(id))
      .then((p) => {
        if (!alive) return;
        setPost(p);
        if (p) keptPosts.keep(key, { post: p });
      })
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [key]);
  useEffect(() => {
    let alive = true;
    const kept = tick ? null : keptPosts.get(key)?.comments;
    setLoaded(kept || null);
    setCommentsFailed(false);
    if (kept) return;
    reader
      .comments(server, Number(id))
      .then((c) => {
        if (!alive) return;
        setLoaded(c);
        keptPosts.keep(key, { comments: c });
      })
      .catch(() => alive && setCommentsFailed(true));
    return () => {
      alive = false;
    };
  }, [key, tick]);
  useLayoutEffect(() => {
    const el = deckRef.current;
    if (!el) return;
    const top = keptPosts.get(key)?.scrollTop || 0;
    el.scrollTo({ top, behavior: 'instant' });
    if (!top) keptPosts.update(key, { scrollTop: 0 }); // opened anew
    const onScroll = () => {
      if (el.isConnected) keptPosts.update(key, { scrollTop: el.scrollTop });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [key]);

  // Like the normal post window: the page underneath is inert, Esc closes.
  useEffect(() => {
    const decks = document.querySelectorAll('.deck-container');
    decks.forEach((d) => d.setAttribute('inert', ''));
    const onKey = (e) => {
      if (
        e.key !== 'Escape' ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      )
        return;
      // An open menu or picture closes first.
      if (document.querySelector('#modal-container > *, .szh-menu')) return;
      closePost();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      decks.forEach((d) => d.removeAttribute('inert'));
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const total = comments
    ? comments.reduce((n, c) => n + 1 + countReplies(c), 0)
    : 0;
  return (
    <div class="deck-backdrop">
      <Link to={closeLink} onClick={onCloseClick} />
      <div
        class="status-deck deck contained group-post-deck"
        tabIndex="-1"
        ref={deckRef}
      >
        <header
          onClick={(e) => {
            if (e.target.closest('a, button')) return;
            deckRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <div class="header-grid header-grid-2">
            <h1>
              <Link to={groupPath(handle)} class="group-title-link">
                {post && <GroupIcon src={post.community.icon} size={24} />} !
                {handle.split('@')[0]}
              </Link>
            </h1>
            <div class="header-side">
              <PostWindowMenu
                sort={sort}
                onSort={setSort}
                onReload={() => setTick((t) => t + 1)}
                scroller={deckRef}
              />
              <Link
                class="button plain4 deck-close"
                to={closeLink}
                onClick={onCloseClick}
              >
                <Icon icon="x" size="xl" alt={t`Close`} />
              </Link>
            </div>
          </div>
        </header>
        {error && (
          <p class="group-error">
            <Icon icon="alert" size="s" /> {error}
          </p>
        )}
        {!post ? (
          !error && (
            <p class="ui-state">
              <Loader abrupt />
            </p>
          )
        ) : (
          <ul
            class="timeline flat contextual grow group-thread"
            onClickCapture={collapseOnHeaderTap}
            onErrorCapture={avatarFallback}
          >
            <HeroPost post={post} />
            {commentsFailed ? (
              <li class="group-comments-state">
                <p class="ui-state">
                  <Trans>
                    Couldn’t load comments.{' '}
                    <button
                      type="button"
                      class="plain6 small"
                      onClick={() => setTick((t) => t + 1)}
                    >
                      Try again
                    </button>
                  </Trans>
                </p>
              </li>
            ) : comments === null ? (
              <li class="group-comments-state">
                <p class="ui-state">
                  <Loader abrupt />
                </p>
              </li>
            ) : comments.length ? (
              comments.map((c) => (
                <CommentItem
                  key={c.id}
                  c={c}
                  op={post.author.handle}
                  openAll={total < OPEN_ALL_LIMIT}
                />
              ))
            ) : (
              <li class="group-comments-state">
                <p class="ui-state insignificant">
                  <Trans>No comments yet. Be the first!</Trans>
                </p>
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
