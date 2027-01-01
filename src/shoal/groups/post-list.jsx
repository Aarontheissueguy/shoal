// Shoal: lists of group posts. They look like the posts in every other timeline.
import { Trans, useLingui } from '@lingui/react/macro';
import { linkMedia } from '@shoal/engine';
import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { InView } from 'react-intersection-observer';
import { useLocation } from 'react-router-dom';
import { useSnapshot } from 'valtio';

import Avatar from '../../components/avatar';
import Icon from '../../components/icon';
import Link from '../../components/link';
import Loader from '../../components/loader';
import Media from '../../components/media';
import NameText from '../../components/name-text';
import RelativeTime from '../../components/relative-time';
import Status from '../../components/status';
import StatusCard from '../../components/status-card';
import { getPreferences } from '../../utils/api';
import getHTMLText from '../../utils/getHTMLText';
import shortenNumber from '../../utils/shorten-number';
import states from '../../utils/states';
import useTruncated from '../../utils/useTruncated';
import { isRevisiting } from '../utils/nav-trail';

import { PostActions, Upvotes, useActions } from './actions';
import AutoTranslation from './auto-translation';
import { GroupIcon } from './group-rows';
import { cached, groupPath, postPath, prefetchPost, remember } from './lemmy';
import { lastSeenPost, useLayout } from './page';
import { asAccount, avatarFallback, openPerson } from './people';

/** The text of a post or comment on one line. */
export const plainText = (html) => getHTMLText(html).replace(/\s+/g, ' ');

