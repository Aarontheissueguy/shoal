// Shoal: a reply in a group also mentions the group. Mastodon sends a reply only to the author,
// to who is mentioned and to your followers. If the author is on another server than the group,
// the group would never get it, and nobody there would see it.
import states, { statusKey } from '../../utils/states';

const MAX_REMEMBERED = 1000;
const groups = new Map(); // address of a post -> its group (name@server)

export function rememberGroup(uri, group) {
  if (!uri || !group) return;
  groups.set(uri, group);
  if (groups.size > MAX_REMEMBERED) groups.delete(groups.keys().next().value);
}

/** The group a post is in. For a comment that's the group of the post it belongs to. */
function groupOf(status, instance) {
  const seen = new Set();
  while (status && !seen.has(status.id)) {
    if (groups.has(status.uri)) return groups.get(status.uri);
    seen.add(status.id);
    status = states.statuses[statusKey(status.inReplyToId, instance)];
  }
}

/** The post to reply to, with its group among the mentions (the composer fills those in). */
export function withGroup(status, instance) {
  const group = groupOf(status, instance);
  const mentions = status.mentions || [];
  const known = [status.account, ...mentions].some(
    ({ acct }) => acct?.toLowerCase() === group,
  );
  if (!group || known) return status;
  return { ...status, mentions: [...mentions, { acct: group }] };
}
