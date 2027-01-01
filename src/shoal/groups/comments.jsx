// Shoal: the comments of a group post, as replies in a Mastodon thread.
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { ControlledMenu } from '@szhsin/react-menu';
import { useState } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import Avatar from '../../components/avatar';
import Icon from '../../components/icon';
import NameText from '../../components/name-text';
import RelativeTime from '../../components/relative-time';
import StatusButton from '../../components/status-button';
import TranslationBlock from '../../components/translation-block';
import getHTMLText from '../../utils/getHTMLText';
import safeBoundingBoxPadding from '../../utils/safe-bounding-box-padding';
import shortenNumber from '../../utils/shorten-number';
import states from '../../utils/states';

import { ItemMenu, Upvotes, menuOverPost, useActions } from './actions';
import { asAccount, missingAvatar, openPerson } from './people';
import { plainText } from './post-list';

export function countReplies(c) {
  return c.children.reduce((n, k) => n + 1 + countReplies(k), 0);
}

// Same thresholds as Phanpy's threads: long reply chains start folded.
const MAX_WEIGHT = 5;

const WEIGHT_SEGMENT = 140;

const commentWeight = (c) =>
  Math.max(0.5, plainText(c.body).length / WEIGHT_SEGMENT);

const repliesToggled = {}; // first reply id -> open, for this session (like Phanpy)

/** A comment's replies: open, or folded behind a summary like long Mastodon threads. */
function CommentReplies({ list, op, level, accWeight, openAll }) {
  const totalWeight = list.reduce((n, k) => n + commentWeight(k), accWeight);
  const total = list.length + list.reduce((n, k) => n + countReplies(k), 0);
  const open =
    openAll ||
    totalWeight <= MAX_WEIGHT ||
    (level === 1 && list.length === 1 && commentWeight(list[0]) < 2);
  const [isOpen, setIsOpen] = useState(open || !!repliesToggled[list[0].id]);
  const authors = list
    .map((k) => k.author)
    .filter((a, i, arr) => arr.findIndex((b) => b.handle === a.handle) === i)
    .slice(0, 3);
  const items = (
    <ul>
      {list.map((k) => (
        <CommentItem
          key={k.id}
          c={k}
          op={op}
          level={level + 1}
          accWeight={open ? totalWeight : commentWeight(k)}
          openAll={openAll}
        />
      ))}
    </ul>
  );
  const attrs = {
    class: 'replies',
    style: { '--comments-level': level },
    'data-comments-level': level,
    'data-comments-level-overflow': level > 4,
  };
  if (open) return <div {...attrs}>{items}</div>;
  return (
    <details
      {...attrs}
      open={isOpen}
      onToggle={(e) => {
        setIsOpen(e.currentTarget.open);
        repliesToggled[list[0].id] = e.currentTarget.open;
      }}
    >
      <summary class="replies-summary">
        <span class="avatars">
          {authors.map((a) => (
            <Avatar
              key={a.handle}
              url={a.avatar || missingAvatar()}
              title={a.displayName}
            />
          ))}
        </span>
        <span class="replies-counts">
          <b>
            {list.length === 1
              ? '1 reply'
              : `${shortenNumber(list.length)} replies`}
          </b>
          {total > list.length && (
            <>
              {' '}
              &middot;{' '}
              <span>
                <Plural
                  value={total}
                  one="# comment"
                  other={`${shortenNumber(total)} comments`}
                />
              </span>
            </>
          )}
        </span>
        <Icon icon="chevron-down" class="replies-summary-chevron" />
      </summary>
      {isOpen && items}
    </details>
  );
}

/**
 * Lemmy comments rendered like replies in a Mastodon thread: Phanpy's markup, avatars,
 * thread lines, the hover/tap action bar and folded long chains. Tap the empty space
 * next to a name to collapse a comment and its replies.
 */
