import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { primarySource, SOURCES, WEIGHT_MAX, WEIGHT_MIN } from '@shoal/engine';
// Shoal: reusable controls for the For You settings (sliders, toggles, chips, mix bar).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import Icon from '../../components/icon';

export const SOURCE_COLORS = {
  home: 'var(--shoal-c1)',
  lists: 'var(--shoal-c2)',
  followedTags: 'var(--shoal-c3)',
  interests: 'var(--shoal-c10)',
  search: 'var(--shoal-c11)',
  communities: 'var(--shoal-c12)',
  groups: 'var(--shoal-c14)',
  tasteNeighbors: 'var(--shoal-c13)',
  affinityTags: 'var(--shoal-c4)',
  friendsOfFriends: 'var(--shoal-c5)',
  homeTrending: 'var(--shoal-c6)',
  fediTrending: 'var(--shoal-c7)',
  trendingLinks: 'var(--shoal-c8)',
  local: 'var(--shoal-c9)',
  videos: 'var(--shoal-c15)',
  loops: 'var(--shoal-c16)',
};

/** Watch-only sources (not part of the feed settings, but shown in the mix). */
const VIDEO_SOURCES = [
  { id: 'videos', label: msg`Hashtag & public videos (your server)` },
  { id: 'loops', label: 'Loops' },
];
const ALL_SOURCES = [...SOURCES, ...VIDEO_SOURCES];

