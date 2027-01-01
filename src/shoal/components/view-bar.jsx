import './view-bar.css';

// Shoal: the bar on top of For You and Watch: the Feed and Topic rows, and the status line
// (what's gathered, the mix by source, the full reload button).
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useRef, useState } from 'preact/hooks';

import Icon from '../../components/icon';
import { MixBar } from '../foryou/controls';

/** The first this many posts make up the mix shown in the status line. */
const MIX_SIZE = 60;

export function Chip({ active, class: className = '', children, ...props }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      class={`foryou-chip ${active ? 'active' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function ChipRow({ label, title, activeKey, children }) {
  return (
    <div class="foryou-row">
      <span class="foryou-row-label" title={title}>
        {label}
      </span>
      <ChipScroller
        class="foryou-chips"
        role="tablist"
        aria-label={label}
        activeKey={activeKey}
      >
        {children}
      </ChipScroller>
    </div>
  );
}

/** How it's ranked: every feed, the spicy ones last. */
export function FeedRow({ feeds, activeId, onSelect }) {
  const { _, t } = useLingui();
  const sorted = [
    ...feeds.filter((f) => !f.spicy),
    ...feeds.filter((f) => f.spicy),
  ];
  const firstSpicy = sorted.find((f) => f.spicy);
  return (
    <ChipRow label={t`Feed`} title={t`How it’s ranked`} activeKey={activeId}>
      {sorted.map((f) => (
        <Chip
          key={f.id}
          active={f.id === activeId}
          class={f.spicy ? 'spicy' : ''}
          data-first-spicy={f === firstSpicy ? '' : undefined}
          title={_(f.description)}
          onClick={() => onSelect(f.id)}
        >
          {_(f.name)}
          {f.modified && (
            <span class="chip-dot" title={t`Changed by you`}>
              ●
            </span>
          )}
        </Chip>
      ))}
    </ChipRow>
  );
}

/** What you're looking at: everything, or one topic. */
export function TopicRow({ topics, activeId, allText, onSelect, onAdd }) {
  const { _, t } = useLingui();
  return (
    <ChipRow
      label={t`Topic`}
      title={t`What you’re looking at`}
      activeKey={activeId || 'all'}
    >
      <Chip active={!activeId} class="topic" onClick={() => onSelect(null)}>
        {allText}
      </Chip>
      {topics
        .filter((t) => !t.hideEverywhere)
        .map((t) => (
          <Chip
            key={t.id}
            active={t.id === activeId}
            class="topic"
            onClick={() => onSelect(t.id)}
          >
            {_(t.label)}
          </Chip>
        ))}
      <button type="button" class="foryou-chip tune" onClick={onAdd}>
        <Icon icon="plus" size="s" /> <Trans>Topic</Trans>
      </button>
    </ChipRow>
  );
}

/** `progress` while gathering, else the `error`, else the summary (children). */
export function StatusLine({
  progress,
  error,
  onRetry,
  ranked,
  reloading,
  reloadTitle,
  onReload,
  children,
}) {
  const { t } = useLingui();
  const busy = !!progress || reloading;
  return (
    <div class={`foryou-status ${progress ? 'busy' : ''}`}>
      {/* Too long for a phone: it scrolls sideways */}
      {progress ||
        (error ? (
          <span class="foryou-error">
            <Icon icon="alert" size="s" /> {error}{' '}
            <button type="button" class="plain6 small" onClick={onRetry}>
              <Trans>Retry</Trans>
            </button>
          </span>
        ) : (
          <span class="foryou-summary">{children}</span>
        ))}
      {!!ranked.length && !progress && (
        <MixBar ranked={ranked} size={MIX_SIZE} compact />
      )}
      <button
        type="button"
        class={`plain4 small foryou-refresh ${busy ? 'spinning' : ''}`}
        disabled={busy}
        onClick={onReload}
        title={reloadTitle}
      >
        <Icon icon="refresh" size="m" alt={t`Full reload`} />
      </button>
    </div>
  );
}

/**
 * Horizontally scrolling chip row that also works with a mouse: the wheel scrolls
 * sideways, arrow buttons appear at the edges when there's more, and the active chip
 * is kept in view.
 */
function ChipScroller({ children, class: className = '', activeKey, ...rest }) {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const update = () => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const x = Math.abs(el.scrollLeft);
    const start = x > 2;
    const end = x < max - 2;
    setEdges((was) =>
      was.start === start && was.end === end ? was : { start, end },
    );
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth) return;
      // Trackpads already scroll sideways; convert vertical mouse-wheel motion.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = el.scrollWidth - el.clientWidth;
      const atEnd =
        (e.deltaY > 0 && el.scrollLeft >= max - 1) ||
        (e.deltaY < 0 && el.scrollLeft <= 0);
      if (atEnd) return; // let the page scroll once the row is at its end
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : 1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);

  // With the next frame: measuring right away would lay the page out an extra time.
  useEffect(() => {
    const frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [children]);

  // Keep the selected chip visible.
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector('[aria-selected="true"]');
    if (!active) return;
    const a = active.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (a.left < b.left + 24 || a.right > b.right - 24) {
      el.scrollBy({
        left: a.left - b.left - b.width / 2 + a.width / 2,
        behavior: 'smooth',
      });
    }
  }, [activeKey]);

  const page = (dir) => {
    const el = ref.current;
    if (el)
      el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' });
  };

  return (
    <div
      class={`chip-scroller ${edges.start ? 'more-start' : ''} ${edges.end ? 'more-end' : ''}`}
    >
      {edges.start && (
        <button
          type="button"
          class="chip-scroll-btn start"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => page(-1)}
        >
          <Icon icon="chevron-left" size="s" />
        </button>
      )}
      <div ref={ref} class={className} {...rest}>
        {children}
      </div>
      {edges.end && (
        <button
          type="button"
          class="chip-scroll-btn end"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => page(1)}
        >
          <Icon icon="chevron-right" size="s" />
        </button>
      )}
    </div>
  );
}
