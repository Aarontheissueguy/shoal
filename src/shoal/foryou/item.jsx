import './item.css';

// Shoal: a For You post in the timeline (its <li>), with the "why am I seeing this" bar:
// group, Discover badge and reasons. Marks the post as seen, and learns from what you do
// with it.
import { plural } from '@lingui/core/macro';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { InView } from 'react-intersection-observer';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Link from '../../components/link';
import shortenNumber from '../../utils/shorten-number';
import states from '../../utils/states';
import { groupPath } from '../groups/lemmy';

import { foryouState, getEngineById, isOwnItem } from './store';

const ENGAGEMENTS = {
  'favourite-button': 'like',
  'reblog-button': 'boost',
  'reply-button': 'reply',
  'bookmark-button': 'bookmark',
};

export function ForYouItem({ fy, children }) {
  const { _, t } = useLingui();
  const { hidePostMetrics } = useSnapshot(states).settings;
  const { key, engineId, group, upvotes, inNetwork, reasons } = fy;
  const engine = getEngineById(engineId);
  const [groupName, groupHost] = group?.split('@') || [];
  // The group has its own link, so it isn't repeated as a reason.
  const otherReasons = reasons.filter((r) => r.text !== `!${group}`);
  const showBar = !!group || !inNetwork || !!otherReasons.length;

  function onClickCapture({ target }) {
    const button = target.closest('button');
    if (button) {
      if (button.classList.contains('checked')) return; // undoing, not engaging
      const name = Object.keys(ENGAGEMENTS).find((c) =>
        button.classList.contains(c),
      );
      if (name) engine.recordEngagement(key, ENGAGEMENTS[name]);
    } else if (
      target.closest('.status-link') &&
      !target.closest('a[href^="http"], .media, .card')
    ) {
      engine.recordEngagement(key, 'open');
    }
  }

  return (
    <InView
      as="li"
      data-spot={key}
      class={`foryou-item ${inNetwork ? '' : 'discovery'} ${showBar ? 'with-reasons' : ''} ${
        isOwnItem(fy) ? 'own-post' : ''
      }`}
      onClickCapture={onClickCapture}
      threshold={0.6}
      triggerOnce
      delay={800}
      onChange={(inView) => {
        if (inView) engine.markSeen([key]);
      }}
    >
      {showBar && (
        <div class="foryou-reasons">
          {!!group && (
            <Link
              class="group-link"
              to={groupPath(group)}
              title={t`Open the !${group} group`}
            >
              <Icon icon="group" size="s" />
              <span>{groupName}</span>
              <span class="group-link-host">@{groupHost}</span>
            </Link>
          )}
          {upvotes > 0 && !hidePostMetrics && (
            <span
              class="foryou-upvotes"
              title={plural(upvotes, {
                one: '# upvote on Lemmy',
                other: '# upvotes on Lemmy',
              })}
            >
              <Icon icon="arrow-up" size="s" alt={t`Upvotes`} />
              {shortenNumber(upvotes)}
            </span>
          )}
          {!inNetwork && (
            <span class="foryou-badge">
              <Trans>Discover</Trans>
            </span>
          )}
          <div class="foryou-reason-list">
            {otherReasons.map((r) => (
              <span class="foryou-reason" key={r.feature + r.icon}>
                <Icon icon={r.icon} size="s" />
                <span>{_(r.text)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {children}
    </InView>
  );
}

export function CaughtUpItem({ count }) {
  return (
    <li>
      <div class="foryou-caughtup">
        <div class="foryou-caughtup-icon">
          <Icon icon="check-circle" size="xxl" />
        </div>
        <h3>
          <Trans>You’re all caught up</Trans>
        </h3>
        <p>
          <Plural
            value={count}
            one="That’s the best of the last while: # post picked for you. Below are more posts that ranked lower."
            other="That’s the best of the last while: # posts picked for you. Below are more posts that ranked lower."
          />
        </p>
        <div class="foryou-caughtup-actions">
          <Link to="/" class="button plain6">
            <Icon icon="home" />{' '}
            <span>
              <Trans>Home</Trans>
            </span>
          </Link>
          <button
            type="button"
            class="plain6"
            onClick={() => {
              foryouState.tuneTab = null;
              foryouState.showTune = true;
            }}
          >
            <Icon icon="tune" />{' '}
            <span>
              <Trans>Tune feed</Trans>
            </span>
          </button>
        </div>
      </div>
    </li>
  );
}
