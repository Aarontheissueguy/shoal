/**
 * Safe Lemmy-flavoured Markdown → HTML, dependency-free.
 *
 * Supports what Lemmy posts actually use: paragraphs (single newlines become line
 * breaks), headings, horizontal rules, block quotes, bullet/numbered lists (nested by
 * indentation), fenced and indented code, Lemmy spoilers (`::: spoiler Title` … `:::`,
 * nestable), and inline code, bold, italic, strikethrough, superscript/subscript,
 * links, images, bare URLs, and fediverse links (`!community@host`, `@user@host`).
 *
 * All text is HTML-escaped first; only http(s) URLs become links or images.
 */
import { escapeHtml as esc } from './util.ts';

export interface MarkdownOptions {
  /** href for `!name@host` community links (default: the community's web page). */
  communityHref?: (handle: string) => string;
  /** href for `@name@host` person links (default: their profile on their server). */
  personHref?: (handle: string) => string;
}

const safeUrl = (u: string) =>
  /^https?:\/\//i.test(u) ? u.replace(/"/g, '%22') : '';

// --- inline -----------------------------------------------------------------------

function inline(src: string, o: MarkdownOptions): string {
  // Protect code spans first (their content is literal).
  const codes: string[] = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = esc(s);
  const links: string[] = [];
  const keep = (html: string) => {
    links.push(html);
    return `\u0001${links.length - 1}\u0001`;
  };
  // Images, then links (their text may contain other inline formatting).
  s = s.replace(
    /!\[([^\]]*)\]\((\S+?)(?:\s+&quot;[^&]*&quot;)?\)/g,
    (m, alt, url) => {
      const u = safeUrl(url.replace(/&amp;/g, '&'));
      return u ? keep(`<img src="${esc(u)}" alt="${alt}" loading="lazy">`) : m;
    },
  );
  s = s.replace(
    /\[([^\]]+)\]\((\S+?)(?:\s+&quot;[^&]*&quot;)?\)/g,
    (m, text, url) => {
      const u = safeUrl(url.replace(/&amp;/g, '&'));
      if (!u) return m;
      // Links to a community's web page open it in the app.
      const c = u.match(
        /^https?:\/\/([\w.-]+)\/c\/([\w.-]+)(?:@([\w.-]+))?\/?$/i,
      );
      if (c && o.communityHref) {
        const h = `${c[2].toLowerCase()}@${(c[3] || c[1]).toLowerCase()}`;
        return keep(
          `<a href="${esc(o.communityHref(h))}" class="group-mention">${text}</a>`,
        );
      }
      return keep(
        `<a href="${esc(u)}" rel="nofollow noopener" target="_blank">${text}</a>`,
      );
    },
  );
  // Bare URLs.
  s = s.replace(
    /(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g,
    (_, pre, url) =>
      `${pre}${keep(`<a href="${url}" rel="nofollow noopener" target="_blank">${url}</a>`)}`,
  );
  // Fediverse handles: !community@host and @person@host.
  s = s.replace(
    /(^|[\s(>])!([\w.-]+)@([\w-]+(?:\.[\w-]+)+)/g,
    (_, pre, name, host) => {
      const h = `${name.toLowerCase()}@${host.toLowerCase()}`;
      const href = o.communityHref
        ? o.communityHref(h)
        : `https://${host}/c/${name}`;
      return `${pre}${keep(`<a href="${esc(href)}" class="group-mention">!${name}@${host}</a>`)}`;
    },
  );
  s = s.replace(
    /(^|[\s(>])@([\w.-]+)@([\w-]+(?:\.[\w-]+)+)/g,
    (_, pre, name, host) => {
      const h = `${name}@${host.toLowerCase()}`;
      const href = o.personHref ? o.personHref(h) : `https://${host}/u/${name}`;
      return `${pre}${keep(`<a href="${esc(href)}" class="group-person-link">@${name}@${host}</a>`)}`;
    },
  );
  // Emphasis.
  s = s
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/\^([^\s^]+)\^/g, '<sup>$1</sup>')
    .replace(/(^|[^~])~([^\s~]+)~(?!~)/g, '$1<sub>$2</sub>');
  // A link's text can hold an image or another link, so fill in the last ones first.
  for (let i = links.length - 1; i >= 0; i--)
    s = s.replace(`\u0001${i}\u0001`, () => links[i]);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

// --- blocks -----------------------------------------------------------------------

const indentOf = (l: string) => l.match(/^ */)?.[0].length ?? 0;
const LIST_RE = /^(\s*)([*+-]|\d{1,9}[.)])\s+(.*)$/;

function blocks(lines: string[], o: MarkdownOptions, depth: number): string {
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length)
      out.push(`<p>${para.map((l) => inline(l.trim(), o)).join('<br>')}</p>`);
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();

    if (!t) {
      flush();
      i++;
      continue;
    }

    // Spoiler: ::: spoiler Title … ::: (nestable)
    const sp = t.match(/^:::\s*spoiler\s*(.*)$/i);
    if (sp && depth < 8) {
      flush();
      let level = 1;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const u = lines[i].trim();
        if (/^:::\s*spoiler\b/i.test(u)) level++;
        else if (/^:::\s*$/.test(u) && --level === 0) break;
        body.push(lines[i]);
        i++;
      }
      i++; // closing :::
      out.push(
        `<details class="md-spoiler"><summary>${inline(sp[1] || 'Spoiler', o)}</summary>${blocks(body, o, depth + 1)}</details>`,
      );
      continue;
    }

    // Fenced code
    const fence = t.match(/^(```|~~~)/);
    if (fence) {
      flush();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1]))
        body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^([-*_])(\s*\1){2,}$/.test(t)) {
      flush();
      out.push('<hr>');
      i++;
      continue;
    }

    // Empty heading markers ("##") are used as spacers: skip them.
    if (/^#{1,6}$/.test(t)) {
      flush();
      i++;
      continue;
    }

    // Heading (also "Title\n===" setext)
    const h = t.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) {
      flush();
      const n = h[1].length;
      out.push(`<h${n}>${inline(h[2], o)}</h${n}>`);
      i++;
      continue;
    }
    if (
      para.length === 0 &&
      i + 1 < lines.length &&
      /^(=+|-+)\s*$/.test(lines[i + 1].trim()) &&
      !LIST_RE.test(line)
    ) {
      const n = lines[i + 1].trim().startsWith('=') ? 1 : 2;
      out.push(`<h${n}>${inline(t, o)}</h${n}>`);
      i += 2;
      continue;
    }

    // Block quote
    if (t.startsWith('>') && depth < 8) {
      flush();
      const body: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>'))
        body.push(lines[i++].trim().replace(/^>\s?/, ''));
      out.push(`<blockquote>${blocks(body, o, depth + 1)}</blockquote>`);
      continue;
    }

    // Lists
    const li = line.match(LIST_RE);
    if (li && depth < 8) {
      flush();
      const base = indentOf(line);
      const ordered = /\d/.test(li[2]);
      const items: string[][] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = l.match(LIST_RE);
        if (m && indentOf(l) <= base + 1) {
          if (/\d/.test(m[2]) !== ordered && indentOf(l) === base) break;
          items.push([m[3]]);
          i++;
        } else if (
          l.trim() &&
          (indentOf(l) > base ||
            (!LIST_RE.test(l) &&
              items.length &&
              !/^\s*$/.test(lines[i - 1] ?? '')))
        ) {
          // continuation or nested content: keep its relative indentation
          items[items.length - 1].push(
            l.slice(Math.min(indentOf(l), base + 2)),
          );
          i++;
        } else if (
          !l.trim() &&
          i + 1 < lines.length &&
          indentOf(lines[i + 1]) > base &&
          lines[i + 1].trim()
        ) {
          items[items.length - 1].push('');
          i++;
        } else {
          break;
        }
      }
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered ? Number.parseInt(li[2], 10) : 1;
      const html = items
        .map((it) => {
          const [first, ...rest] = it;
          const nested = rest.length ? blocks(rest, o, depth + 1) : '';
          return `<li>${inline(first, o)}${nested}</li>`;
        })
        .join('');
      out.push(
        `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${html}</${tag}>`,
      );
      continue;
    }

    // Indented code (4 spaces), only outside paragraphs
    if (!para.length && /^ {4,}\S/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && (/^ {4,}/.test(lines[i]) || !lines[i].trim()))
        body.push(lines[i++].slice(4));
      while (body.length && !body[body.length - 1].trim()) body.pop();
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    para.push(line);
    i++;
  }
  flush();
  return out.join('');
}

export function renderMarkdown(
  md: string,
  opts: MarkdownOptions = {},
  max = Infinity,
): string {
  // \u0000 and \u0001 mark placeholders while rendering: text from a server must not contain them,
  // or a crafted post could paste a finished link into the middle of an attribute.
  let text = (md || '').replace(/[\u0000\u0001]/g, '').replace(/\r\n?/g, '\n');
  if (text.length > max) text = `${text.slice(0, max)}…`;
  return blocks(text.split('\n'), opts, 0);
}
