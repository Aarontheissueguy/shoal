import './link-media.css';

import { useLingui } from '@lingui/react/macro';
import { useEffect, useRef, useState } from 'preact/hooks';

import Icon from '../../components/icon';
import Media from '../../components/media';
import getDomain from '../../utils/get-domain';
import states from '../../utils/states';
import { isLite } from '../utils/lite-mode';

// Shoal: a link that is really a picture or video, shown in the post like on Reddit. Which
// links, and where their files are: engine/src/link-media.ts.

/** Nothing plays by itself for people who asked for less. */
const quiet = () =>
  isLite() ||
  !!navigator.connection?.saveData ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 'far' → 'near' (within a screen) → 'here' (at least half of it on screen). */
function useNearness(ref) {
  const [near, setNear] = useState(false);
  const [here, setHere] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const last = (entries) => entries.at(-1);
    const nearby = new IntersectionObserver(
      (entries) => setNear(last(entries).isIntersecting),
      { rootMargin: '100% 0px' },
    );
    const visible = new IntersectionObserver(
      (entries) => setHere(last(entries).intersectionRatio >= 0.5),
      { threshold: [0, 0.5, 1] },
    );
    nearby.observe(el);
    visible.observe(el);
    return () => {
      nearby.disconnect();
      visible.disconnect();
    };
  }, []);
  return here ? 'here' : near ? 'near' : 'far';
}

const stop = (e) => {
  e.preventDefault();
  e.stopPropagation();
};
const view = (media) => {
  states.showMediaModal = { mediaAttachments: [media], mediaIndex: 0 };
};

function Picture({ src, onFail }) {
  const media = { id: src, type: 'image', url: src, previewUrl: src };
  return (
    <div
      class="media-container media-eq1"
      // Imgur answers with a small "removed" picture instead of an error.
      onLoadCapture={({ target: { naturalWidth: w, naturalHeight: h } }) => {
        if (/imgur\.com\//.test(src) && w === 161 && h === 81) onFail();
      }}
      onErrorCapture={onFail}
    >
      <Media
        media={media}
        onClick={(e) => {
          stop(e);
          view(media);
        }}
      />
    </div>
  );
}

/** Plays silently while on screen; a tap opens it with sound and controls. */
function Clip({ sources, poster, onFail }) {
  const { t } = useLingui();
  const ref = useRef();
  const nearness = useNearness(ref);
  const [tried, setTried] = useState(0);
  const [playing, setPlaying] = useState(false);
  const src = sources[tried];
  // Loaded once it comes near; after that it only pauses.
  const [load, setLoad] = useState(false);
  useEffect(() => {
    if (nearness !== 'far') setLoad(true);
  }, [nearness]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (nearness === 'here' && !quiet() && !states.showMediaModal)
      video.play().catch(() => {});
    else video.pause();
  }, [nearness, load, src]);

  return (
    <button
      type="button"
      class="link-media-stage"
      aria-label={t`Open video`}
      onClick={(e) => {
        stop(e);
        const {
          videoWidth: width,
          videoHeight: height,
          duration,
        } = ref.current || {};
        ref.current?.pause();
        view({
          id: src,
          type: 'video',
          url: src,
          previewUrl: poster,
          meta: width ? { original: { width, height, duration } } : undefined,
        });
      }}
    >
      <video
        ref={ref}
        key={src}
        src={load ? src : undefined}
        poster={load ? poster : undefined}
        preload={quiet() && poster ? 'none' : 'metadata'}
        muted
        loop
        playsInline
        disablePictureInPicture
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => {
          if (!load) return;
          if (tried + 1 < sources.length) setTried(tried + 1);
          else onFail();
        }}
      />
      {!playing && (
        <span class="link-media-play">
          <Icon icon="play" size="xl" alt={t`Play`} />
        </span>
      )}
    </button>
  );
}

