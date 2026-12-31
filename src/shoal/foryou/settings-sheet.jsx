import './settings.css';

// Shoal: For You settings, three separate things:
//   Feeds   → HOW posts are ranked (each feed has its own settings)
//   Topics  → WHAT you browse (a library; only affects a feed if you add it to that feed)
//   General → applies everywhere (search budget, servers, learning, resets)
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { useState } from 'preact/hooks';

import Icon from '../../components/icon';

import FeedsSection from './settings-feeds';
import GeneralSection from './settings-general';
import TopicsSection from './settings-topics';

const SECTIONS = [
  {
    id: 'feeds',
    label: msg`Feeds`,
    icon: 'tune',
    hint: msg`A feed decides how posts are ranked. Pick one to view and edit it. Every feed keeps its own settings.`,
  },
  {
    id: 'topics',
    label: msg`Topics`,
    icon: 'hashtag',
    hint: msg`Topics are what you browse, like channels. Pick one in the topic bar on For You to see only those posts, ranked by your current feed. Topics affect a feed only if you add them to it.`,
  },
  {
    id: 'general',
    label: msg`General`,
    icon: 'settings',
    hint: msg`These apply to every feed and topic.`,
  },
];

export default function SettingsSheet({
  config,
  onChange,
  onClose,
  engine,
  ranked,
  onRebuildProfile,
  initialSection,
}) {
  const { _, t } = useLingui();
  const [section, setSection] = useState(initialSection || 'feeds');
  const meta = SECTIONS.find((s) => s.id === section);
  return (
    <div class="sheet shoal-tune" tabindex="-1">
      <button type="button" class="sheet-close" onClick={onClose}>
        <Icon icon="x" alt={t`Close`} />
      </button>
      <header>
        <h2>
          <Icon icon="tune" /> <Trans>For You settings</Trans>
        </h2>
        <nav class="shoal-sections" role="tablist">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={section === s.id}
              class={section === s.id ? 'active' : ''}
              onClick={() => setSection(s.id)}
            >
              <Icon icon={s.icon} size="s" /> <span>{_(s.label)}</span>
              {s.id === 'topics' && !!config.topics.length && (
                <span class="count">{config.topics.length}</span>
              )}
            </button>
          ))}
        </nav>
        <p class="shoal-section-hint">{_(meta.hint)}</p>
      </header>
      <main>
        {section === 'feeds' && (
          <FeedsSection
            {...{
              config,
              onChange,
              engine,
              ranked,
              goTopics: () => setSection('topics'),
            }}
          />
        )}
        {section === 'topics' && (
          <TopicsSection {...{ config, onChange, engine, onClose }} />
        )}
        {section === 'general' && (
          <GeneralSection {...{ config, onChange, engine, onRebuildProfile }} />
        )}
      </main>
    </div>
  );
}
