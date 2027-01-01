// Shoal: /groups/u/:handle: a Lemmy person's posts and comments.
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useState } from 'preact/hooks';
import { useParams } from 'react-router-dom';
import { useSnapshot } from 'valtio';

import Icon from '../../components/icon';
import Link from '../../components/link';
import Loader from '../../components/loader';
import RelativeTime from '../../components/relative-time';
import shortenNumber from '../../utils/shorten-number';
import states from '../../utils/states';
import useTitle from '../../utils/useTitle';
import { errorText } from '../utils/utils';

import { GroupIcon } from './group-rows';
import { groupPath, reader } from './lemmy';
import Page, { OptionRow, PageMenu, useLayout } from './page';
import { PostItem } from './post-list';

export default function PersonPage() {
  const { t } = useLingui();
  const { hideProfileMetrics } = useSnapshot(states).settings;
  const { handle: raw } = useParams();
  const handle = decodeURIComponent(raw || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('posts');
  const layout = useLayout();
  useTitle(data?.person.displayName || handle, `/groups/u/${handle}`);
  useEffect(() => {
    setData(null);
    setError(null);
    reader
      .person(handle)
      .then((d) => {
        if (!d) throw new Error(t`Person not found`);
        setData(d);
      })
      .catch((e) => setError(errorText(e)));
  }, [handle]);
  const p = data?.person;
  return (
    <Page
      id="person-page"
      title={p?.displayName || handle}
      headerEnd={<PageMenu />}
    >
      {error && (
        <p class="group-error">
          <Icon icon="alert" size="s" /> {error}
        </p>
      )}
      {!data ? (
        !error && (
          <p class="ui-state">
            <Loader abrupt />
          </p>
        )
      ) : (
        <>
          <div class="group-hero">
            <div class="group-hero-row">
              {p.avatar ? (
                <img
                  class="group-icon"
                  src={p.avatar}
                  width="56"
                  height="56"
                  alt=""
                />
              ) : (
                <GroupIcon size={56} />
              )}
              <div class="group-hero-text">
                <h2 class="should-cloak">{p.displayName}</h2>
                <small class="insignificant should-cloak">@{p.handle}</small>
                {!hideProfileMetrics && (
                  <small class="insignificant">
                    <Trans>
                      {shortenNumber(p.posts)} posts ·{' '}
                      {shortenNumber(p.comments)} comments
                    </Trans>
                  </small>
                )}
              </div>
            </div>
            {p.bio && (
              <div
                class="group-about open should-cloak"
                dangerouslySetInnerHTML={{ __html: p.bio }}
              />
            )}
          </div>
          <div class="foryou-start">
            <OptionRow
              label={t`Show`}
              title={t`What you’re looking at`}
              value={tab}
              options={[
                ['posts', t`Posts`],
                ['comments', t`Comments`],
              ]}
              onChange={setTab}
            />
          </div>
          {tab === 'posts' ? (
            data.posts.length ? (
              <ul class={`timeline group-posts layout-${layout}`}>
                {data.posts.map((x) => (
                  <PostItem key={x.apId} post={x} layout={layout} />
                ))}
              </ul>
            ) : (
              <p class="ui-state insignificant">
                <Trans>No posts.</Trans>
              </p>
            )
          ) : (
            <div class="group-comments flat">
              {data.comments.length ? (
                data.comments.map((c) => (
                  <div class="group-comment" key={c.id}>
                    {c.post && (
                      <div class="group-comment-head insignificant">
                        <Trans>
                          on <b>{c.post.title}</b> in
                        </Trans>{' '}
                        <Link to={groupPath(c.post.community)}>
                          !{c.post.community.split('@')[0]}
                        </Link>{' '}
                        · <RelativeTime datetime={c.published} format="micro" />
                      </div>
                    )}
                    <div
                      class="group-comment-body should-cloak"
                      dangerouslySetInnerHTML={{ __html: c.body }}
                    />
                  </div>
                ))
              ) : (
                <p class="ui-state insignificant">
                  <Trans>No comments.</Trans>
                </p>
              )}
            </div>
          )}
        </>
      )}
    </Page>
  );
}