export function CommentItem({
  c,
  op,
  level = 1,
  accWeight = 0,
  openAll = false,
}) {
  const { t } = useLingui();
  const a = useActions(c.apId);
  const { postUsernameOnly } = useSnapshot(states).settings;
  const [menu, setMenu] = useState(null); // how the ⋯ menu is placed, while it's open
  const { from, ...placement } = menu || {};
  const [translate, setTranslate] = useState(false);
  const openMenu = (e, props) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(props);
  };
  return (
    <li class={level === 1 ? 'descendant' : ''} data-spot={c.id}>
      <div class="status-focus" tabIndex={0}>
        <article
          class={`status small ${menu ? 'status-menu-open' : ''}`}
          onContextMenu={(e) => {
            // Long press or right click, except on links and selected text
            if (c.deleted || e.metaKey) return;
            if (e.target.closest('a[href^="http"]')) return;
            if (window.getSelection?.().toString()) return;
            openMenu(e, {
              anchorPoint: { x: e.clientX, y: e.clientY },
              direction: 'right',
            });
          }}
        >
          {menu && (
            <ControlledMenu
              state="open"
              {...placement}
              onClose={() => setMenu(null)}
              portal={{ target: document.body }}
              containerProps={{
                ...menuOverPost,
                onClick: (e) => {
                  if (e.target === e.currentTarget) setMenu(null);
                },
              }}
              overflow="auto"
              boundingBoxPadding={safeBoundingBoxPadding()}
              unmountOnClose
            >
              <ItemMenu
                item={c}
                a={a}
                controls
                onTranslate={() => setTranslate(true)}
              />
            </ControlledMenu>
          )}
          {!c.deleted && a.authenticated && (
            <div class={`status-actions ${from === 'actions' ? 'open' : ''}`}>
              <StatusButton
                size="s"
                iconSize="m"
                title={t`Reply`}
                alt={t`Reply`}
                class="reply-button"
                icon="comment"
                disabled={a.busy === 'reply'}
                onClick={a.reply}
              />
              <StatusButton
                size="s"
                iconSize="m"
                checked={a.liked}
                title={[t`Like`, t`Unlike`]}
                alt={[t`Like`, t`Liked`]}
                class="favourite-button"
                icon="heart"
                count={a.likes}
                disabled={a.busy === 'like'}
                onClick={a.like}
              />
              <button
                type="button"
                title={t`More`}
                class="plain more-button"
                onClick={(e) =>
                  openMenu(e, {
                    from: 'actions',
                    anchorRef: { current: e.currentTarget },
                    align: 'start',
                    direction: 'left',
                    gap: 0,
                    shift: -8,
                  })
                }
              >
                <Icon icon="more2" size="m" alt={t`More`} />
              </button>
            </div>
          )}
          <div class="container">
            <div class="meta">
              <span class="meta-name">
                <span class="meta-name-inner">
                  <NameText
                    account={asAccount(c.author)}
                    showAvatar
                    subtle={postUsernameOnly}
                    onClick={() => openPerson(c.author)}
                  />
                </span>
                {c.author.handle === op && (
                  <span class="group-op">
                    <Trans>OP</Trans>
                  </span>
                )}
              </span>{' '}
              <Upvotes item={c} size="s" class="group-comment-score" />
              {c.deleted ? (
                <span class="time">
                  <RelativeTime datetime={c.published} format="micro" />
                </span>
              ) : (
                <a
                  class={`time ${from === 'time' ? 'is-open' : ''}`}
                  href={c.apId}
                  target="_blank"
                  rel="noopener"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
                      return;
                    openMenu(e, {
                      from: 'time',
                      anchorRef: { current: e.currentTarget },
                      align: 'end',
                      direction: 'bottom',
                      gap: 4,
                    });
                  }}
                >
                  <RelativeTime datetime={c.published} format="micro" />
                  <Icon icon="more2" class="more" alt={t`More`} />
                </a>
              )}
            </div>
            <div class="content-container">
              <div class="content">
                <div
                  class="inner-content"
                  dir="auto"
                  dangerouslySetInnerHTML={{
                    __html: c.deleted ? '<p><i>deleted</i></p>' : c.body,
                  }}
                />
              </div>
              {translate && (
                <TranslationBlock forceTranslate text={getHTMLText(c.body)} />
              )}
            </div>
          </div>
        </article>
      </div>
      {!!c.children.length && (
        <CommentReplies
          list={c.children}
          op={op}
          level={level}
          accWeight={accWeight || commentWeight(c)}
          openAll={openAll}
        />
      )}
    </li>
  );
}
