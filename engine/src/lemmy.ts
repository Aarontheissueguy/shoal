/**
 * Reading Lemmy-style communities (Lemmy, and PieFed/Mbin communities through a Lemmy
 * hub) the way Lemmy shows them: communities with posts, scores and comment trees,
 * and people's post histories. Read-only and anonymous; interacting (upvote = like,
 * reply, join = follow) happens through the user's Mastodon account in the app.
 */
import { MastoClient } from './client.ts';
import { GROUP_SEARCH_HUB, parseGroup, postLink } from './groups.ts';
import { renderMarkdown, type MarkdownOptions } from './markdown.ts';
import { decodeEntities, hostOf, httpUrl, isoDate } from './util.ts';

/** How `!community` / `@person` links in Lemmy text are linked (the app points them at its own pages). */
let mdOptions: MarkdownOptions = {};
export function setLemmyLinks(opts: MarkdownOptions) {
  mdOptions = opts;
}
const md = (text: string, max: number) => renderMarkdown(text, mdOptions, max);

type LemmySort =
  | 'Hot'
  | 'Active'
  | 'New'
  | 'TopDay'
  | 'TopWeek'
  | 'TopMonth'
  | 'TopAll'
  | 'MostComments';
type CommentSort = 'Hot' | 'Top' | 'New' | 'Old';

interface LPerson {
  handle: string; // name@host
  name: string;
  displayName: string;
  avatar?: string;
  apId: string;
  bot?: boolean;
}

interface LCommunity {
  handle: string; // name@host
  name: string;
  title: string;
  description: string; // HTML
  /** First ~160 characters of the description as plain text (for lists). */
  summary: string;
  icon?: string;
  banner?: string;
  apId: string;
  nsfw?: boolean;
  subscribers: number;
  posts: number;
  activeDay: number;
  activeWeek: number;
  activeMonth: number;
}

interface LPost {
  /** Server the post was read from, and its id there (comments are read from the same server). */
  server: string;
  id: number;
  apId: string;
  title: string;
  url?: string;
  thumbnail?: string;
  image?: string; // when the link itself is an image
  embed?: string; // the linked page's own video player, if it has one
  body: string; // HTML
  nsfw: boolean;
  featured: boolean;
  /** Pinned by the community's moderators (not just by the server). */
  pinnedInCommunity?: boolean;
  locked: boolean;
  published: string;
  score: number;
  upvotes: number;
  downvotes: number;
  comments: number;
  author: LPerson;
  community: { handle: string; title: string; icon?: string };
}

interface LComment {
  id: number;
  apId: string;
  body: string; // HTML
  published: string;
  score: number;
  upvotes: number;
  author: LPerson;
  deleted: boolean;
  depth: number;
  childCount: number;
  children: LComment[];
  /** Set on comments in a person's history. */
  post?: { id: number; title: string; community: string };
}

function person(p: any): LPerson {
  const host = hostOf(p?.actorId);
  return {
    handle: `${p?.name ?? 'unknown'}@${host}`,
    name: p?.name ?? 'unknown',
    displayName: p?.displayName || p?.name || 'unknown',
    avatar: httpUrl(p?.avatar),
    apId: httpUrl(p?.actorId) ?? '',
    bot: !!p?.botAccount,
  };
}

/** Markdown → one line of plain text. */
function plainSummary(src: string, max = 160): string {
  const text = src
    .replace(/:::\s*spoiler[^\n]*\n[\s\S]*?\n:::/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*\-+\s]+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/https?:\/\/\S+/g, '');
  const t = decodeEntities(text).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function toCommunity(cv: any): LCommunity {
  const c = cv?.community ?? {};
  const n = cv?.counts ?? {};
  return {
    handle: `${String(c.name ?? '').toLowerCase()}@${hostOf(c.actorId)}`,
    name: c.name ?? '',
    title: c.title || c.name || '',
    description: c.description ? md(c.description, 6_000) : '',
    summary: plainSummary(c.description ?? ''),
    icon: httpUrl(c.icon),
    banner: httpUrl(c.banner),
    apId: httpUrl(c.actorId) ?? '',
    nsfw: !!c.nsfw,
    subscribers: n.subscribers ?? 0,
    posts: n.posts ?? 0,
    activeDay: n.usersActiveDay ?? 0,
    activeWeek: n.usersActiveWeek ?? 0,
    activeMonth: n.usersActiveMonth ?? 0,
  };
}

