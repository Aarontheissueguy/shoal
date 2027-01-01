// Shoal Watch: one video on screen, with its author, details and buttons.
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { useState } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Loader from '../../components/loader';
import RelativeTime from '../../components/relative-time';
import { api } from '../../utils/api';
import getHTMLText from '../../utils/getHTMLText';
import shortenNumber from '../../utils/shorten-number';
import showToast from '../../utils/show-toast';
import states from '../../utils/states';
import { WatchFollow } from '../components/quick-follow';
import { setBoosted, setLiked } from '../utils/home-server';
import { errorText } from '../utils/utils';

import { authorOf, localId, sourceLabel, uriOf, videoOf } from './video';

export function WatchItem({
  r,
  index,
  near,
  revealed,
  onReveal,
  showPlay,
  loading,
  onTogglePlay,
  rail,
  authenticated,
  engine,
}) {
  const { _, t } = useLingui();
  const c = r.candidate;
  const [expanded, setExpanded] = useState(false);
  const { postUsernameOnly } = useSnapshot(states).settings;
  // Far from the screen: just an empty frame of the right height (keeps the page light).
  if (!near)
    return <section class="watch-item" data-index={index} data-key={c.key} />;
  const s = c.status;
  const v = videoOf(s);
  const caption = getHTMLText(s.content);
  const name =
    (!postUsernameOnly && s.account.displayName) || s.account.username;
  const isAi = !!s._loops?.aiGenerated;
  return (
    <section class="watch-item" data-index={index} data-key={c.key}>
      <div class="watch-player">
        {v?.previewUrl && (
          <img
            class={`watch-poster ${revealed ? '' : 'blurred'}`}
            src={v.previewUrl}
            alt=""
            loading="lazy"
          />
        )}
        {/* The shared player is moved in here while this video is on screen. */}
        <div class="watch-slot" onClick={revealed ? onTogglePlay : undefined} />
        {!revealed && (
          <button type="button" class="watch-reveal" onClick={onReveal}>
            <Icon icon="eye-open" size="xl" />
            <span>
              {s.spoilerText
                ? t`Content warning: ${s.spoilerText}`
                : t`Sensitive video`}
            </span>
            <small>
              <Trans>Tap to show</Trans>
            </small>
          </button>
        )}
        {revealed && loading && (
          <div class="watch-loading">
            <Loader abrupt />
          </div>
        )}
        {revealed && showPlay && (
          <button
            type="button"
            class="watch-play"
            onClick={onTogglePlay}
            aria-label={t`Play`}
          >
            <Icon icon="play" size="xxl" />
          </button>
        )}
        <div class="watch-overlay">
          <div class="watch-info">
            <div class="watch-author">
              <a
                href={s.account.url}
                target="_blank"
                rel="noopener"
                class="watch-name"
                onClick={(e) => {
                  // Open the profile in Shoal (looked up through your Mastodon server), not on its own site.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)
                    return;
                  e.preventDefault();
                  states.showAccount = authorOf(c);
                }}
              >
                {s.account.avatar && (
                  <img src={s.account.avatar} alt="" width="32" height="32" />
                )}
                <b class="should-cloak">{name}</b>
                {expanded && (
                  <span class="watch-acct should-cloak">@{s.account.acct}</span>
                )}
              </a>
              {authenticated && !r.inNetwork && (
                <WatchFollow acct={authorOf(c)} engine={engine} />
              )}
              <button
                type="button"
                class="watch-details"
                aria-expanded={expanded}
                title={expanded ? t`Hide details` : t`Show details`}
                onClick={() => setExpanded(!expanded)}
              >
                <Icon
                  icon="chevron-down"
                  alt={expanded ? t`Hide details` : t`Show details`}
                />
              </button>
            </div>
            {expanded && (
              <>
                {!!caption && (
                  <p class="watch-caption should-cloak">{caption}</p>
                )}
                <div class="watch-meta">
                  <a
                    class="watch-pill strong"
                    href={s.url || s.uri}
                    target="_blank"
                    rel="noopener"
                    title={t`Open where it was posted`}
                  >
                    {sourceLabel(c)} <Icon icon="external" size="s" alt="" />
                  </a>
                  {!r.inNetwork && (
                    <span class="watch-pill">
                      <Trans>Discover</Trans>
                    </span>
                  )}
                  {isAi && (
                    <span class="watch-pill ai">
                      <Trans>AI-generated</Trans>
                    </span>
                  )}
                  {(r.reasons || []).map((x) => (
                    <span class="watch-pill" key={x.feature + x.icon}>
                      <Icon icon={x.icon} size="s" /> {_(x.text)}
                    </span>
                  ))}
                  <span class="watch-time">
                    <RelativeTime datetime={s.createdAt} format="micro" />
                  </span>
                </div>
              </>
            )}
          </div>
          {rail}
        </div>
      </div>
    </section>
  );
}

