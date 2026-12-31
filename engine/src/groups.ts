/**
 * Fediverse communities ("groups") as a first-class source: Lemmy, PieFed (and,
 * through your Mastodon server, Mbin, Friendica groups, etc.).
 *
 * Lemmy and PieFed expose public, CORS-enabled read APIs, so posts are read
 * directly and mapped into the Mastodon status shape the rest of the engine uses.
 * Their `ap_id` (ActivityPub id) is used as the post URL, so your Mastodon server can
 * resolve them for liking (= upvote) and replying (= comment), like any remote post.
 */
import type { MastoClient } from './client.ts';
import { renderMarkdown } from './markdown.ts';
import type { Status } from './types.ts';
import { escapeHtml, hostOf, htmlToText, httpUrl, isoDate } from './util.ts';

export interface GroupRef {
  name: string;
  host: string;
  handle: string; // name@host
}

/**
 * Is this account a Lemmy-style community? Mastodon's `group` flag is unreliable (accounts
 * stored before a server knew better report false), so the profile URL counts too:
 * Lemmy/PieFed use /c/name, Mbin/Kbin /m/name.
 */
export function isGroupAccount(
  a: { group?: boolean; url?: string; uri?: string } | null | undefined,
): boolean {
  if (!a) return false;
  if (a.group) return true;
  return [a.url, a.uri].some((u) =>
    /^https?:\/\/[^/]+\/(c|m)\/[^/?#]+\/?$/i.test(String(u || '')),
  );
}

/** Accepts "!linux@lemmy.ml", "linux@lemmy.ml", "https://lemmy.ml/c/linux", "https://piefed.social/c/x". */
export function parseGroup(input: string): GroupRef | null {
  const s = (input || '').trim();
  const url = s.match(
    /^https?:\/\/([^/]+)\/(?:c|m)\/([^/?#@]+)(?:@([^/?#]+))?/i,
  );
  if (url) {
    const host = (url[3] || url[1]).toLowerCase();
    const name = url[2].toLowerCase();
    return { name, host, handle: `${name}@${host}` };
  }
  const m = s.replace(/^[!@]/, '').match(/^([\w.-]+)@([\w.-]+\.[a-z]{2,})$/i);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const host = m[2].toLowerCase();
  return { name, host, handle: `${name}@${host}` };
}

export function cleanGroup(input: string): string {
  return parseGroup(input)?.handle ?? '';
}

/** A Lemmy post's link: either an image to show or a page to link to. */
export function postLink(post: any): { url?: string; image?: string } {
  const url = httpUrl(post?.url);
  if (!url) return {};
  const isImage =
    /^image\//.test(post.urlContentType ?? '') ||
    /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(url);
  return isImage ? { image: url } : { url };
}

/**
 * Map a (camelized) Lemmy/PieFed post view to the Mastodon status shape.
 * The group handle is attached as `_group` for explanations.
 */
export function groupPostToStatus(pv: any, server: string): Status | null {
  const post = pv?.post;
  const apId = httpUrl(post?.apId);
  if (!apId) return null;
  const creator = pv.creator ?? {};
  const community = pv.community ?? {};
  const counts = pv.counts ?? {};
  const title: string = post.name ?? post.title ?? '';
  const communityHost = hostOf(community.actorId) || server;
  const group = `${String(community.name ?? '').toLowerCase()}@${communityHost}`;
  const creatorHost = hostOf(creator.actorId) || server;
  const { url, image } = postLink(post);
  const body = post.body ? renderMarkdown(post.body, {}, 1200) : '';
  const link = url
    ? `<p><a href="${escapeHtml(url)}" rel="nofollow noopener" target="_blank">${escapeHtml(url)}</a></p>`
    : '';
  return {
    id: `group:${server}:${post.id}`,
    uri: apId,
    url: apId,
    createdAt: isoDate(post.published),
    account: {
      id: `group-user:${creatorHost}:${creator.id ?? creator.name}`,
      acct: `${creator.name ?? 'unknown'}@${creatorHost}`,
      username: creator.name ?? 'unknown',
      displayName: creator.displayName || creator.name || 'unknown',
      url: httpUrl(creator.actorId) ?? '',
      avatar: httpUrl(creator.avatar) ?? '',
      avatarStatic: httpUrl(creator.avatar) ?? '',
      bot: !!creator.botAccount,
    },
    content: `<p><strong>${escapeHtml(title)}</strong></p>${body}${link}`,
    spoilerText: post.nsfw ? 'NSFW' : '',
    sensitive: !!post.nsfw,
    visibility: 'public',
    language: null,
    repliesCount: counts.comments ?? 0,
    reblogsCount: 0,
    favouritesCount: Math.max(0, counts.upvotes ?? counts.score ?? 0),
    tags: community.name
      ? [{ name: String(community.name).toLowerCase() }]
      : [],
    mentions: [],
    mediaAttachments: image
      ? [
          {
            id: `img:${post.id}`,
            type: 'image',
            description: post.altText ?? null,
          },
        ]
      : [],
    card: url
      ? {
          url,
          title: post.embedTitle ?? title,
          image: httpUrl(post.thumbnailUrl) ?? null,
          embedUrl: httpUrl(post.embedVideoUrl),
        }
      : null,
    _group: group,
    _groupTitle: community.title ?? community.name,
  } as Status;
}

/** How to read each host's communities (cached for the session). */
const PLATFORM = new Map<string, 'lemmy' | 'piefed' | 'hub' | 'none'>();

/**
 * Read a community's posts directly (Lemmy API, then PieFed's). If the host can't be
 * read anonymously (e.g. a private PieFed API) its federated copy on a big Lemmy hub
 * is used. Returns null if none of that works, so the caller can fall back to the
 * Mastodon route.
 */
export async function fetchGroupDirect(
  anon: MastoClient,
  g: GroupRef,
  sort: 'Hot' | 'New' | 'Active' = 'Hot',
  limit = 20,
  hubHost = GROUP_SEARCH_HUB,
): Promise<Status[] | null> {
  const known = PLATFORM.get(g.host);
  const tries: ('lemmy' | 'piefed')[] =
    known === 'none' || known === 'hub'
      ? []
      : known
        ? [known]
        : ['lemmy', 'piefed'];
  for (const p of tries) {
    try {
      const path = p === 'lemmy' ? '/api/v3/post/list' : '/api/alpha/post/list';
      const res = await anon.get<{ posts: any[] }>(path, {
        community_name: g.name,
        sort,
        limit,
        type_: 'All',
      });
      if (!Array.isArray(res?.posts)) throw new Error('not a group API');
      PLATFORM.set(g.host, p);
      return res.posts
        .map((pv) => groupPostToStatus(pv, g.host))
        .filter((s): s is Status => !!s);
    } catch (e) {
      // Private PieFed servers ("instance_is_private"): read their federated copy on the hub.
      if ((e as { code?: string })?.code === 'instance_is_private') {
        PLATFORM.set(g.host, 'hub');
        break;
      }
      if (
        (e as { status?: number })?.status === 404 &&
        p === tries[tries.length - 1]
      )
        PLATFORM.set(g.host, 'none');
    }
  }
  if (g.host !== hubHost) {
    try {
      const hub = anon.forServer(hubHost);
      const res = await hub.get<{ posts: any[] }>('/api/v3/post/list', {
        community_name: `${g.name}@${g.host}`,
        sort,
        limit,
        type_: 'All',
      });
      if (Array.isArray(res?.posts)) {
        if (!tries.length || PLATFORM.get(g.host) !== 'lemmy')
          PLATFORM.set(g.host, 'hub');
        return res.posts
          .map((pv) => groupPostToStatus(pv, hubHost))
          .filter((s): s is Status => !!s);
      }
    } catch {
      // not federated to the hub either
    }
  }
  return null;
}

/**
 * Fallback for other group software (Mbin, Friendica groups, …): let your Mastodon
 * server resolve the group actor and list the posts it knows about.
 */
export async function fetchGroupViaMastodon(
  home: MastoClient,
  g: GroupRef,
  limit = 20,
): Promise<Status[]> {
  if (!home.authenticated) return [];
  const res = await home.get<{ accounts: any[] }>('/api/v2/search', {
    q: `@${g.handle}`,
    type: 'accounts',
    resolve: true,
    limit: 1,
  });
  const acct = res?.accounts?.[0];
  if (!acct?.id) return [];
  const list = await home.get<Status[]>(
    `/api/v1/accounts/${acct.id}/statuses`,
    { limit },
  );
  return (list || []).map(
    (s) => ({ ...(s.reblog ?? s), _group: g.handle }) as Status,
  );
}

export interface GroupSearchResult {
  handle: string;
  title: string;
  subscribers: number;
  activeWeek: number;
  description: string;
  icon?: string;
}

/** Search communities across the threadiverse via a big Lemmy instance. */
export async function searchGroups(
  anon: MastoClient,
  q: string,
  limit = 8,
): Promise<GroupSearchResult[]> {
  const query = q.replace(/^!/, '').trim();
  if (query.length < 2) return [];
  const res = await anon.get<{ communities: any[] }>('/api/v3/search', {
    q: query,
    type_: 'Communities',
    sort: 'TopAll',
    listing_type: 'All',
    limit,
  });
  return (res?.communities || [])
    .map((cv) => {
      const c = cv.community ?? {};
      const host = hostOf(c.actorId);
      return {
        handle: `${String(c.name).toLowerCase()}@${host}`,
        title: c.title ?? c.name,
        subscribers: cv.counts?.subscribers ?? 0,
        activeWeek: cv.counts?.usersActiveWeek ?? 0,
        description: htmlToText(c.description ?? '').slice(0, 140),
        icon: httpUrl(c.icon),
      };
    })
    .filter((r) => r.handle.includes('@') && !r.handle.endsWith('@'))
    .sort(
      (a, b) => b.activeWeek - a.activeWeek || b.subscribers - a.subscribers,
    );
}

export const GROUP_SEARCH_HUB = 'lemmy.world';
