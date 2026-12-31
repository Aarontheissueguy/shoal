// Shoal: Reddit-style collapsing for every comment thread (Mastodon threads and Lemmy
// comments). Tap the empty space in a reply's name row to collapse that reply and
// everything under it; tap again to expand.
export function collapseOnHeaderTap(e) {
  const meta = e.target.closest?.('.status > .container > .meta');
  if (!meta || e.target.closest('a, button, time, .name-text, img')) return;
  const li = meta.closest('li');
  if (
    !li ||
    li.classList.contains('hero') ||
    li.querySelector(
      ':scope > .status-focus .status.large, :scope > .status.large',
    )
  )
    return;
  e.preventDefault();
  e.stopPropagation();
  li.classList.toggle('shoal-collapsed');
}
