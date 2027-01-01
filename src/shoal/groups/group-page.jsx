// Shoal: /groups/:handle: a group's posts, joining it, and what it's about.
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem } from '@szhsin/react-menu';
import { useEffect, useState } from 'preact/hooks';
import { useParams, useSearchParams } from 'react-router-dom';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import getDomain from '../../utils/get-domain';
import shortenNumber from '../../utils/shorten-number';
import states from '../../utils/states';
import useTitle from '../../utils/useTitle';
import { errorText } from '../utils/utils';

import { GroupIcon, JoinButton } from './group-rows';
import { reader, rememberGroup } from './lemmy';
import Page, { POST_SORTS, PageMenu, SortBar } from './page';
import { PostList } from './post-list';

export default function GroupPage() {
  const { t } = useLingui();
  const { hideProfileMetrics } = useSnapshot(states).settings;
  const { handle: raw } = useParams();
  const handle = decodeURIComponent(raw || '')
    .replace(/^!/, '')
    .toLowerCase();
  const [community, setCommunity] = useState(null);
  const [error, setError] = useState(null);
  const [params, setParams] = useSearchParams();
  const sort = params.get('sort') || 'Hot';
  const setSort = (v) =>
    setParams(v === 'Hot' ? {} : { sort: v }, { replace: true });
  const [about, setAbout] = useState(false);
  useTitle(community?.title || `!${handle}`, `/groups/${handle}`);

  useEffect(() => {
    setCommunity(null);
    setError(null);
    reader
      .community(handle)
      .then((c) => {
        if (!c) throw new Error(t`Group not found`);
        setCommunity(c);
        rememberGroup(c);
      })
      .catch((e) => setError(errorText(e)));
  }, [handle]);

  return (
    <Page
      id="group-page"
      title={community?.title || `!${handle}`}
      headerEnd={
        <PageMenu>
          {!!community?.apId && (
            <MenuItem href={community.apId} target="_blank" rel="noopener">
              <Icon icon="external" />{' '}
              <span>
                <Trans>Open on {getDomain(community.apId)}</Trans>
              </span>
            </MenuItem>
          )}
        </PageMenu>
      }
    >
      <div
        class="group-hero"
        style={
          community?.banner
            ? { '--banner': `url(${JSON.stringify(community.banner)})` }
            : undefined
        }
      >
        <div class="group-hero-row">
          <GroupIcon src={community?.icon} size={56} />
          <div class="group-hero-text">
            <h2>{community?.title || handle.split('@')[0]}</h2>
            <small class="insignificant">!{handle}</small>
            {community && !hideProfileMetrics && (
              <small class="insignificant">
                <Trans>
                  {shortenNumber(community.subscribers)} members ·{' '}
                  {shortenNumber(community.activeWeek)} active this week
                </Trans>
              </small>
            )}
          </div>
          <JoinButton handle={handle} />
        </div>
        {community?.description && (
          <div class={`group-about ${about ? 'open' : ''}`}>
            <div dangerouslySetInnerHTML={{ __html: community.description }} />
            <button
              type="button"
              class="plain6 small"
              onClick={() => setAbout(!about)}
            >
              {about ? t`Less` : t`About this group`}
            </button>
          </div>
        )}
        {error && (
          <p class="group-error">
            <Icon icon="alert" size="s" /> {error}
          </p>
        )}
      </div>
      <div class="foryou-start">
        <SortBar value={sort} options={POST_SORTS} onChange={setSort} />
      </div>
      <PostList
        listKey={`c:${handle}:${sort}`}
        showGroup={false}
        load={(page) => reader.posts(handle, sort, page, 20)}
      />
    </Page>
  );
}
