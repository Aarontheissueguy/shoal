// Shoal: For You settings → Feeds: pick a feed, and how it ranks, mixes and filters posts.
function FeedCard({ f, active, onClick }) {
  const { _, t } = useLingui();
  return (
    <button
      type="button"
      class={`shoal-feedcard ${active ? 'active' : ''} ${f.spicy ? 'spicy' : ''}`}
      onClick={onClick}
      title={_(f.description)}
    >
      <span class="name">{_(f.name)}</span>
      {f.modified && (
        <span class="dot-changed" title={t`Changed by you`}>
          ●
        </span>
      )}
      {!!f.settings.topics?.length && (
        <span class="topics-badge" title={t`Has topics`}>
          #{f.settings.topics.length}
        </span>
      )}
    </button>
  );
}
import { msg, plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { SOURCES, FEATURES, GROUP_LABELS } from '@shoal/engine';
import { useMemo } from 'preact/hooks';

import Icon from '../../components/icon';

import {
  ChipEditor,
  fromHL,
  MixBar,
  pctFmt,
  Segmented,
  Slider,
  SOURCE_COLORS,
  toHL,
  Toggle,
  WeightSlider,
} from './controls';
import {
  createFeed,
  deleteFeed,
  getFeed,
  listFeeds,
  renameFeed,
  resetFeed,
  setFeedSettings,
} from './store';

export default function FeedsSection({
  config,
  onChange,
  engine,
  ranked,
  goTopics,
}) {
  const { _, t } = useLingui();
  const feeds = listFeeds(config);
  const feed = getFeed(config);
  const s = feed.settings;
  const original = feed.original;
  const select = (id) => onChange({ ...config, activeFeedId: id });
  const update = (patch) =>
    onChange(setFeedSettings(config, feed.id, { ...s, ...patch }));
  const setWeight = (name, v) =>
    update({ weights: { ...s.weights, [name]: Math.round(v * 10) / 10 } });
  const setFilter = (name, v) =>
    update({ filters: { ...s.filters, [name]: v } });
  const setSource = (name, v) =>
    update({ sources: { ...s.sources, [name]: v } });
  const learned = config.personal.learning?.enabled
    ? engine.feedback?.learned || {}
    : {};

  const newFeed = () => {
    const name = prompt(
      t`Name for your new feed (it starts as a copy of “${_(feed.name)}”):`,
      t`My feed`,
    );
    if (!name) return;
    onChange(createFeed(config, { name, from: feed.id }));
  };
  const rename = () => {
    const name = prompt(t`Feed name:`, feed.name);
    if (!name) return;
    onChange(renameFeed(config, feed.id, name));
  };

  const groups = [
    ['everyday', t`Everyday`, feeds.filter((f) => f.builtin && !f.spicy)],
    ['spicy', t`Spicy`, feeds.filter((f) => f.spicy)],
    ['yours', t`Your feeds`, feeds.filter((f) => !f.builtin)],
  ];

  // The groups source also says how many you joined.
  const joined = engine.profile?.joinedGroups?.length;
  const groupsNote = (src) =>
    [
      _(src.description),
      joined
        ? plural(joined, {
            one: 'You’ve joined # group.',
            other: 'You’ve joined # groups.',
          })
        : t`You haven’t joined any yet: join some in Groups.`,
      config.personal.hideCommunities &&
        t`(Group posts are switched off in General.)`,
    ]
      .filter(Boolean)
      .join(' ');

  return (
    <>
      <section class="shoal-feedpicker">
        {groups.map(([id, label, list]) => (
          <div key={id} class="shoal-feedgroup">
            <h3>{label}</h3>
            <div class="shoal-feedcards">
              {list.map((f) => (
                <FeedCard
                  key={f.id}
                  f={f}
                  active={f.id === feed.id}
                  onClick={() => select(f.id)}
                />
              ))}
              {id === 'yours' && (
                <button
                  type="button"
                  class="shoal-feedcard new"
                  onClick={newFeed}
                >
                  <Icon icon="plus" />{' '}
                  <span class="name">
                    <Trans>New feed</Trans>
                  </span>
                </button>
              )}
            </div>
            {id === 'spicy' && (
              <p class="insignificant shoal-note">
                <Trans>
                  Ranked like engagement-maximising platforms (virality,
                  debates, outrage, endless). Research links this to feeling
                  worse. Your choice.
                </Trans>
              </p>
            )}
          </div>
        ))}
      </section>

      <section class={`shoal-feedhead ${feed.spicy ? 'spicy' : ''}`}>
        <div class="shoal-feedhead-title">
          <div>
            <h3 class="name">{_(feed.name)}</h3>
            <p class="insignificant">{_(feed.description)}</p>
          </div>
        </div>
        <div class="shoal-row">
          <span
            class={`tag collapsed ${feed.modified ? 'changed' : 'insignificant'}`}
          >
            {feed.builtin
              ? feed.modified
                ? t`● Changed by you`
                : t`Built-in, as designed`
              : t`Your feed`}
          </span>
          {feed.builtin && feed.modified && (
            <button
              type="button"
              class="plain6 small"
              onClick={() => onChange(resetFeed(config, feed.id))}
            >
              <Icon icon="refresh" size="s" /> <Trans>Reset to original</Trans>
            </button>
          )}
          <button type="button" class="plain6 small" onClick={newFeed}>
            <Icon icon="plus" size="s" /> <Trans>Copy as new feed</Trans>
          </button>
          {!feed.builtin && (
            <>
              <button type="button" class="plain6 small" onClick={rename}>
                <Icon icon="pencil" size="s" /> <Trans>Rename</Trans>
              </button>
              <button
                type="button"
                class="plain6 small danger"
                onClick={() =>
                  confirm(t`Delete feed “${_(feed.name)}”?`) &&
                  onChange(deleteFeed(config, feed.id))
                }
              >
                <Icon icon="trash" size="s" /> <Trans>Delete</Trans>
              </button>
            </>
          )}
        </div>
        {!!ranked?.length && <MixBar ranked={ranked} size={80} />}
      </section>

      <details class="shoal-block" open>
        <summary>
          <span>
            <b>
              <Trans>Topics in this feed</Trans>
            </b>
            <small class="insignificant">
              {s.topics?.length
                ? s.topics
                    .map(
                      ({ id }) => config.topics.find((x) => x.id === id)?.label,
                    )
                    .filter(Boolean)
                    .map((label) => _(label))
                    .join(', ')
                : t`None (ranks everything evenly)`}
            </small>
          </span>
        </summary>
        <FeedTopics {...{ config, feed, update, goTopics }} />
      </details>

      <details class="shoal-block" open>
        <summary>
          <span>
            <b>
              <Trans>How posts are ranked</Trans>
            </b>
            <small class="insignificant">
              <Trans>Signals: drag right to prefer, left to avoid</Trans>
            </small>
          </span>
        </summary>
        {Object.keys(GROUP_LABELS).map((g) => {
          const feats = FEATURES.filter(
            (f) => f.group === g && f.name !== 'interestMatch',
          );
          return (
            <div key={g} class="shoal-signalgroup">
              <h4>{_(GROUP_LABELS[g])}</h4>
              <div class="shoal-grid">
                {feats.map((f) => (
                  <WeightSlider
                    key={f.name}
                    meta={f}
                    value={s.weights[f.name]}
                    learned={learned[f.name]}
                    presetValue={original?.weights?.[f.name]}
                    onInput={(v) => setWeight(f.name, v)}
                  />
                ))}
              </div>
            </div>
          );
        })}
        <p class="insignificant shoal-note">
          <Trans>
            ↺ returns a signal to the feed’s original value. ↑↓ show where
            learning (General) currently nudges it.
          </Trans>
        </p>
      </details>

      <details class="shoal-block">
        <summary>
          <span>
            <b>
              <Trans>Mix & pace</Trans>
            </b>
            <small class="insignificant">
              {[
                t`${pctFmt(s.discoveryShare)} discovery`,
                t`${s.halfLifeHours}h freshness`,
                s.caughtUpAfter
                  ? t`caught up after ${s.caughtUpAfter}`
                  : t`endless`,
              ].join(' · ')}
            </small>
          </span>
        </summary>
        <div class="shoal-grid">
          <Slider
            label={t`Discovery`}
            description={t`Share of posts from people you don’t follow.`}
            value={s.discoveryShare}
            min={0}
            max={1}
            step={0.05}
            format={pctFmt}
            onInput={(v) => update({ discoveryShare: v })}
          />
          <Slider
            label={t`Freshness`}
            description={t`How fast posts lose their push (half-life).`}
            value={fromHL(s.halfLifeHours)}
            min={0}
            max={1}
            step={0.01}
            format={() => `${s.halfLifeHours}h`}
            onInput={(v) => update({ halfLifeHours: toHL(v) })}
          />
          <Slider
            label={t`Variety`}
            description={t`Avoid many posts from the same person or tag in a row.`}
            value={s.diversity}
            min={0}
            max={1}
            step={0.05}
            format={pctFmt}
            onInput={(v) => update({ diversity: v })}
          />
          <Slider
            label={t`Serendipity`}
            description={t`Random shuffle on top of the ranking.`}
            value={s.exploration}
            min={0}
            max={1}
            step={0.02}
            format={pctFmt}
            onInput={(v) => update({ exploration: v })}
          />
          <Slider
            label={t`Caught-up marker`}
            description={t`Tell me I’m caught up after this many posts.`}
            value={s.caughtUpAfter}
            min={0}
            max={400}
            step={10}
            format={(v) => (v ? t`${v} posts` : t`Off (endless)`)}
            onInput={(v) => update({ caughtUpAfter: v })}
          />
        </div>
      </details>

      <details class="shoal-block">
        <summary>
          <span>
            <b>
              <Trans>Where posts come from</Trans>
            </b>
            <small class="insignificant">
              <Trans>
                {SOURCES.filter((x) => s.sources[x.id]).length} of{' '}
                {SOURCES.length} sources on
              </Trans>
            </small>
          </span>
        </summary>
        <div class="shoal-toggles">
          {SOURCES.map((src) => (
            <Toggle
              key={src.id}
              label={
                <>
                  <span
                    class="dot"
                    style={{ background: SOURCE_COLORS[src.id] }}
                  />{' '}
                  {_(src.label)}
                </>
              }
              extra={
                engine.sourceCounts?.[src.id] != null && (
                  <span class="insignificant">
                    · {engine.sourceCounts[src.id]}
                  </span>
                )
              }
              description={
                src.id === 'groups' ? groupsNote(src) : _(src.description)
              }
              checked={s.sources[src.id]}
              onChange={(v) => setSource(src.id, v)}
            />
          ))}
        </div>
        <p class="insignificant shoal-note">
          <Trans>
            Topic sources (hashtags, keyword search, community servers, the
            topic’s groups) are always used when you browse a topic.
          </Trans>
        </p>
      </details>

      <details class="shoal-block">
        <summary>
          <span>
            <b>
              <Trans>Filters</Trans>
            </b>
            <small class="insignificant">
              <Trans>What this feed never shows</Trans>
            </small>
          </span>
        </summary>
        <FeedFilters s={s} setFilter={setFilter} engine={engine} />
      </details>
    </>
  );
}

const FEED_TOPIC_LEVELS = [
  { value: 0, label: msg`Off` },
  { value: -1.5, label: msg`Less` },
  { value: 1.5, label: msg`More` },
  { value: 3, label: '❤️', title: msg`Love`, cls: 'love' },
];

function FeedTopics({ config, feed, update, goTopics }) {
  const { _ } = useLingui();
  const attached = feed.settings.topics || [];
  const levelOf = (id) => attached.find((t) => t.id === id)?.weight ?? 0;
  const setLevel = (id, weight) => {
    const rest = attached.filter((t) => t.id !== id);
    update({ topics: weight ? [...rest, { id, weight }] : rest });
  };
  const usable = config.topics.filter((t) => !t.hideEverywhere);
  return (
    <div class="shoal-feedtopics">
      <p class="insignificant shoal-note">
        <Trans>
          Add a topic to <b>{_(feed.name)}</b> to mix its posts into this feed
          and boost (or dampen) them here. Other feeds aren’t affected.
        </Trans>
      </p>
      {!usable.length ? (
        <p class="insignificant">
          <Trans>
            Your topic library is empty.{' '}
            <button type="button" class="plain6 small" onClick={goTopics}>
              Add topics
            </button>
          </Trans>
        </p>
      ) : (
        <ul class="shoal-feedtopic-list">
          {usable.map((t) => (
            <li key={t.id} class={levelOf(t.id) ? 'on' : ''}>
              <span class="label">{_(t.label)}</span>
              <Segmented
                small
                options={FEED_TOPIC_LEVELS}
                value={levelOf(t.id)}
                onChange={(v) => setLevel(t.id, v)}
              />
            </li>
          ))}
        </ul>
      )}
      {!!usable.length && (
        <button type="button" class="plain6 small" onClick={goTopics}>
          <Icon icon="pencil" size="s" /> <Trans>Edit topics</Trans>
        </button>
      )}
    </div>
  );
}

function FeedFilters({ s, setFilter, engine }) {
  const { _, t } = useLingui();
  const profileLangs = useMemo(() => {
    const langs = engine.profile?.languages;
    if (!langs) return [];
    return [...langs.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([l]) => l)
      .slice(0, 4);
  }, [engine.profile]);
  return (
    <>
      <div class="shoal-toggles">
        <Toggle
          label={t`Only posts with media`}
          checked={s.filters.mediaOnly}
          onChange={(v) => setFilter('mediaOnly', v)}
        />
        <Toggle
          label={t`Hide replies`}
          checked={s.filters.hideReplies}
          onChange={(v) => setFilter('hideReplies', v)}
        />
        <Toggle
          label={t`Hide posts with content warnings`}
          checked={s.filters.hideSensitive}
          onChange={(v) => setFilter('hideSensitive', v)}
        />
        <Toggle
          label={t`Hide bots`}
          checked={s.filters.hideBots}
          onChange={(v) => setFilter('hideBots', v)}
        />
      </div>
      <div class="shoal-grid">
        <Slider
          label={t`Discovery quality bar`}
          description={t`Minimum likes + boosts + replies for posts from outside your network.`}
          value={s.filters.minDiscoveryEngagement}
          min={0}
          max={30}
          step={1}
          onInput={(v) => setFilter('minDiscoveryEngagement', v)}
        />
        <Slider
          label={t`Look back`}
          description={t`Ignore posts older than this.`}
          value={s.filters.maxAgeHours}
          min={6}
          max={168}
          step={6}
          format={(v) => (v >= 48 ? t`${Math.round(v / 24)} days` : `${v}h`)}
          onInput={(v) => setFilter('maxAgeHours', v)}
        />
      </div>
      <label class="shoal-field">
        <b>
          <Trans>Languages</Trans>
        </b>
        <ChipEditor
          values={s.filters.languages}
          placeholder={t`All languages (add e.g. en, de)`}
          clean={(x) => x.trim().toLowerCase().slice(0, 2)}
          onChange={(v) => setFilter('languages', v)}
        />
        {!!profileLangs.length && (
          <small class="insignificant">
            <Trans>
              You post in: {profileLangs.join(', ')}{' '}
              <button
                type="button"
                class="plain6 small"
                onClick={() => setFilter('languages', profileLangs)}
              >
                Use these
              </button>
            </Trans>
          </small>
        )}
      </label>
      <label class="shoal-field">
        <b>
          <Trans>Muted words</Trans>
        </b>
        <small class="insignificant">
          <Trans>
            Your server’s filters always apply. To hide a whole topic
            everywhere, use Topics → Hide everywhere.
          </Trans>
        </small>
        <ChipEditor
          values={s.filters.mutedWords}
          placeholder={t`Add word or phrase…`}
          onChange={(v) => setFilter('mutedWords', v)}
        />
      </label>
    </>
  );
}
