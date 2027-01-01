// Shoal: For You settings → Topics: the topic library and the catalog.
/** "12 tags · 3 groups · 2 words" */
const countsText = ({ tags, groups, keywords, communities }) =>
  [
    plural(tags.length, { one: '# tag', other: '# tags' }),
    groups?.length &&
      plural(groups.length, { one: '# group', other: '# groups' }),
    keywords.length &&
      plural(keywords.length, { one: '# word', other: '# words' }),
    communities.length &&
      plural(communities.length, { one: '# server', other: '# servers' }),
  ]
    .filter(Boolean)
    .join(' · ');
import { plural } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  TOPICS,
  serverMode,
  cleanTag,
  cleanGroup,
  topicToInterest,
} from '@shoal/engine';
import { useState, useEffect } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import states from '../../utils/states';
import { cleanServer } from '../utils/utils';

import { ChipEditor, Segmented, Toggle } from './controls';
import { feedsUsingTopic, listFeeds, setFeedSettings } from './store';

export default function TopicsSection({ config, onChange, engine, onClose }) {
  const { _, t } = useLingui();
  const { hideProfileMetrics } = useSnapshot(states).settings;
  const topics = config.topics;
  const [open, setOpen] = useState(null);
  const has = (id) => topics.some((t) => t.id === id);
  const setTopics = (next, extra = {}) =>
    onChange({ ...config, ...extra, topics: next });
  const patch = (id, p) =>
    setTopics(topics.map((t) => (t.id === id ? { ...t, ...p } : t)));
  const remove = (id) => {
    // Also detach from feeds.
    let next = {
      ...config,
      topics: topics.filter((t) => t.id !== id),
      activeTopicId: config.activeTopicId === id ? null : config.activeTopicId,
    };
    for (const f of listFeeds(config)) {
      if (
        (f.settings.topics || []).some((t) => t.id === id) &&
        (!f.builtin || config.overrides[f.id])
      ) {
        next = setFeedSettings(next, f.id, {
          ...f.settings,
          topics: f.settings.topics.filter((t) => t.id !== id),
        });
      }
    }
    onChange(next);
  };
  const addTopic = (t) => {
    if (has(t.id)) return setOpen(t.id);
    setTopics([...topics, topicToInterest(t)]);
    setOpen(t.id);
  };
  const addCustom = () => {
    const label = prompt(t`Topic name (e.g. “Mechanical keyboards”):`);
    if (!label) return;
    const id = `custom-${Date.now()}`;
    const guess = cleanTag(label);
    setTopics([
      ...topics,
      {
        id,
        label,
        weight: 1.5,
        tags: guess ? [guess] : [],
        keywords: [label.toLowerCase()],
        communities: [],
        groups: [],
      },
    ]);
    setOpen(id);
  };
  const searchTags = (q) => engine.searchHashtags(q);
  const [suggested, setSuggested] = useState({});
  useEffect(() => {
    const t = topics.find((x) => x.id === open);
    if (!t || suggested[t.id]) return;
    engine.findGroups(t.label).then((res) => {
      setSuggested((m) => ({
        ...m,
        [t.id]: res
          .filter((r) => r.activeWeek >= 20)
          .slice(0, 5)
          .map((r) => r.handle),
      }));
    });
  }, [open]);

  return (
    <>
      <section>
        <h3>
          <Trans>Your topics</Trans>{' '}
          {!!topics.length && (
            <span class="insignificant">· {topics.length}</span>
          )}
        </h3>
        {!topics.length && (
          <p class="insignificant">
            <Trans>No topics yet. Add some from the catalog below.</Trans>
          </p>
        )}
        {topics.map((topic) => {
          const expanded = open === topic.id;
          const used = feedsUsingTopic(config, topic.id);
          return (
            <div
              key={topic.id}
              class={`shoal-interest ${topic.hideEverywhere ? 'negative' : ''} ${expanded ? 'open' : ''}`}
            >
              <div class="shoal-interest-head">
                <button
                  type="button"
                  class="plain shoal-interest-title"
                  onClick={() => setOpen(expanded ? null : topic.id)}
                >
                  <span class="shoal-topic-names">
                    <b>{_(topic.label)}</b>
                    <small class="insignificant">
                      {topic.hideEverywhere
                        ? t`Hidden everywhere`
                        : used.length
                          ? t`In feeds: ${used.map((f) => _(f.name)).join(', ')}`
                          : t`Browse only (not in any feed)`}
                    </small>
                  </span>
                  <small class="insignificant counts">
                    {countsText(topic)}
                  </small>
                  <Icon
                    icon={expanded ? 'chevron-down' : 'chevron-right'}
                    size="s"
                  />
                </button>
                {!topic.hideEverywhere && (
                  <button
                    type="button"
                    class="plain6 small"
                    onClick={() => {
                      onChange({ ...config, activeTopicId: topic.id });
                      onClose();
                    }}
                  >
                    <Trans>Browse</Trans>
                  </button>
                )}
              </div>
              {expanded && (
                <div class="shoal-interest-body">
                  <label class="shoal-field">
                    <b>
                      <Trans>Hashtags</Trans>
                    </b>
                    <small class="insignificant">
                      <Trans>
                        Shoal fetches these from your server and big servers.
                      </Trans>
                    </small>
                    <ChipEditor
                      values={topic.tags}
                      prefix="#"
                      clean={cleanTag}
                      placeholder={t`Add hashtag…`}
                      suggest={searchTags}
                      suggestions={engine.suggestTags(topic)}
                      onChange={(tags) => patch(topic.id, { tags })}
                    />
                  </label>
                  <div class="shoal-field">
                    <b>
                      <Trans>Groups</Trans>
                    </b>
                    <small class="insignificant">
                      <Trans>
                        Lemmy, PieFed & co.: forums on the fediverse. Type to
                        search, or paste a link like lemmy.ml/c/linux. You can
                        upvote (like) and comment (reply) from Shoal.
                      </Trans>
                    </small>
                    <ChipEditor
                      values={topic.groups || []}
                      prefix="!"
                      clean={cleanGroup}
                      placeholder={t`Search groups…`}
                      suggest={async (q) =>
                        (await engine.findGroups(q)).map((r) => ({
                          name: r.handle,
                          meta: hideProfileMetrics
                            ? ''
                            : t`${r.activeWeek.toLocaleString()} active/wk`,
                        }))
                      }
                      suggestions={suggested[topic.id] || []}
                      suggestionsLabel={t`Popular groups for this topic:`}
                      onChange={(groups) =>
                        patch(topic.id, {
                          groups,
                          // Remember removals so catalog updates don't bring them back.
                          removedGroups: [
                            ...new Set([
                              ...(topic.removedGroups || []),
                              ...(topic.groups || []).filter(
                                (g) => !groups.includes(g),
                              ),
                            ]),
                          ].filter((g) => !groups.includes(g)),
                        })
                      }
                    />
                  </div>
                  <label class="shoal-field">
                    <b>
                      <Trans>Keywords</Trans>
                    </b>
                    <small class="insignificant">
                      <Trans>
                        Posts mentioning these words count as this topic, even
                        without a hashtag.
                      </Trans>
                    </small>
                    <ChipEditor
                      values={topic.keywords}
                      placeholder={t`Add keyword…`}
                      clean={(x) => x.trim().toLowerCase()}
                      onChange={(keywords) => patch(topic.id, { keywords })}
                    />
                  </label>
                  <label class="shoal-field">
                    <b>
                      <Trans>Community servers</Trans>
                    </b>
                    <small class="insignificant">
                      <Trans>
                        Their local timelines are read for this topic (e.g.
                        fosstodon.org for Linux).
                      </Trans>
                    </small>
                    <ChipEditor
                      values={topic.communities}
                      placeholder={t`e.g. fosstodon.org`}
                      clean={cleanServer}
                      onChange={(communities) =>
                        patch(topic.id, { communities })
                      }
                    />
                  </label>
                  {!!topic.communities.length && (
                    <div class="shoal-servermodes">
                      <small class="insignificant">
                        <Trans>
                          Which posts from each server count for this topic:
                        </Trans>
                      </small>
                      {topic.communities.map((srv) => {
                        const mode = serverMode(topic, srv);
                        return (
                          <div class="shoal-servermode" key={srv}>
                            <span>{srv}</span>
                            <Segmented
                              small
                              value={mode}
                              options={[
                                { value: 'matching', label: t`Matching only` },
                                { value: 'all', label: t`All posts` },
                              ]}
                              onChange={(m) =>
                                patch(topic.id, {
                                  serverModes: {
                                    ...(topic.serverModes || {}),
                                    [srv]: m,
                                  },
                                })
                              }
                            />
                          </div>
                        );
                      })}
                      <small class="insignificant">
                        <Trans>
                          “Matching only” keeps posts with this topic’s
                          hashtags, keywords or language. Best for general
                          servers like fosstodon.org. “All posts” takes the
                          server’s whole local timeline. Best for servers about
                          one subject.
                        </Trans>
                      </small>
                    </div>
                  )}
                  <div class="shoal-row">
                    <Toggle
                      label={t`Hide everywhere`}
                      description={t`Never show posts about this topic, in any feed.`}
                      checked={!!topic.hideEverywhere}
                      onChange={(v) => patch(topic.id, { hideEverywhere: v })}
                    />
                    <button
                      type="button"
                      class="plain6 small danger"
                      style={{ marginInlineStart: 'auto' }}
                      onClick={() =>
                        confirm(t`Remove topic “${_(topic.label)}”?`) &&
                        remove(topic.id)
                      }
                    >
                      <Icon icon="trash" size="s" /> <Trans>Remove topic</Trans>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
      <section>
        <h3>
          <Trans>Add from catalog</Trans>
        </h3>
        <div class="shoal-topics">
          {TOPICS.map((t) => (
            <button
              type="button"
              key={t.id}
              class={`shoal-topic ${has(t.id) ? 'active' : ''}`}
              onClick={() => addTopic(t)}
            >
              {_(t.label)}
              {has(t.id) && <Icon icon="check-circle" size="s" />}
            </button>
          ))}
          <button type="button" class="shoal-topic custom" onClick={addCustom}>
            <Icon icon="plus" size="s" /> <Trans>Custom topic</Trans>
          </button>
        </div>
      </section>
    </>
  );
}
