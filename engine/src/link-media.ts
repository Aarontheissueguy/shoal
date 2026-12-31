/**
 * Links that are really a picture or a video: what to show in the post instead of a link
 * card. Files are preferred over a site's own player; a player (`frame`) is only used where
 * the site gives out nothing else. Hosts not listed here stay normal links.
 */
export interface LinkMedia {
  kind: 'image' | 'video' | 'frame' | 'streamable';
  /** Where to find it. Videos: tried in order until one plays. */
  src: string[];
  poster?: string;
  /** The page may hold a picture instead of a video: shown when no `src` plays. */
  orImage?: string;
  /** Players: width / height, and whether it loads by itself or waits for a tap. */
  ratio?: number;
  auto?: boolean;
}

const VIDEO_FILE = /\.(mp4|webm|m4v|mov)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif)$/i;

const frame = (src: string, extra: Partial<LinkMedia> = {}): LinkMedia => ({
  kind: 'frame',
  src: [src],
  ratio: 16 / 9,
  ...extra,
});

function imgur(path: string[], file: string): LinkMedia | null {
  const album = /^(a|gallery)$/.test(path[0] ?? '') || path[0] === 't';
  if (album) {
    // Newer links put a title in front: /gallery/some-title-AbC1234
    const id = path.at(-1)?.split('-').at(-1) ?? '';
    if (!/^\w{5,8}$/.test(id) || path.length < 2) return null;
    return frame(`https://imgur.com/a/${id}/embed?pub=true`, {
      ratio: 4 / 5,
      auto: true,
    });
  }
  const [, id, ext] = file.match(/^(\w{5,8})(?:\.(\w+))?$/) ?? [];
  if (!id || path.length !== 1) return null;
  const image = `https://i.imgur.com/${id}.jpg`;
  if (ext && IMAGE_FILE.test(file) && !/gif$/i.test(ext))
    return { kind: 'image', src: [`https://i.imgur.com/${file}`] };
  // GIFs too: Imgur has every one as a much smaller video.
  return {
    kind: 'video',
    src: [`https://i.imgur.com/${id}.mp4`],
    poster: image,
    orImage: ext === 'gif' ? `https://i.imgur.com/${file}` : image,
  };
}

function youtube(url: URL, host: string, path: string[]): LinkMedia | null {
  const short = path[0] === 'shorts';
  const id =
    host === 'youtu.be'
      ? path[0]
      : /^(shorts|embed|live)$/.test(path[0] ?? '')
        ? path[1]
        : path[0] === 'watch'
          ? url.searchParams.get('v')
          : null;
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const t = url.searchParams.get('t') ?? url.searchParams.get('start') ?? '';
  const [, h, m, s] = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/) ?? [];
  const start = Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
  return frame(
    `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0${start ? `&start=${start}` : ''}`,
    {
      ratio: short ? 9 / 16 : 16 / 9,
      poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    },
  );
}

/** `embed`: the address of the page's own player, if the server found one. */
export function linkMedia(link?: string, embed?: string): LinkMedia | null {
  const url = link && URL.canParse(link) ? new URL(link) : null;
  if (url?.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const path = url.pathname.split('/').filter(Boolean);
  const file = path.at(-1) ?? '';

  switch (host) {
    case 'imgur.com':
    case 'i.imgur.com':
      return imgur(path, file);
    case 'redgifs.com':
    case 'v3.redgifs.com': {
      const [, id] = url.pathname.match(/^\/(?:watch|ifr)\/([a-z0-9]+)/i) ?? [];
      return id
        ? frame(`https://www.redgifs.com/ifr/${id.toLowerCase()}`, {
            ratio: 4 / 5,
            auto: true,
          })
        : null;
    }
    case 'streamable.com': {
      const id = path.at(-1) ?? '';
      return /^[a-z0-9]{4,10}$/i.test(id) &&
        (path.length === 1 || /^[eos]$/.test(path[0]!))
        ? { kind: 'streamable', src: [id] }
        : null;
    }
    case 'v.redd.it': {
      const [id] = path;
      if (!id) return null;
      const at = (name: string) => `https://v.redd.it/${id}/${name}.mp4`;
      const known = VIDEO_FILE.test(file) ? [url.href] : [];
      return {
        kind: 'video',
        src: [
          ...known,
          ...['CMAF_720', 'CMAF_480', 'DASH_720', 'DASH_480', 'DASH_360'].map(
            at,
          ),
        ],
      };
    }
    case 'giphy.com':
    case 'media.giphy.com':
    case 'i.giphy.com': {
      const id =
        host === 'giphy.com'
          ? path[0] === 'gifs' && path[1]?.split('-').at(-1)
          : path[0] === 'media'
            ? path.length > 3
              ? path[2]
              : path[1]
            : file.split('.')[0];
      return id && /^\w{8,}$/.test(id)
        ? {
            kind: 'video',
            src: [`https://i.giphy.com/media/${id}/giphy.mp4`],
            poster: `https://i.giphy.com/media/${id}/giphy_s.gif`,
          }
        : null;
    }
    case 'youtube.com':
    case 'music.youtube.com':
    case 'youtube-nocookie.com':
    case 'youtu.be':
      return youtube(url, host, path);
    case 'vimeo.com':
      return /^\d+$/.test(path[0] ?? '')
        ? frame(`https://player.vimeo.com/video/${path[0]}?autoplay=1&dnt=1`)
        : null;
  }
  if (VIDEO_FILE.test(file)) return { kind: 'video', src: [url.href] };
  if (IMAGE_FILE.test(file)) return { kind: 'image', src: [url.href] };
  // PeerTube runs on many servers; its player always lives here.
  if (embed && URL.canParse(embed)) {
    const player = new URL(embed);
    if (
      player.protocol === 'https:' &&
      player.host === url.host &&
      /^\/videos\/embed\/[\w-]+$/.test(player.pathname)
    )
      return frame(`${player.origin}${player.pathname}?autoplay=1&p2p=0`);
  }
  return null;
}
