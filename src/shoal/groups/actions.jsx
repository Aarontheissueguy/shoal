// Shoal: the buttons and the ⋯ menu of posts and comments in groups.
import { plural, t } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuDivider, MenuHeader, MenuItem } from '@szhsin/react-menu';
import { useEffect, useState } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import MenuConfirm from '../../components/menu-confirm';
import Menu2 from '../../components/menu2';
import StatusButton from '../../components/status-button';
import { api } from '../../utils/api';
import escapeHTML from '../../utils/escape-html';
import getDomain from '../../utils/get-domain';
import getHTMLText from '../../utils/getHTMLText';
import shortenNumber from '../../utils/shorten-number';
import showToast from '../../utils/show-toast';
import states from '../../utils/states';
import {
  knownOnHome,
  openOnHome,
  replyTo,
  resolveOnHome,
  setBookmarked,
  setBoosted,
  setLiked,
} from '../utils/home-server';
import { errorText } from '../utils/utils';

/**
 * Like, boost, save and reply from your Mastodon account. The heart only stands for Mastodon:
 * your like and the likes your server knows of. Lemmy's votes are shown by <Upvotes>.
 * `ask`: look the post up on your server (once it's been open for a moment), so the heart is
 * right even if Shoal hasn't seen your like. Not for lists: that would be a request per post.
 */