/** The buttons: like, comments, boost, and ⋯ for everything else. */
export function Rail({
  r,
  authenticated,
  commentsOpen,
  onComments,
  panel,
  onPanel,
}) {
  const { t } = useLingui();
  const { hidePostMetrics } = useSnapshot(states).settings;
  const s = r.candidate.status;
  return (
    <div class="watch-rail">
      <ReactionButton
        key={`like ${r.candidate.key}`}
        c={r.candidate}
        {...LIKE}
      />
      <button
        type="button"
        class={`watch-act ${commentsOpen ? 'open' : ''}`}
        onClick={onComments}
        title={t`Comments`}
      >
        <Icon icon="comment" size="xl" alt={t`Comments`} />
        {!hidePostMetrics && <span>{shortenNumber(s.repliesCount || 0)}</span>}
      </button>
      {authenticated && (
        <ReactionButton
          key={`boost ${r.candidate.key}`}
          c={r.candidate}
          {...BOOST}
        />
      )}
      <button
        type="button"
        class={`watch-act watch-more ${panel ? 'open' : ''}`}
        onClick={onPanel}
        aria-expanded={panel}
        title={t`Feeds, topics and more`}
      >
        <Icon icon="more2" size="xl" alt={t`Feeds, topics and more`} />
      </button>
    </div>
  );
}

const LIKE = {
  icon: 'heart',
  label: msg`Like`,
  undoLabel: msg`Unlike`,
  activeClass: 'liked',
  flag: 'favourited',
  count: 'favouritesCount',
  apply: setLiked,
};
const BOOST = {
  icon: 'rocket',
  label: msg`Boost`,
  undoLabel: msg`Unboost`,
  activeClass: 'boosted',
  flag: 'reblogged',
  count: 'reblogsCount',
  apply: setBoosted,
};
function ReactionButton({
  c,
  icon,
  label,
  undoLabel,
  activeClass,
  flag,
  count,
  apply,
}) {
  const { _, t } = useLingui();
  const [busy, setBusy] = useState(false);
  const { hidePostMetrics } = useSnapshot(states).settings;
  const { status } = c;
  const on = !!status[flag];
  return (
    <button
      type="button"
      class={`watch-act ${on ? activeClass : ''} ${busy ? 'busy' : ''}`}
      disabled={busy}
      title={busy ? t`Waiting for your server…` : _(on ? undoLabel : label)}
      onClick={async () => {
        if (!api().authenticated) return showToast(t`Log in to do that`);
        setBusy(true);
        try {
          const next = await apply(uriOf(c), { on: !on, id: localId(c) });
          // Kept with the video (it's drawn again when you scroll back).
          if (next !== on) {
            status[count] = Math.max(0, (status[count] || 0) + (next ? 1 : -1));
            status[flag] = next;
          }
        } catch (e) {
          showToast(errorText(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Icon icon={icon} size="xl" alt={_(label)} />
      {!hidePostMetrics && <span>{shortenNumber(status[count] || 0)}</span>}
    </button>
  );
}