/** An NSFW picture stays behind this button, like a sensitive one on Mastodon. */
const HiddenMedia = ({ shown, onToggle }) => {
  const { t } = useLingui();
  return (
    <button
      type="button"
      class={`light spoiler-media-button ${shown ? 'spoiling' : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <Icon icon={shown ? 'eye-open' : 'eye-close'} />{' '}
      <span>{shown ? t`Show less` : t`Show media`}</span>
    </button>
  );
};

/** Whether a post's picture waits for that button: your server's media preference decides. */
function concealsMedia(post) {
  const pref = getPreferences()['reading:expand:media']?.toLowerCase();
  return pref === 'hide_all' || (post.nsfw && pref !== 'show_all');
}

/** A link that shows as a picture or video in the post. */
const playable = (post) => linkMedia(post.url, post.embed);

/**
 * What a post says and shows: title and text, then the picture or the link. The same in lists
 * and in the opened post (`large`; `children` go below its text).
 */
export function PostBody({ post, large, children }) {
  const { t } = useLingui();
  const [showMedia, setShowMedia] = useState(false);
  const textRef = useTruncated();
  const conceals = concealsMedia(post);
  const hidden = conceals && !showMedia;
  const image = post.image && {
    id: post.apId,
    type: 'image',
    url: post.image,
    previewUrl: (!large && post.thumbnail) || post.image,
  };
  return (
    <div
      class={`content-container ${conceals ? 'has-spoiler' : ''} ${showMedia ? 'show-media' : ''}`}
    >
      <div
        class="content"
        ref={large ? undefined : textRef}
        data-read-more={t`Read more →`}
      >
        <div class="inner-content" dir="auto">
          <PostTitle post={post} />
          {!!post.body && (
            <div dangerouslySetInnerHTML={{ __html: post.body }} />
          )}
        </div>
      </div>
      <AutoTranslation post={post} large={large} />
      {children}
      {conceals && !!(image || post.thumbnail || playable(post)) && (
        <HiddenMedia
          shown={showMedia}
          onToggle={() => setShowMedia(!showMedia)}
        />
      )}
      {image ? (
        <div class="media-container media-eq1">
          <Media
            media={image}
            to={large ? undefined : postPath(post)}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              states.showMediaModal = {
                mediaAttachments: [image],
                mediaIndex: 0,
              };
            }}
          />
        </div>
      ) : (
        !!post.url && (
          <StatusCard
            card={{
              url: post.url,
              title: post.url.replace(/^https?:\/\/(www\.)?|\/$/g, ''),
              // An NSFW preview waits for the button too.
              image: hidden ? null : post.thumbnail,
              type: 'link',
              embedUrl: post.embed,
            }}
            hideMedia={hidden}
          />
        )
      )}
    </div>
  );
}

function PostTitle({ post }) {
  return (
    <p class="group-title">
      {post.nsfw && (
        <span class="group-nsfw">
          <Trans>NSFW</Trans>
        </span>
      )}
      <strong>{post.title}</strong>
    </p>
  );
}

/** A post in a list. It looks like the posts in every other timeline. */
export const PostItem = memo(function PostItem({
  post,
  layout,
  showGroup = true,
}) {
  const { t } = useLingui();
  const a = useActions(post.apId);
  const { inlineActions, hidePostMetrics, postUsernameOnly } =
    useSnapshot(states).settings;
  const author = asAccount(post.author);
  const openAuthor = (e) => {
    e.preventDefault();
    e.stopPropagation();
    openPerson(post.author);
  };
  const { handle, title, icon } = post.community;
  const prefetch = () => prefetchPost(post);
  return (
    <li
      class={`group-post ${showGroup ? 'foryou-item with-reasons' : ''}`}
      data-spot={post.apId}
      onPointerEnter={prefetch}
      onTouchStart={prefetch}
      onErrorCapture={avatarFallback}
    >
      {showGroup && (
        <div class="foryou-reasons">
          <Link
            class="group-link"
            to={groupPath(handle)}
            title={t`Open the !${handle} group`}
          >
            <GroupIcon src={icon} size={16} />
            <span>{title || handle}</span>
          </Link>
        </div>
      )}
      <Link as="div" class="status-link timeline-item" to={postPath(post)}>
        <article class="status medium">
          {post.featured && (
            <div class="status-badge">
              <Icon class="pin" icon="pin" size="s" alt={t`Pinned`} />
            </div>
          )}
          <a href={author.url} tabIndex={-1} onClick={openAuthor}>
            <Avatar url={author.avatar} size="xxl" squircle={author.bot} />
          </a>
          <div class="container">
            <div class="meta">
              <span class="meta-name">
                <span class="meta-name-inner">
                  <NameText
                    account={author}
                    onClick={openAuthor}
                    subtle={postUsernameOnly}
                  />
                </span>
              </span>{' '}
              <span class="time">
                <RelativeTime datetime={post.published} format="micro" />
              </span>
            </div>
            {layout === 'compact' ? (
              <div class="content-container group-compact">
                <PostTitle post={post} />
                {!!post.thumbnail && !concealsMedia(post) && (
                  <img
                    class="group-thumb"
                    src={post.thumbnail}
                    alt=""
                    loading="lazy"
                    onError={(e) => (e.currentTarget.style.display = 'none')}
                  />
                )}
              </div>
            ) : (
              <PostBody post={post} />
            )}
            {a.authenticated && inlineActions ? (
              <PostActions post={post} a={a} />
            ) : (
              !hidePostMetrics && (
                <div class="content-comment-hint insignificant">
                  <Icon icon="comment2" alt={t`Comments`} />{' '}
                  {shortenNumber(post.comments)} &nbsp;
                  <Upvotes item={post} size="m" />
                </div>
              )
            )}
          </div>
        </article>
      </Link>
    </li>
  );
});

/** How long a loaded list (with every page you scrolled through) is kept for going back. */
const LIST_KEEP = 30 * 60_000;
/** With Back you expect the very list you left, so it may be older. */
const LIST_KEEP_BACK = 2 * 60 * 60_000;
const keepFor = () => (isRevisiting() ? LIST_KEEP_BACK : LIST_KEEP);

/**
 * Posts are shown a few at a time while you scroll: with many groups a single page can hold
 * hundreds, and building all of them takes a phone a while, every time you open the tab.
 */
const SHOW = 30;

/** `listKey` says which list it is; a new one loads from the start. */
export function PostList({ load, listKey, showGroup }) {
  const layout = useLayout();
  const key = `list:${listKey}`;
  const saved = cached(key, keepFor());
  const [posts, setPosts] = useState(saved?.posts || []);
  const [state, setState] = useState(saved ? 'default' : 'loading');
  const [page, setPage] = useState(saved?.page || 0); // pages loaded
  const [more, setMore] = useState(saved?.more ?? true);
  const [errorMessage, setErrorMessage] = useState('');
  const loadId = useRef(0);
  // Coming back, the post you were at is there right away, so the page can go to it.
  const { pathname, search } = useLocation();
  const enough = (list) => {
    const last = lastSeenPost(pathname + search);
    const index = last ? list.findIndex((p) => p.apId === last) : -1;
    return Math.max(SHOW, index + 1 + SHOW / 2);
  };
  const [shown, setShown] = useState(() => enough(posts));
  const showMore = () => {
    if (shown < posts.length) setShown(shown + SHOW);
    else loadMore();
  };

  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) setShown(enough(cached(key, keepFor())?.posts || []));
    mounted.current = true;
    const id = ++loadId.current;
    const hit = cached(key, keepFor());
    if (hit) {
      // Shown instantly from this session; nothing to do.
      setPosts(hit.posts);
      setPage(hit.page);
      setMore(hit.more);
      setState('default');
      return;
    }
    setPosts([]);
    setPage(0);
    setMore(true);
    setState('loading');
    load(1)
      .then((list) => {
        if (id !== loadId.current) return;
        setPosts(list);
        setPage(1);
        setMore(list.length >= 10);
        setState('default');
        remember(key, { posts: list, page: 1, more: list.length >= 10 });
      })
      .catch((e) => {
        if (id !== loadId.current) return;
        console.warn(e);
        setErrorMessage(e?.host ? e.message : '');
        setState('error');
      });
  }, [key]);

  async function loadMore() {
    const id = loadId.current;
    setState('loading');
    try {
      const next = await load(page + 1);
      if (id !== loadId.current) return;
      const seen = new Set(posts.map((p) => p.apId));
      const fresh = next.filter((p) => !seen.has(p.apId));
      const all = [...posts, ...fresh];
      setPosts(all);
      setPage(page + 1);
      setMore(fresh.length > 0);
      setState('default');
      remember(key, { posts: all, page: page + 1, more: fresh.length > 0 });
    } catch (e) {
      setState('error');
    }
  }

  return (
    <>
      {!!posts.length && (
        <ul class={`timeline group-posts layout-${layout}`}>
          {posts.slice(0, shown).map((p) => (
            <PostItem
              key={p.apId}
              post={p}
              layout={layout}
              showGroup={showGroup}
            />
          ))}
        </ul>
      )}
      {state === 'loading' ? (
        posts.length ? (
          <p class="ui-state">
            <Loader abrupt />
          </p>
        ) : (
          <PostSkeletons />
        )
      ) : state === 'error' ? (
        errorMessage ? (
          <p class="ui-state insignificant">{errorMessage}</p>
        ) : (
          <p class="ui-state">
            <Trans>
              Couldn’t load posts.{' '}
              <button type="button" class="plain6 small" onClick={loadMore}>
                Try again
              </button>
            </Trans>
          </p>
        )
      ) : !posts.length ? (
        <p class="ui-state insignificant">
          <Trans>No posts here yet.</Trans>
        </p>
      ) : more || shown < posts.length ? (
        <InView
          rootMargin="0px 0px 800px 0px"
          onChange={(v) => v && state === 'default' && showMore()}
        >
          <button
            type="button"
            class="plain block group-more"
            onClick={showMore}
          >
            <Trans>Show more…</Trans>
          </button>
        </InView>
      ) : (
        <p class="ui-state insignificant">
          <Trans>The end.</Trans>
        </p>
      )}
    </>
  );
}

export const PostSkeletons = () => (
  <ul class="timeline" aria-busy="true">
    {Array.from({ length: 5 }).map((_, i) => (
      <li key={i}>
        <Status skeleton />
      </li>
    ))}
  </ul>
);