export function toPost(pv: any, server: string): LPost | null {
  const p = pv?.post;
  const apId = httpUrl(p?.apId);
  if (!apId) return null;
  const n = pv.counts ?? {};
  const c = pv.community ?? {};
  const { url, image } = postLink(p);
  return {
    server,
    id: p.id,
    apId,
    title: p.name ?? p.title ?? '',
    url,
    image,
    embed: httpUrl(p.embedVideoUrl),
    thumbnail: httpUrl(p.thumbnailUrl) || image,
    body: p.body ? md(p.body, 40_000) : '',
    nsfw: !!p.nsfw,
    featured: !!(p.featuredCommunity || p.featuredLocal),
    pinnedInCommunity: !!p.featuredCommunity,
    locked: !!p.locked,
    published: isoDate(p.published),
    score: n.score ?? (n.upvotes ?? 0) - (n.downvotes ?? 0),
    upvotes: n.upvotes ?? 0,
    downvotes: n.downvotes ?? 0,
    comments: n.comments ?? 0,
    author: person(pv.creator),
    community: {
      handle: `${String(c.name ?? '').toLowerCase()}@${hostOf(c.actorId)}`,
      title: c.title || c.name || '',
      icon: httpUrl(c.icon),
    },
  };
}

function toComment(cv: any): LComment {
  const c = cv?.comment ?? {};
  const n = cv?.counts ?? {};
  const path = String(c.path ?? '0').split('.');
  return {
    id: c.id,
    apId: httpUrl(c.apId) ?? '',
    body: c.deleted || c.removed ? '' : md(c.content ?? '', 20_000),
    published: isoDate(c.published),
    score: n.score ?? 0,
    upvotes: n.upvotes ?? 0,
    author: person(cv.creator),
    deleted: !!(c.deleted || c.removed),
    depth: Math.max(0, path.length - 2),
    childCount: n.childCount ?? 0,
    children: [],
    post: cv.post
      ? {
          id: cv.post.id,
          title: cv.post.name ?? '',
          community: `${String(cv.community?.name ?? '').toLowerCase()}@${hostOf(cv.community?.actorId)}`,
        }
      : undefined,
  };
}

/** Lemmy's hot rank: votes count on a log scale and fade with age, to nothing after a week. */
function hotRank(c: LComment, now: number): number {
  const hours = Math.max(0, (now - Date.parse(c.published)) / 3_600_000);
  if (!(hours < 24 * 7)) return 0;
  return Math.log10(Math.max(2, c.score + 2)) / (hours + 2) ** 1.8;
}

/** A sorted copy of a comment tree: the same comments, so nothing has to be loaded again. */
export function sortComments(
  tree: LComment[],
  sort: CommentSort,
  now = Date.now(),
): LComment[] {
  const time = (c: LComment) => Date.parse(c.published) || 0;
  const by: Record<CommentSort, (a: LComment, b: LComment) => number> = {
    Hot: (a, b) => hotRank(b, now) - hotRank(a, now) || b.score - a.score,
    Top: (a, b) => b.score - a.score || time(b) - time(a),
    New: (a, b) => time(b) - time(a),
    Old: (a, b) => time(a) - time(b),
  };
  const level = (list: LComment[]): LComment[] =>
    list
      .map((c) =>
        c.children.length ? { ...c, children: level(c.children) } : c,
      )
      .sort(by[sort] ?? by.Hot);
  return level(tree);
}

/** Build the reply tree from Lemmy's flat list (each comment has a materialised `path`). */
function commentTree(list: any[]): LComment[] {
  const byId = new Map<number, LComment>();
  const roots: LComment[] = [];
  const parents = new Map<number, number | undefined>();
  for (const cv of list) {
    const c = toComment(cv);
    byId.set(c.id, c);
    const path = String(cv?.comment?.path ?? '0')
      .split('.')
      .map(Number);
    parents.set(c.id, path.length > 2 ? path[path.length - 2] : undefined);
  }
  for (const c of byId.values()) {
    const parent = parents.get(c.id);
    const p = parent !== undefined ? byId.get(parent) : undefined;
    if (p) p.children.push(c);
    else roots.push(c);
  }
  return roots;
}

