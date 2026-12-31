import escapeHTML from './escape-html';

const ESCAPE_REGEX = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(str) {
  return str.replace(ESCAPE_REGEX, '\\$&');
}

function emojifyText(text, emojis = []) {
  if (!text) return '';
  if (!emojis.length) return text;
  if (!text.includes(':')) return text;

  // Deduplicate emojis by shortcode and filter out invalid entries
  const emojiMap = new Map();
  for (let i = 0; i < emojis.length; i++) {
    const emoji = emojis[i];
    if (emoji?.shortcode && emoji?.url) {
      emojiMap.set(emoji.shortcode, emoji);
    }
  }

  if (emojiMap.size === 0) return text;

  const shortcodes = Array.from(emojiMap.keys());
  const pattern = shortcodes.map((sc) => `:${escapeRegex(sc)}:`).join('|');
  const regex = new RegExp(pattern, 'g');

  return text.replace(regex, (match) => {
    const shortcode = match.slice(1, -1);
    const emoji = emojiMap.get(shortcode);

    if (!emoji) return match;

    const { staticUrl, url } = emoji;
    const escapedShortcode = escapeHTML(match);

    const sourceTag = staticUrl
      ? `<source srcset="${escapeHTML(staticUrl)}" media="(prefers-reduced-motion: reduce)"></source>`
      : '';

    return `<picture>${sourceTag}<img class="shortcode-emoji emoji" src="${escapeHTML(url)}" alt="${escapedShortcode}" title="${escapeHTML(shortcode)}" width="16" height="16" loading="lazy" decoding="async" fetchPriority="low" /></picture>`;
  });
}

// Shoal: no inline onload="" (the Content-Security-Policy forbids inline scripts, which
// keeps HTML from other servers from running any): emoji sizes are checked here instead.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'load',
    (e) => {
      const img = e.target;
      if (img?.tagName !== 'IMG' || !img.classList.contains('shortcode-emoji'))
        return;
      try {
        img.dataset.isLarger =
          img.naturalWidth > img.width * 2 ||
          img.naturalHeight > img.height * 2;
      } catch (err) {}
    },
    true,
  );
}

export default emojifyText;
