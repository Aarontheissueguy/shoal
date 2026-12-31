import './group-compose.css';

// Shoal: the compose button on the Groups pages: pick a group, write a title, a link and a
// text. It ends in the normal composer as a public post that mentions the group; Lemmy turns
// that into a post in the group, with the first line as its title.
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useMemo, useState } from 'preact/hooks';

import Icon from '../../components/icon';
import showCompose from '../../utils/show-compose';

import { canPostTo, joinedCached, joinedGroups } from './joined-groups';
import { cached, recentGroups } from './lemmy';

/**
 * What the compose button opens on this page: null for the normal composer, else the options
 * of <GroupCompose> (`handle`: the group you're in, if you're in one).
 */
export function groupComposeFor(pathname = '') {
  const [, page, of] = pathname.split('/');
  if (page !== 'groups') return null;
  const handle = decodeURIComponent(of || '')
    .replace(/^!/, '')
    .toLowerCase();
  return { handle: handle.includes('@') ? handle : '' };
}

/** The groups to choose from: the ones you joined, then others you're in or looked at. */
function useGroupChoices(current) {
  const [joined, setJoined] = useState(joinedCached);
  useEffect(() => {
    let alive = true;
    joinedGroups().then((set) => alive && setJoined(new Set(set)));
    return () => {
      alive = false;
    };
  }, []);
  return useMemo(() => {
    const recent = recentGroups();
    const titles = Object.fromEntries(recent.map((c) => [c.handle, c.title]));
    const choice = (handle) => {
      const [name, host] = handle.split('@');
      const title = titles[handle] || cached(`ci:${handle}`)?.title || name;
      return { handle, label: `${title} (${host})` };
    };
    const sorted = (handles) =>
      handles
        .map(choice)
        .sort((a, b) =>
          a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
        );
    const others = new Set([current, ...recent.map((c) => c.handle)]);
    return {
      loading: !joined,
      joined: sorted([...(joined || [])]),
      others: sorted([...others].filter((h) => h && !joined?.has(h))),
    };
  }, [joined, current]);
}

/** Whether a post would arrive in the group (see canPostTo); 'checking' until that's known. */
function useReach(handle) {
  const [answer, setAnswer] = useState({});
  useEffect(() => {
    if (!handle) return;
    let alive = true;
    canPostTo(handle).then((reach) => alive && setAnswer({ handle, reach }));
    return () => {
      alive = false;
    };
  }, [handle]);
  return answer.handle === handle ? answer.reach : handle && 'checking';
}

const Choice = ({ handle, label }) => <option value={handle}>{label}</option>;

export default function GroupCompose({ handle: current = '', onClose }) {
  const { t } = useLingui();
  const [handle, setHandle] = useState(current);
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [body, setBody] = useState('');
  const { loading, joined, others } = useGroupChoices(current);
  const linkOk = !link.trim() || /^https?:\/\/\S+$/i.test(link.trim());

  const reach = useReach(handle);
  const ready =
    (reach === 'yes' || reach === 'unknown') && !!title.trim() && linkOk;

  function submit(e) {
    e.preventDefault();
    if (!ready) return;
    const status = [title, link, body, `@${handle}`]
      .map((part) => part.trim())
      .filter(Boolean)
      .join('\n\n');
    onClose();
    showCompose({ draftStatus: { status, visibility: 'public' } });
  }

  return (
    <form id="group-compose" class="sheet" onSubmit={submit}>
      <button type="button" class="sheet-close" onClick={onClose}>
        <Icon icon="x" alt={t`Close`} />
      </button>
      <header>
        <h2>
          <Trans>Post to a group</Trans>
        </h2>
      </header>
      <main>
        <label>
          <b>
            <Trans>Group</Trans>
          </b>
          <select
            required
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
          >
            <option value="" disabled>
              {loading ? t`Loading your groups…` : t`Pick a group`}
            </option>
            {!!joined.length && (
              <optgroup label={t`Your groups`}>
                {joined.map((c) => (
                  <Choice key={c.handle} {...c} />
                ))}
              </optgroup>
            )}
            {!!others.length && (
              <optgroup label={t`Visited lately`}>
                {others.map((c) => (
                  <Choice key={c.handle} {...c} />
                ))}
              </optgroup>
            )}
          </select>
          {reach === 'checking' && (
            <small class="insignificant">
              <Trans>Checking if your server can reach this group…</Trans>
            </small>
          )}
          {reach === 'person' && (
            <small class="group-compose-error" role="alert">
              <Trans>
                You can’t post here from your account. Someone on{' '}
                {handle.split('@')[1]} has the same name as this group, and your
                server only knows that person. They would get your post, not the
                group.
              </Trans>
            </small>
          )}
          {reach === 'no' && (
            <small class="group-compose-error" role="alert">
              <Trans>
                Your server can’t reach this group, so a post from your account
                wouldn’t arrive there.
              </Trans>
            </small>
          )}
          {reach === 'unknown' && (
            <small class="group-compose-error" role="alert">
              <Trans>
                Your server didn’t answer, so Shoal couldn’t check if a post
                would arrive in this group.
              </Trans>
            </small>
          )}
        </label>
        <label>
          <b>
            <Trans>Title</Trans>
          </b>
          <input
            type="text"
            required
            maxLength={200}
            value={title}
            onInput={(e) => setTitle(e.target.value)}
            autoFocus={!!current}
            placeholder={t`What’s it about?`}
          />
        </label>
        <label>
          <span>
            <b>
              <Trans>Link</Trans>
            </b>{' '}
            <small class="insignificant">
              <Trans>(optional)</Trans>
            </small>
          </span>
          <input
            type="text"
            inputMode="url"
            value={link}
            onInput={(e) => setLink(e.target.value)}
            placeholder={t`https://…`}
          />
          {!linkOk && (
            <small class="group-compose-error">
              <Trans>Links start with https://</Trans>
            </small>
          )}
        </label>
        <label>
          <span>
            <b>
              <Trans>Text</Trans>
            </b>{' '}
            <small class="insignificant">
              <Trans>(optional)</Trans>
            </small>
          </span>
          <textarea
            rows={5}
            value={body}
            onInput={(e) => setBody(e.target.value)}
            placeholder={t`Add details, or leave empty for a link post`}
          />
        </label>
        <p class="insignificant">
          <Trans>
            Next is the normal composer, where you can add images. The post is
            public, so your followers can see it too.
          </Trans>
        </p>
        <div class="group-compose-actions">
          <button
            type="button"
            class="plain"
            onClick={() => {
              onClose();
              showCompose();
            }}
          >
            <Trans>Normal post instead</Trans>
          </button>
          <button type="submit" disabled={!ready}>
            <Trans>Continue</Trans>
          </button>
        </div>
      </main>
    </form>
  );
}
