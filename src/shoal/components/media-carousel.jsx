import { t } from '@lingui/core/macro';
import { forwardRef } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import Icon from '../../components/icon';
import isRTL from '../../utils/is-rtl';

// Shoal: posts with several photos or videos show them in a row that swipes sideways, like
// Phanpy's .media-container otherwise. Every item is shown whole, in a box shaped like the
// first one: never taller than 9:16, never wider than 2:1.
function firstRatio(media) {
  const { width, height } = media?.meta?.small || media?.meta?.original || {};
  const ratio = width && height ? width / height : 4 / 3;
  return Math.min(2, Math.max(9 / 16, ratio));
}

/** `children`: the <Media>s. */
const MediaCarousel = forwardRef(({ children }, ref) => {
  const trackRef = useRef();
  const [index, setIndex] = useState(0);
  const count = children.length;

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onScroll = () => {
      const { clientWidth, scrollLeft } = track;
      if (clientWidth) setIndex(Math.round(Math.abs(scrollLeft) / clientWidth));
    };
    track.addEventListener('scroll', onScroll, { passive: true });
    return () => track.removeEventListener('scroll', onScroll);
  }, []);

  const go = (e, to) => {
    e.preventDefault();
    e.stopPropagation();
    const track = trackRef.current;
    if (!track) return;
    const i = Math.max(0, Math.min(count - 1, to));
    track.scrollTo({
      left: track.clientWidth * i * (isRTL() ? -1 : 1),
      behavior: 'smooth',
    });
  };

  return (
    <div
      ref={ref}
      class="media-container media-carousel"
      style={{ '--r': firstRatio(children[0].props.media) }}
    >
      <div class="media-carousel-frame">
        <div class="media-carousel-track" ref={trackRef}>
          {children.map((child) => (
            <div class="media-carousel-item" key={child.key}>
              {child}
            </div>
          ))}
        </div>
        <span class="media-carousel-count" aria-hidden="true">
          {index + 1}/{count}
        </span>
        <button
          type="button"
          class="media-carousel-arrow prev"
          hidden={index === 0}
          onClick={(e) => go(e, index - 1)}
        >
          <Icon icon="chevron-left" alt={t`Previous image`} />
        </button>
        <button
          type="button"
          class="media-carousel-arrow next"
          hidden={index >= count - 1}
          onClick={(e) => go(e, index + 1)}
        >
          <Icon icon="chevron-right" alt={t`Next image`} />
        </button>
      </div>
      <div class="media-carousel-dots" aria-hidden="true">
        {children.map((child, i) => (
          <span
            key={child.key}
            class={`media-carousel-dot ${i === index ? 'active' : ''}`}
          />
        ))}
      </div>
    </div>
  );
});

export default MediaCarousel;