function Player({ src, poster, ratio, auto, title }) {
  const { t } = useLingui();
  const ref = useRef();
  const nearness = useNearness(ref);
  const [tapped, setTapped] = useState(false);
  const [height, setHeight] = useState(null);
  const shown = tapped || (auto && !quiet() && nearness !== 'far');

  // Imgur's player says how tall it is.
  useEffect(() => {
    if (!shown) return;
    const onMessage = ({ data, source, origin }) => {
      if (origin !== 'https://imgur.com') return;
      if (source !== ref.current?.querySelector('iframe')?.contentWindow)
        return;
      try {
        const { message, height } = JSON.parse(data);
        if (message === 'resize_imgur' && height > 50) setHeight(height);
      } catch (e) {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [shown]);

  return (
    <div
      ref={ref}
      class="link-media-stage link-media-frame"
      style={height ? { height: `${height}px` } : { '--r': ratio }}
      onClick={(e) => {
        stop(e);
        setTapped(true);
      }}
    >
      {shown ? (
        <iframe
          src={src}
          title={title || t`Player`}
          // No access to Shoal, and it can't send you to another page.
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <>
          {poster && <img src={poster} alt="" loading="lazy" />}
          <button type="button" class="link-media-play" tabIndex={0}>
            <Icon icon="play" size="xl" alt={t`Play`} />
          </button>
        </>
      )}
    </div>
  );
}

// Streamable's addresses come as `//…` and sometimes as `https:https://…`.
const absolute = (url) =>
  url.replace(/^https:(?=https:)/, '').replace(/^\/\//, 'https://');

/** Streamable tells where the file is (the address only works for a while). */
function Streamable({ id, poster, title }) {
  const ref = useRef();
  const nearness = useNearness(ref);
  const [found, setFound] = useState(null);
  const near = nearness !== 'far';
  useEffect(() => {
    if (!near || found) return;
    let alive = true;
    fetch(`https://api.streamable.com/videos/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        const file = v?.files?.mp4?.url || v?.files?.['mp4-mobile']?.url;
        if (alive)
          setFound({
            src: file && absolute(file),
            poster: v?.thumbnail_url && absolute(v.thumbnail_url),
          });
      })
      .catch(() => alive && setFound({}));
    return () => {
      alive = false;
    };
  }, [id, near]);
  if (found?.src)
    return (
      <Clip
        sources={[found.src]}
        poster={poster || found.poster}
        onFail={() => setFound({})}
      />
    );
  if (found)
    return (
      <Player
        src={`https://streamable.com/e/${id}`}
        poster={poster}
        ratio={16 / 9}
        title={title}
      />
    );
  return (
    <div
      ref={ref}
      class="link-media-stage link-media-frame"
      style={{ '--r': 16 / 9 }}
    />
  );
}

/** `media`: from linkMedia(). `onFail`: it can't be shown, use a link instead. */
export default function LinkMedia({ media, url, title, thumbnail, onFail }) {
  const { t } = useLingui();
  const [asImage, setAsImage] = useState(false);
  const { kind, src, orImage, ratio, auto } = media;
  const poster = media.poster || thumbnail;
  if (kind === 'image' || asImage)
    return <Picture src={asImage ? orImage : src[0]} onFail={onFail} />;
  return (
    <div class="link-media">
      {kind === 'video' ? (
        <Clip
          sources={src}
          poster={poster}
          onFail={() => (orImage ? setAsImage(true) : onFail())}
        />
      ) : kind === 'streamable' ? (
        <Streamable id={src[0]} poster={poster} title={title} />
      ) : (
        <Player
          src={src[0]}
          poster={poster}
          ratio={ratio}
          auto={auto}
          title={title}
        />
      )}
      <a
        class="link-media-source"
        href={url}
        target="_blank"
        rel="nofollow noopener"
        onClick={(e) => e.stopPropagation()}
      >
        <Icon icon="external" size="s" alt={t`Open`} />
        <span>
          {getDomain(url)}
          {/* A title that is just the address says nothing new. */}
          {title && !url.includes(title) && ` · ${title}`}
        </span>
      </a>
    </div>
  );
}