export function useActions(apId, { ask = false } = {}) {
  const { t } = useLingui();
  const { authenticated } = api();
  const read = () => {
    const s = authenticated ? knownOnHome(apId) : null;
    return {
      liked: !!s?.favourited,
      boosted: !!s?.reblogged,
      bookmarked: !!s?.bookmarked,
      likes: s?.favouritesCount || 0,
    };
  };
  const [state, setState] = useState(read);
  const [busy, setBusy] = useState(''); // 'like' | 'boost' | 'save' | 'reply'
  useEffect(() => {
    setState(read());
    if (!ask || !authenticated) return;
    const timer = setTimeout(() => {
      resolveOnHome(apId)
        .then(() => setState(read()))
        .catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [apId]);
  const run = (what, fn) => async (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (!authenticated) return showToast(t`Log in to do that`);
    setBusy(what);
    try {
      await fn();
      setState(read());
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy('');
    }
  };
  // `on`: what you see is what you change. An empty heart never takes a like away.
  return {
    ...state,
    authenticated,
    busy,
    like: run('like', () => setLiked(apId, { on: !state.liked })),
    boost: run('boost', () => setBoosted(apId, { on: !state.boosted })),
    save: run('save', () => setBookmarked(apId, { on: !state.bookmarked })),
    reply: run('reply', () => replyTo(apId)),
  };
}

const votesText = ({ upvotes, downvotes }) =>
  [
    plural(upvotes, { one: '# upvote on Lemmy', other: '# upvotes on Lemmy' }),
    downvotes && plural(downvotes, { one: '# downvote', other: '# downvotes' }),
  ]
    .filter(Boolean)
    .join(', ');

const explainVotes = () =>
  showToast(t`Upvotes come from Lemmy. With Mastodon you can only like (♥).`);

/** Lemmy's votes. Tapping them says why you can't: your like counts as an upvote there. */
export function Upvotes({ item, size = 'l', class: className = '' }) {
  const { t } = useLingui();
  const { hidePostMetrics } = useSnapshot(states).settings;
  if (hidePostMetrics || !item.upvotes) return null;
  return (
    <button
      type="button"
      class={`plain group-upvotes ${className}`}
      title={votesText(item)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        explainVotes();
      }}
    >
      <Icon icon="arrow-up" size={size} alt={t`Upvotes`} />{' '}
      {shortenNumber(item.upvotes)}
    </button>
  );
}

const openHere = async (apId) => {
  try {
    await openOnHome(apId);
  } catch (e) {
    showToast(errorText(e));
  }
};

const copy = (text, done) =>
  navigator.clipboard
    .writeText(text)
    .then(() => showToast(done))
    .catch(() => showToast(t`Unable to copy`));

/** Menus in a post window go above it, like the ones of other posts. */
export const menuOverPost = { style: { zIndex: 1001 } };

/**
 * What the ⋯ of a post or comment opens, laid out like the menu of any other post.
 * `controls`: with reply, boost, like and save on top, where there are no buttons for them.
 */
export function ItemMenu({ item, a, controls, onTranslate }) {
  const { t } = useLingui();
  const { contentTranslation } = useSnapshot(states).settings;
  const url = item.apId;
  const text = getHTMLText(
    `${item.title ? `<p>${escapeHTML(item.title)}</p>` : ''}${item.body || ''}`,
    { truncateLinks: false },
  ).trim();
  return (
    <>
      {controls && a.authenticated && (
        <>
          <div class="menu-control-group-horizontal status-menu">
            <MenuItem onClick={() => a.reply()}>
              <Icon icon="comment" />{' '}
              <span>
                <Trans>Reply</Trans>
              </span>
            </MenuItem>
            <MenuConfirm
              subMenu
              disabled={a.busy === 'boost'}
              confirmLabel={
                <>
                  <Icon icon="rocket" />
                  <span>{a.boosted ? t`Unboost` : t`Boost`}</span>
                </>
              }
              className={`menu-reblog ${a.boosted ? 'checked' : ''}`}
              onClick={() => a.boost()}
            >
              <Icon icon="rocket" />{' '}
              <span>{a.boosted ? t`Unboost` : t`Boost…`}</span>
            </MenuConfirm>
            <MenuItem
              className={`menu-favourite ${a.liked ? 'checked' : ''}`}
              onClick={() => a.like()}
            >
              <Icon icon="heart" /> <span>{a.liked ? t`Unlike` : t`Like`}</span>
            </MenuItem>
            <MenuItem
              className={`menu-bookmark ${a.bookmarked ? 'checked' : ''}`}
              onClick={() => a.save()}
            >
              <Icon icon="bookmark" />{' '}
              <span>{a.bookmarked ? t`Unsave` : t`Save`}</span>
            </MenuItem>
          </div>
          <MenuDivider />
        </>
      )}
      {onTranslate && contentTranslation && !!text && (
        <MenuItem onClick={onTranslate}>
          <Icon icon="translate" />{' '}
          <span>
            <Trans>Translate</Trans>
          </span>
        </MenuItem>
      )}
      {!!text && (
        <MenuItem onClick={() => copy(text, t`Text copied`)}>
          <Icon icon="clipboard" />{' '}
          <span>
            <Trans>Copy text</Trans>
          </span>
        </MenuItem>
      )}
      {a.authenticated && (
        <MenuItem onClick={() => openHere(url)}>
          <Icon icon="transfer" />{' '}
          <span>
            <Trans>Open as a Mastodon thread</Trans>
          </span>
        </MenuItem>
      )}
      <MenuDivider />
      {item.upvotes + item.downvotes > 0 && (
        <MenuHeader className="plain">{votesText(item)}</MenuHeader>
      )}
      <MenuItem href={url} target="_blank" rel="noopener">
        <Icon icon="external" />{' '}
        <span>
          <Trans>Open on {getDomain(url)}</Trans>
        </span>
      </MenuItem>
      <div class="menu-horizontal">
        <MenuItem onClick={() => copy(url, t`Link copied`)}>
          <Icon icon="link" />{' '}
          <span>
            <Trans>Copy</Trans>
          </span>
        </MenuItem>
        {!!navigator.canShare?.({ url }) && (
          <MenuItem onClick={() => navigator.share({ url }).catch(() => {})}>
            <Icon icon="share" />{' '}
            <span>
              <Trans>Share…</Trans>
            </span>
          </MenuItem>
        )}
      </div>
    </>
  );
}

/**
 * The row of buttons under a post, the same as in the other timelines. `large`: under the
 * opened post, where it isn't inside a link and offers to translate.
 */
export function PostActions({ post, a, large, onTranslate }) {
  const { t } = useLingui();
  const { hidePostMetrics } = useSnapshot(states).settings;
  return (
    <div
      class={`actions group-actions ${large ? '' : 'inline-actions'}`}
      onClick={
        large
          ? undefined
          : (e) => {
              // This row sits inside the post's link; its buttons and menus don't open the post.
              e.preventDefault();
              e.stopPropagation();
            }
      }
    >
      <div class="action has-count">
        <StatusButton
          title={t`Comment`}
          alt={t`Comments`}
          class="reply-button"
          icon="comment"
          count={post.comments}
          disabled={a.busy === 'reply'}
          onClick={a.reply}
        />
      </div>
      {a.authenticated && (
        <div class="action has-count">
          <MenuConfirm
            disabled={a.busy === 'boost'}
            onClick={() => {
              a.boost();
            }}
            confirmLabel={
              <>
                <Icon icon="rocket" />
                <span>{a.boosted ? t`Unboost` : t`Boost`}</span>
              </>
            }
          >
            <StatusButton
              checked={a.boosted}
              title={[t`Boost…`, t`Unboost`]}
              alt={[t`Boost`, t`Boosted`]}
              class="reblog-button"
              icon="rocket"
              disabled={a.busy === 'boost'}
            />
          </MenuConfirm>
        </div>
      )}
      <div class="action has-count">
        <StatusButton
          checked={a.liked}
          title={[t`Like`, t`Unlike`]}
          alt={[t`Like`, t`Liked`]}
          class="favourite-button"
          icon="heart"
          count={a.likes}
          disabled={a.busy === 'like'}
          onClick={a.like}
        />
      </div>
      {!!post.upvotes && !hidePostMetrics && (
        <div class="action has-count">
          <StatusButton
            title={votesText(post)}
            alt={t`Upvotes`}
            class="upvotes-button"
            icon="arrow-up"
            count={post.upvotes}
            onClick={explainVotes}
          />
        </div>
      )}
      <div class="spacer" />
      {a.authenticated && (
        <div class="action">
          <StatusButton
            checked={a.bookmarked}
            title={[t`Save`, t`Remove from saved`]}
            alt={[t`Save`, t`Saved`]}
            class="bookmark-button"
            icon="bookmark"
            disabled={a.busy === 'save'}
            onClick={a.save}
          />
        </div>
      )}
      <Menu2
        portal={{ target: document.body }}
        containerProps={large ? menuOverPost : undefined}
        align="end"
        gap={4}
        overflow="auto"
        viewScroll="close"
        menuButton={
          <div class="action">
            <button type="button" title={t`More`} class="plain more-button">
              <Icon icon="more2" size="l" alt={t`More`} />
            </button>
          </div>
        }
      >
        <ItemMenu item={post} a={a} onTranslate={onTranslate} />
      </Menu2>
    </div>
  );
}