/**
 * Anonymous reader. Requests go to the community's own server when it speaks the
 * Lemmy API, otherwise to the hub (which knows federated communities as name@host).
 */
export class LemmyReader {
  private hub: string;
  private client: MastoClient;
  /** Per host: true = speaks the Lemmy API directly, false = read it through the hub. */
  private direct: Map<string, boolean>;
  /** "server/id" -> the post's address, by which the hub finds its own copy. */
  private apIds = new Map<string, string>();
  /** Called when `direct` learns something (so the app can remember it between visits). */
  onLearn?: (known: Record<string, boolean>) => void;
  constructor(
    client: MastoClient,
    hub = GROUP_SEARCH_HUB,
    known: Record<string, boolean> = {},
  ) {
    this.client = client;
    this.hub = hub;
    this.direct = new Map(Object.entries(known));
  }

  private on(host: string, timeoutMs?: number) {
    return this.client.forServer(host, timeoutMs);
  }

  private learn(host: string, ok: boolean) {
    if (this.direct.get(host) === ok) return;
    this.direct.set(host, ok);
    this.onLearn?.(Object.fromEntries(this.direct));
  }

  /** GET on the community's host (Lemmy API), else the hub with a qualified name. */
  private async viaHost<T>(
    host: string,
    path: string,
    params: Record<string, unknown>,
    qualify: (p: Record<string, unknown>) => Record<string, unknown>,
  ) {
    if (host && host !== this.hub && this.direct.get(host) !== false) {
      try {
        // Unknown hosts get a short probe so a non-Lemmy server can't stall the page.
        const res = await this.on(
          host,
          this.direct.get(host) ? 10_000 : 4_000,
        ).get<T>(path, params);
        this.learn(host, true);
        return { res, server: host };
      } catch (e) {
        // Only a definite "not here" (or a non-Lemmy answer) means "use the hub from now on".
        const status = (e as { status?: number })?.status;
        if (this.direct.get(host) !== true || (status && status < 500))
          this.learn(host, false);
      }
    }
    const res = await this.on(this.hub).get<T>(
      path,
      host === this.hub ? params : qualify(params),
    );
    return { res, server: this.hub };
  }

  async community(handle: string): Promise<LCommunity | null> {
    const g = parseGroup(handle);
    if (!g) return null;
    const { res } = await this.viaHost<any>(
      g.host,
      '/api/v3/community',
      { name: g.name },
      () => ({ name: `${g.name}@${g.host}` }),
    );
    return res?.communityView ? toCommunity(res.communityView) : null;
  }

  async posts(
    handle: string,
    sort: LemmySort = 'Hot',
    page = 1,
    limit = 20,
  ): Promise<LPost[]> {
    const g = parseGroup(handle);
    if (!g) return [];
    const params = { community_name: g.name, sort, page, limit, type_: 'All' };
    const { res, server } = await this.viaHost<any>(
      g.host,
      '/api/v3/post/list',
      params,
      (p) => ({ ...p, community_name: `${g.name}@${g.host}` }),
    );
    return (res?.posts ?? [])
      .map((pv: any) => toPost(pv, server))
      .filter(Boolean) as LPost[];
  }

  /** Popular posts across the federation (as seen by the hub). */
  async popular(
    sort: LemmySort = 'Hot',
    page = 1,
    limit = 20,
  ): Promise<LPost[]> {
    const res = await this.on(this.hub).get<any>('/api/v3/post/list', {
      type_: 'All',
      sort,
      page,
      limit,
    });
    return (res?.posts ?? [])
      .map((pv: any) => toPost(pv, this.hub))
      .filter(Boolean) as LPost[];
  }