export function MixBar({ ranked, size = 100, compact }) {
  const { _, t } = useLingui();
  const counts = useMemo(() => {
    const c = {};
    for (const r of ranked.slice(0, size)) {
      const s = primarySource(r.candidate);
      c[s] = (c[s] || 0) + 1;
    }
    return c;
  }, [ranked, size]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  const present = ALL_SOURCES.filter((s) => counts[s.id]);
  return (
    <div class={`shoal-mixbar ${compact ? 'compact' : ''}`}>
      <div
        class="shoal-mixbar-bar"
        role="img"
        aria-label={t`Feed mix by source`}
      >
        {present.map((s) => (
          <span
            key={s.id}
            style={{ flexGrow: counts[s.id], background: SOURCE_COLORS[s.id] }}
            title={`${_(s.label)}: ${Math.round((counts[s.id] / total) * 100)}%`}
          />
        ))}
      </div>
      {!compact && (
        <ul class="shoal-mixbar-legend">
          {present.map((s) => (
            <li key={s.id}>
              <span class="dot" style={{ background: SOURCE_COLORS[s.id] }} />
              {_(s.label)}{' '}
              <span class="insignificant">
                {Math.round((counts[s.id] / total) * 100)}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- small controls

export function Slider({
  label,
  description,
  value,
  min,
  max,
  step,
  format,
  onInput,
}) {
  return (
    <label class="shoal-slider">
      <span class="shoal-slider-head">
        <b>{label}</b>
        <output>{format ? format(value) : value}</output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onInput={(e) => onInput(Number(e.currentTarget.value))}
      />
      {description && <small class="insignificant">{description}</small>}
    </label>
  );
}

/** Bidirectional weight slider: avoid ← 0 → prefer. */
export function WeightSlider({ meta, value, presetValue, learned, onInput }) {
  const { _, t } = useLingui();
  const v = Number(value) || 0;
  const changed =
    presetValue !== undefined && Math.abs(v - presetValue) >= 0.05;
  const pct = ((v - WEIGHT_MIN) / (WEIGHT_MAX - WEIGHT_MIN)) * 100;
  const zero = ((0 - WEIGHT_MIN) / (WEIGHT_MAX - WEIGHT_MIN)) * 100;
  const fill =
    v >= 0
      ? `linear-gradient(to right, transparent ${zero}%, var(--shoal-accent) ${zero}%, var(--shoal-accent) ${pct}%, transparent ${pct}%)`
      : `linear-gradient(to right, transparent ${pct}%, var(--shoal-neg) ${pct}%, var(--shoal-neg) ${zero}%, transparent ${zero}%)`;
  return (
    <label
      class={`shoal-wslider ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'zero'} ${changed ? 'changed' : ''}`}
    >
      <span class="shoal-slider-head">
        <b>
          {_(meta.label)}
          {changed && (
            <button
              type="button"
              class="shoal-reset-one"
              title={t`Reset to the feed’s own value (${presetValue})`}
              onClick={(e) => {
                e.preventDefault();
                onInput(presetValue);
              }}
            >
              ↺ {presetValue > 0 ? '+' : ''}
              {presetValue}
            </button>
          )}
        </b>
        <output>
          {v > 0 ? '+' : ''}
          {v.toFixed(1)}
          {!!learned && Math.abs(learned) >= 0.05 && (
            <small class="learned" title={t`Adjusted by learning`}>
              {learned > 0 ? ' ↑' : ' ↓'}
            </small>
          )}
        </output>
      </span>
      <span class="shoal-wslider-track" style={{ backgroundImage: fill }}>
        <input
          type="range"
          min={WEIGHT_MIN}
          max={WEIGHT_MAX}
          step={0.1}
          value={v}
          onInput={(e) => onInput(Number(e.currentTarget.value))}
          onDblClick={() => onInput(0)}
        />
      </span>
      <span class="shoal-wslider-ends">
        <span>{_(meta.avoid)}</span>
        <span>{_(meta.prefer)}</span>
      </span>
      <small class="insignificant">{_(meta.description)}</small>
    </label>
  );
}

export function Toggle({ label, description, checked, onChange, extra }) {
  return (
    <label class="shoal-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>
        <b>{label}</b> {extra}
        {description && (
          <>
            <br />
            <small class="insignificant">{description}</small>
          </>
        )}
      </span>
    </label>
  );
}

/** `options`: [{ value, label, title }], texts as strings or `msg`. */
export function Segmented({ options, value, onChange, small }) {
  const { _ } = useLingui();
  return (
    <div class={`shoal-seg ${small ? 'small' : ''}`} role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          class={`${value === o.value ? 'active' : ''} ${o.cls || ''}`}
          title={o.title && _(o.title)}
          onClick={() => onChange(o.value)}
        >
          {_(o.label)}
        </button>
      ))}
    </div>
  );
}

/** Editable list of chips with optional async autocomplete. */
export function ChipEditor({
  values,
  onChange,
  placeholder,
  prefix = '',
  clean = (s) => s.trim(),
  suggest,
  suggestions = [],
  suggestionsLabel,
}) {
  const { t } = useLingui();
  const [text, setText] = useState('');
  const [auto, setAuto] = useState([]);
  const timer = useRef();
  useEffect(() => {
    if (!suggest || text.trim().length < 2) {
      setAuto([]);
      return;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        setAuto(
          (await suggest(text))
            .filter((s) => !values.includes(s.name))
            .slice(0, 6),
        );
      } catch (e) {}
    }, 300);
    return () => clearTimeout(timer.current);
  }, [text]);
  const add = (raw) => {
    const parts = String(raw)
      .split(/[,\n]+/)
      .map(clean)
      .filter(Boolean);
    const next = [...values];
    for (const p of parts) if (!next.includes(p)) next.push(p);
    onChange(next);
    setText('');
    setAuto([]);
  };
  const extra = suggestions.filter((s) => !values.includes(s));
  return (
    <div class="shoal-chips-editor">
      <div class="shoal-chips">
        {values.map((v) => (
          <span class="shoal-chip" key={v}>
            {prefix}
            {v}
            <button
              type="button"
              aria-label={t`Remove ${v}`}
              onClick={() => onChange(values.filter((x) => x !== v))}
            >
              <Icon icon="x" size="s" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={text}
          placeholder={placeholder}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ',') && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => text.trim() && setTimeout(() => add(text), 150)}
        />
      </div>
      {!!auto.length && (
        <div class="shoal-suggest">
          {auto.map((s) => (
            <button
              type="button"
              key={s.name}
              class="shoal-chip add"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(s.name)}
            >
              <Icon icon="plus" size="s" /> {prefix}
              {s.name}
              {s.meta ? (
                <small class="insignificant"> · {s.meta}</small>
              ) : (
                !!s.uses && (
                  <small class="insignificant">
                    {' '}
                    · <Trans>{s.uses} uses/wk</Trans>
                  </small>
                )
              )}
            </button>
          ))}
        </div>
      )}
      {!!extra.length && (
        <div class="shoal-suggest">
          <small class="insignificant">
            {suggestionsLabel || t`Often used together:`}
          </small>
          {extra.map((s) => (
            <button
              type="button"
              key={s}
              class="shoal-chip add"
              onClick={() => add(s)}
            >
              <Icon icon="plus" size="s" /> {prefix}
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const HL_MIN = Math.log(1);
const HL_MAX = Math.log(72);
export const toHL = (v) =>
  Math.round(Math.exp(HL_MIN + (HL_MAX - HL_MIN) * v) * 2) / 2;
export const fromHL = (h) => (Math.log(h) - HL_MIN) / (HL_MAX - HL_MIN);
export const pctFmt = (v) => `${Math.round(v * 100)}%`;
