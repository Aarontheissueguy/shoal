// Shoal Watch: the comments of a video.
import { Plural, Trans } from '@lingui/react/macro';
import { LoopsReader, MastoClient } from '@shoal/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Loader from '../../components/loader';
import RelativeTime from '../../components/relative-time';
import { api } from '../../utils/api';
import getHTMLText from '../../utils/getHTMLText';
import shortenNumber from '../../utils/shorten-number';
import showToast from '../../utils/show-toast';
import states from '../../utils/states';
import { getCurrentAccount } from '../../utils/store-utils';
import { replyTo } from '../utils/home-server';
import { errorText } from '../utils/utils';

import { homeIdOf, uriOf } from './video';

/**
 * Comments of a video: as the place it was posted sees them (Loops or the post's server),
 * plus the thread as your own server sees it, which includes your replies (they reach
 * Loops later, if at all). A reply you post here appears right away.
 */
export default function CommentsPanel({ r, authenticated }) {
  const c = r.candidate;
  const s = c.status;
  const { hidePostMetrics, postUsernameOnly } = useSnapshot(states).settings;
  const [origin, setOrigin] = useState(null);
  const [mine, setMine] = useState([]); // from your server: { id, uri, name, avatar, text, at, own }
  const homeId = useRef(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let out = [];
        if (s._loops) {
          const list = await new LoopsReader(s._loops.host).comments(
            s._loops.id,
          );
          out = list.map((x) => ({
            ...commentBy(x),
            id: `o${x.id}`,
            text: x.caption || '',
          }));
        } else {
          const ctx = await new MastoClient({
            instance: c.instance,
            timeoutMs: 8000,
          }).get(`/api/v1/statuses/${s.id}/context`);
          out = (ctx?.descendants || []).map((x) => ({
            ...commentBy(x),
            id: `o${x.id}`,
            text: getHTMLText(x.content),
          }));
        }
        if (alive) setOrigin(out);
      } catch (e) {
        if (alive) setOrigin([]);
      }
    })();
    // Your server's view of the thread (with your replies). Asked only once you stay on a
    // video for a moment: swiping past videos shouldn't cost requests to your server.
    const homeTimer =
      authenticated &&
      setTimeout(async () => {
        try {
          const { masto } = api();
          const id = await homeIdOf(c);
          if (!alive) return;
          homeId.current = id;
          const ctx = await masto.v1.statuses.$select(id).context.fetch();
          const me = getCurrentAccount()?.info?.id;
          const list = (ctx?.descendants || []).map((x) => fromHome(x, me));
          if (alive) setMine(list);
        } catch (e) {}
      }, 1500);
    const onReply = (e) => {
      const st = e.detail?.status;
      if (!st || !homeId.current || st.inReplyToId !== homeId.current) return;
      setMine((m) => [
        ...m.filter((x) => x.id !== `h${st.id}`),
        fromHome(st, st.account.id),
      ]);
    };
    window.addEventListener('shoal-reply-posted', onReply);
    return () => {
      alive = false;
      clearTimeout(homeTimer);
      window.removeEventListener('shoal-reply-posted', onReply);
    };
  }, [c.key]);

  // Your server's copy repeats comments it got from the origin: keep those once.
  const items = useMemo(() => {
    if (!origin) return null;
    const seen = new Set(origin.map((x) => `${x.user}|${x.text.slice(0, 40)}`));
    const uris = new Set(origin.map((x) => x.uri).filter(Boolean));
    const extra = mine.filter(
      (x) =>
        x.own ||
        (!uris.has(x.uri) && !seen.has(`${x.user}|${x.text.slice(0, 40)}`)),
    );
    return [...origin, ...extra];
  }, [origin, mine]);
  const n = Math.max(s.repliesCount || 0, items?.length || 0);
  return (
    <aside class="watch-comments">
      <div class="watch-comments-head">
        <h3>
          {hidePostMetrics ? (
            <Trans>Comments</Trans>
          ) : (
            <Plural
              value={n}
              one="# comment"
              other={`${shortenNumber(n)} comments`}
            />
          )}
        </h3>
        {authenticated && (
          <button
            type="button"
            class="plain6 small"
            onClick={async () => {
              try {
                // Know the post's id on your server, so your reply shows here right away.
                homeId.current ??= await homeIdOf(c);
                await replyTo(uriOf(c));
              } catch (e) {
                showToast(errorText(e));
              }
            }}
          >
            <Icon icon="comment" size="s" /> <Trans>Reply</Trans>
          </button>
        )}
      </div>
      {items === null ? (
        <p class="ui-state">
          <Loader abrupt />
        </p>
      ) : items.length ? (
        <ul>
          {items.map((x) => (
            <li key={x.id} class={x.own ? 'own' : ''}>
              {x.avatar ? (
                <img src={x.avatar} alt="" width="28" height="28" />
              ) : (
                <span class="watch-avatar-blank" />
              )}
              <div>
                <b class="should-cloak">
                  {(postUsernameOnly && x.username) || x.name}
                </b>{' '}
                <span class="insignificant">
                  {x.at && <RelativeTime datetime={x.at} format="micro" />}
                  {x.own && ' · you'}
                </span>
                <p class="should-cloak">{x.text}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p class="ui-state insignificant">
          <Trans>No comments yet.</Trans>
        </p>
      )}
    </aside>
  );
}

/** Who commented and when (Loops and Mastodon answer alike). */
const commentBy = ({ uri, account, createdAt }) => ({
  uri,
  name: account?.displayName || account?.name || account?.username,
  username: account?.username,
  user: (account?.username || '').toLowerCase(),
  avatar: account?.avatar,
  at: createdAt,
});

/** A reply as your server knows it. */
const fromHome = (x, me) => ({
  ...commentBy(x),
  id: `h${x.id}`,
  text: getHTMLText(x.content),
  own: !!me && x.account?.id === me,
});