  /** Active communities across the federation. */
  async topCommunities(page = 1, limit = 30): Promise<LCommunity[]> {
    const res = await this.on(this.hub).get<any>('/api/v3/community/list', {
      type_: 'All',
      sort: 'TopMonth',
      page,
      limit,
    });
    return (res?.communities ?? [])
      .map(toCommunity)
      .filter((c: LCommunity) => !c.nsfw);
  }

  /** Remember a post's address, in case its server stops answering. */
  know({ server, id, apId }: Pick<LPost, 'server' | 'id' | 'apId'>) {
    this.apIds.set(`${server}/${id}`, apId);
  }

  /** The hub's copy of a post, for when its server is down or refuses us. */
  private async copyOnHub(server: string, id: number, error: unknown) {
    const status = (error as { status?: number })?.status;
    const gone = status && status < 500 && ![403, 429].includes(status);
    if (server === this.hub || gone) throw error;
    const q =
      this.apIds.get(`${server}/${id}`) || `https://${server}/post/${id}`;
    const res = await this.on(this.hub)
      .get<any>('/api/v3/resolve_object', { q })
      .catch(() => null);
    if (!res?.post?.post) throw error;
    return res.post;
  }

  async post(server: string, id: number): Promise<LPost | null> {
    try {
      const res = await this.on(server).get<any>('/api/v3/post', { id });
      return res?.postView ? toPost(res.postView, server) : null;
    } catch (e) {
      return toPost(await this.copyOnHub(server, id, e), this.hub);
    }
  }

  /** Every comment of a post, as a tree. They're sorted on the device (sortComments). */
  async comments(server: string, postId: number): Promise<LComment[]> {
    try {
      return await this.readComments(server, postId);
    } catch (e) {
      const copy = await this.copyOnHub(server, postId, e);
      return this.readComments(this.hub, copy.post.id);
    }
  }

  private async readComments(
    server: string,
    postId: number,
  ): Promise<LComment[]> {
    const api = this.on(server);
    const res = await api.get<any>('/api/v3/comment/list', {
      post_id: postId,
      sort: 'Hot',
      max_depth: 8,
      limit: 300,
      type_: 'All',
    });
    const first: any[] = res?.comments ?? [];
    if (first.length < 300) return commentTree(first);
    // A big thread: the tree request stops at 300 (and ignores paging), so read every
    // comment page by page instead (a few pages at a time).
    const all = new Map<number, any>();
    const PAGE = 50;
    for (let page = 1; page <= 400; page += 4) {
      const batches = await Promise.all(
        [0, 1, 2, 3].map((i) =>
          api
            .get<any>('/api/v3/comment/list', {
              post_id: postId,
              sort: 'Hot',
              limit: PAGE,
              page: page + i,
              type_: 'All',
            })
            .then((r) => r?.comments ?? [])
            .catch(() => []),
        ),
      );
      for (const b of batches) for (const cv of b) all.set(cv.comment.id, cv);
      if (batches.some((b) => b.length < PAGE)) break;
    }
    return commentTree(all.size > first.length ? [...all.values()] : first);
  }

  /** A person's posts and comments, newest first. */
  async person(
    handle: string,
    page = 1,
  ): Promise<{
    person: LPerson & {
      posts: number;
      comments: number;
      bio: string;
      published?: string;
    };
    posts: LPost[];
    comments: LComment[];
  } | null> {
    const g = parseGroup(handle);
    if (!g) return null;
    const params = { username: g.name, sort: 'New', page, limit: 20 };
    const { res, server } = await this.viaHost<any>(
      g.host,
      '/api/v3/user',
      params,
      (p) => ({ ...p, username: `${g.name}@${g.host}` }),
    );
    const pv = res?.personView;
    if (!pv) return null;
    return {
      person: {
        ...person(pv.person),
        posts: pv.counts?.postCount ?? 0,
        comments: pv.counts?.commentCount ?? 0,
        bio: pv.person?.bio ? md(pv.person.bio, 4_000) : '',
        published: pv.person?.published
          ? isoDate(pv.person.published)
          : undefined,
      },
      posts: (res.posts ?? [])
        .map((x: any) => toPost(x, server))
        .filter(Boolean) as LPost[],
      comments: (res.comments ?? []).map(toComment),
    };
  }
}
