// Shoal: For You settings → General: what applies to every feed and topic.
const BUDGETS = [
  {
    value: 'light',
    label: msg`Light`,
    hint: msg`Quick and gentle: fewer servers and pages.`,
  },
  {
    value: 'normal',
    label: msg`Normal`,
    hint: msg`A solid pool of posts.`,
  },
  {
    value: 'aggressive',
    label: msg`Aggressive`,
    hint: msg`Lots of content: more servers, pages and hashtags (default).`,
  },
  {
    value: 'max',
    label: msg`Max`,
    hint: msg`Everything we can get. Slower refreshes, still within your server’s limits.`,
  },
];
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  communityServers,
  pickTrendServers,
  SOURCES,
  FEATURE_META,
} from '@shoal/engine';
import { useState, useMemo } from 'preact/hooks';

import Icon from '../../components/icon';
import { isLite } from '../utils/lite-mode';
import { cleanServer } from '../utils/utils';
import { loopsLogin } from '../watch/loops-auth';
import { getWatchPrefs, setWatchPrefs } from '../watch/watch-store';

import {
  ChipEditor,
  pctFmt,
  Segmented,
  Slider,
  SOURCE_COLORS,
  Toggle,
} from './controls';
import { defaultConfig, foryouState } from './store';

export default function GeneralSection({
  config,
  onChange,
  engine,
  onRebuildProfile,
}) {
  const { _, t } = useLingui();
  const personal = config.personal;
  const setPersonal = (p) =>
    onChange({ ...config, personal: { ...personal, ...p } });
  const servers = personal.servers;
  const learning = personal.learning;
  const auto = useMemo(
    () =>
      engine.profile
        ? pickTrendServers(engine.profile, engine.client.instance, 8, {
            servers: { ...servers, trend: [] },
          })
        : [],
    [engine.profile, servers.autoTrend],
  );
  const fromTopics = communityServers(
    {
      interests: config.topics.map((t) => ({ ...t, weight: 1 })),
      servers: { communities: [] },
    },
    engine.client?.instance || '',
  );
  const fb = engine.feedback || {};
  const learned = Object.entries(fb.learned || {})
    .filter(([, v]) => Math.abs(v) >= 0.02)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const arms = Object.entries(fb.arms || {}).filter(
    ([, a]) => a[1] > 0 || a[0] > 0,
  );
  const total = Object.values(engine.sourceCounts || {}).reduce(
    (a, b) => a + (b || 0),
    0,
  );
  const [, force] = useState(0);

  return (
    <>
      <section>
        <h3>
          <Trans>How hard to search</Trans>
        </h3>
        <Segmented
          options={BUDGETS}
          value={personal.budget}
          onChange={(budget) => setPersonal({ budget })}
        />
        <p class="insignificant shoal-note">
          {[
            _(BUDGETS.find((b) => b.value === personal.budget)?.hint || ''),
            isLite() &&
              personal.budget !== 'light' &&
              t`Lite mode is on, so Shoal searches at most like Normal.`,
            !!total && t`Last refresh found ${total} posts.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      </section>

      <section>
        <h3>
          <Trans>Group posts</Trans>
        </h3>
        <Toggle
          label={t`Show posts from groups in For You`}
          checked={!personal.hideCommunities}
          onChange={(v) => setPersonal({ hideCommunities: !v })}
        />
        <p class="insignificant shoal-note">
          <Trans>
            Posts from Lemmy, PieFed & co., from your topics’ groups and from
            groups you joined. Turned off, they’re left out of every feed and
            topic and aren’t fetched at all. The Groups section works either
            way.
          </Trans>
        </p>
      </section>

      <WatchSources engine={engine} />

      <section>
        <h3>
          <Trans>Servers</Trans>
        </h3>
        <label class="shoal-field">
          <b>
            <Trans>Trending from</Trans>
          </b>
          <small class="insignificant">
            {servers.trend.length
              ? t`Your list.`
              : auto.length
                ? t`Automatic: ${auto.join(', ')}.`
                : t`Automatic: big general servers.`}{' '}
            <Trans>Add servers to use your own list.</Trans>
          </small>
          <ChipEditor
            values={servers.trend}
            placeholder={t`e.g. mastodon.social`}
            clean={cleanServer}
            onChange={(trend) =>
              setPersonal({ servers: { ...servers, trend } })
            }
          />
        </label>
        <Toggle
          label={t`Also use servers my follows live on`}
          checked={servers.autoTrend}
          onChange={(autoTrend) =>
            setPersonal({ servers: { ...servers, autoTrend } })
          }
        />
        <label class="shoal-field">
          <b>
            <Trans>Extra community servers</Trans>
          </b>
          <small class="insignificant">
            <Trans>
              Local timelines mixed into feeds that use “Community servers”.
            </Trans>{' '}
            {!!fromTopics.length &&
              t`Topic servers (${fromTopics.join(', ')}) are used for their topics only.`}
          </small>
          <ChipEditor
            values={servers.communities}
            placeholder={t`e.g. chaos.social`}
            clean={cleanServer}
            onChange={(communities) =>
              setPersonal({ servers: { ...servers, communities } })
            }
          />
        </label>
      </section>

      <section>
        <h3>
          <Trans>
            Learning <span class="shoal-experimental">Experimental</span>
          </Trans>
        </h3>
        <Toggle
          label={t`Learn from what I do`}
          checked={learning.enabled}
          description={t`Off by default. When on, your likes, boosts, replies, bookmarks and opens in For You slowly adjust the signals of every feed, and give more room to sources that work for you. Scrolling past counts as a tiny “meh”.`}
          onChange={(enabled) =>
            setPersonal({ learning: { ...learning, enabled } })
          }
        />
        <div class="shoal-grid">
          <Slider
            label={t`Learning speed`}
            value={learning.rate}
            min={0.1}
            max={1}
            step={0.05}
            format={pctFmt}
            onInput={(rate) => setPersonal({ learning: { ...learning, rate } })}
          />
        </div>
        <p class="insignificant shoal-note">
          <Trans>{fb.events || 0} interactions learned from.</Trans>
        </p>
        {!!learned.length && (
          <ul class="shoal-learned">
            {learned.map(([k, v]) => (
              <li key={k}>
                <span>{_(FEATURE_META[k]?.label || k)}</span>
                <span class="bar">
                  <span
                    class={v < 0 ? 'neg' : ''}
                    style={{ width: `${Math.min(100, Math.abs(v) * 40)}%` }}
                  />
                </span>
                <b class={v < 0 ? 'neg' : 'pos'}>
                  {v > 0 ? '+' : ''}
                  {v.toFixed(2)}
                </b>
              </li>
            ))}
          </ul>
        )}
        {!!arms.length && (
          <>
            <h4>
              <Trans>Sources that work for you</Trans>
            </h4>
            <ul class="shoal-learned">
              {arms
                .sort(
                  (a, b) => b[1][0] / (b[1][1] + 1) - a[1][0] / (a[1][1] + 1),
                )
                .map(([id, [succ, t]]) => (
                  <li key={id}>
                    <span>
                      <span
                        class="dot"
                        style={{ background: SOURCE_COLORS[id] }}
                      />{' '}
                      {_(SOURCES.find((x) => x.id === id)?.label || id)}
                    </span>
                    <span class="bar">
                      <span
                        style={{
                          width: `${Math.min(100, (succ / Math.max(1, t)) * 300)}%`,
                        }}
                      />
                    </span>
                    <small class="insignificant">
                      <Trans>
                        {succ} ♥ / {t} seen
                      </Trans>
                    </small>
                  </li>
                ))}
            </ul>
          </>
        )}
      </section>

      <section>
        <h3>
          <Trans>Reset</Trans>
        </h3>
        <p class="insignificant">
          <Trans>
            Everything is computed in your browser and stored only on this
            device.
          </Trans>
        </p>
        <div class="shoal-row">
          <button
            type="button"
            class="plain6 small"
            onClick={() => {
              if (confirm(t`Forget everything Shoal learned?`)) {
                engine.resetLearning();
                force((x) => x + 1);
              }
            }}
          >
            <Icon icon="refresh" size="s" /> <Trans>Reset learning</Trans>
          </button>
          <button
            type="button"
            class="plain6 small"
            onClick={() => {
              if (confirm(t`Forget which posts you have already seen?`)) {
                engine.resetFeedback();
                foryouState.seenReset++;
              }
            }}
          >
            <Icon icon="trash" size="s" /> <Trans>Forget seen posts</Trans>
          </button>
          {!engine.guest && onRebuildProfile && (
            <button
              type="button"
              class="plain6 small"
              onClick={onRebuildProfile}
            >
              <Icon icon="refresh" size="s" /> <Trans>Re-read my account</Trans>
            </button>
          )}
          <button
            type="button"
            class="plain6 small danger"
            onClick={() => {
              if (
                !confirm(
                  t`Restore all defaults?\n\nAll built-in feeds go back to their original settings, the search budget, servers and learning are reset, and your topics are cleared. Your own feeds are deleted too.`,
                )
              )
                return;
              engine.resetLearning();
              engine.resetFeedback();
              foryouState.seenReset++;
              onChange(defaultConfig());
            }}
          >
            <Icon icon="trash" size="s" /> <Trans>Restore all defaults</Trans>
          </button>
        </div>
      </section>
    </>
  );
}

/** Where Watch's videos come from (its feeds and topics are the ones above). */
function WatchSources({ engine }) {
  const { t } = useLingui();
  const [prefs, setPrefs] = useState(getWatchPrefs);
  const pool = engine.allVideos();
  const loopsCount = pool.filter((c) => c.sources.has('loops')).length;
  const st = engine.videoState || {};
  const login = loopsLogin(prefs.loopsHost);
  const set = (id, on) => {
    setWatchPrefs({ sources: { ...prefs.sources, [id]: on } });
    setPrefs(getWatchPrefs());
  };
  return (
    <section>
      <h3>
        <Trans>Watch (videos)</Trans>
      </h3>
      <p class="insignificant shoal-note">
        <Trans>
          Watch ranks videos with these same feeds and topics. Videos are
          gathered only while Watch is open.
        </Trans>
      </p>
      <Toggle
        label={t`Mastodon videos (${(pool.length - loopsCount).toLocaleString()})`}
        checked={prefs.sources.videos}
        description={t`Videos in posts For You gathered, plus video-only hashtag and public timelines of ${engine.client.instance}.`}
        onChange={(v) => set('videos', v)}
      />
      <Toggle
        label={`Loops (${loopsCount.toLocaleString()})`}
        checked={prefs.sources.loops}
        description={[
          login
            ? t`From ${prefs.loopsHost}, signed in as @${login.username} (read-only): Loops’ own For You, the creators you follow on Loops, trending hashtags and, for a topic, Loops video search.`
            : t`From ${prefs.loopsHost}, without an account: creators from its starter kits (${st.creators?.length || 0} found), Loops accounts you follow from Mastodon, top creators and trending hashtags.`,
          st.errors?.loops && t`Last error: ${st.errors.loops}`,
        ]
          .filter(Boolean)
          .join(' ')}
        onChange={(v) => set('loops', v)}
      />
      <p class="insignificant shoal-note">
        <Trans>
          The Loops server and the optional Loops sign-in are in Settings, next
          to the Lemmy server. Liking, boosting, replying and following always
          go through your Mastodon account.
        </Trans>
      </p>
    </section>
  );
}
