import './intro.css';

// Shoal: the introduction for new users. Full screen, one page per idea, swipe to go on.
// Opens by itself after signing in; Settings and the welcome page open it again.
import { Trans, useLingui } from '@lingui/react/macro';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import logo from '../../assets/logo.svg';

import Icon from '../../components/icon';
import { api } from '../../utils/api';
import { listWord } from '../groups/groups-list';
import MoveGroups from '../groups/move-groups';

// Placeholder until Shoal's code has a public home.
const SHOAL_REPO_URL = 'https://example.org/shoal';
const PHANPY_URL = 'https://github.com/cheeaun/phanpy';

const Out = ({ href, children, ...props }) => (
  <a href={href} target="_blank" rel="noopener" {...props}>
    {children}
  </a>
);

// --- the pictures: small drawings of the app, in the colours of your theme -------------

const Lines = ({ widths }) =>
  widths.map((w, i) => (
    <i key={i} class="in-line" style={{ width: `${w}%` }} />
  ));

const Post = ({ why, icon, widths }) => (
  <div class="in-post">
    {why && (
      <small>
        <Icon icon={icon} size="s" /> {why}
      </small>
    )}
    <div class="in-post-row">
      <i class="in-avatar" />
      <div>
        <Lines widths={widths} />
      </div>
    </div>
  </div>
);

const WelcomePicture = () => (
  <div class="in-welcome">
    <img src={logo} alt="" width="104" height="104" />
    <div class="in-chips">
      {['Mastodon', 'Lemmy', 'PieFed', 'Loops'].map((name) => (
        <span key={name}>{name}</span>
      ))}
    </div>
  </div>
);

const ForYouPicture = () => (
  <div class="in-card">
    <div class="in-chips">
      <b>
        <Trans>Feed</Trans>
      </b>
      <span class="on">
        <Trans>Balanced</Trans>
      </span>
      <span>
        <Trans>Friends</Trans>
      </span>
      <span>
        <Trans>Discover</Trans>
      </span>
    </div>
    <div class="in-chips">
      <b>
        <Trans>Topic</Trans>
      </b>
      <span>
        <Trans>All</Trans>
      </span>
      <span>
        <Trans>Photography</Trans>
      </span>
      <span>
        <Trans>Space</Trans>
      </span>
    </div>
    <Post
      why={<Trans>Someone you talk to</Trans>}
      icon="comment2"
      widths={[45, 90, 70]}
    />
    <Post
      why={<Trans>From your topic: Space</Trans>}
      icon="hashtag"
      widths={[35, 80]}
    />
  </div>
);

const GroupsPicture = () => (
  <div class="in-split">
    <div class="in-card">
      <b>
        <Icon icon="home" size="s" /> <Trans>Home</Trans>
      </b>
      <Post widths={[50, 90]} />
      <Post widths={[40, 75]} />
      <small>
        <Trans>People you follow</Trans>
      </small>
    </div>
    <div class="in-card accent">
      <b>
        <Icon icon="group" size="s" /> <Trans>Groups</Trans>
      </b>
      <Post widths={[60, 85]} />
      <Post widths={[45, 90]} />
      <small>
        <Trans>Groups you joined</Trans>
      </small>
    </div>
  </div>
);

const VotesPicture = () => (
  <div class="in-card in-votes">
    <Post widths={[50, 90, 65]} />
    <div class="in-votes-row">
      <span>
        <Icon icon="heart" /> 3{' '}
        <small>
          <Trans>on Mastodon</Trans>
        </small>
      </span>
      <span>
        <Icon icon="arrow-up" /> 895{' '}
        <small>
          <Trans>on Lemmy</Trans>
        </small>
      </span>
    </div>
  </div>
);

const WatchPicture = () => (
  <div class="in-phone">
    <i class="in-play" />
    <div class="in-phone-side">
      <Icon icon="heart" size="l" />
      <Icon icon="comment" size="l" />
      <Icon icon="rocket" size="l" />
    </div>
    <div class="in-phone-text">
      <Lines widths={[45, 75]} />
    </div>
    <Icon icon="arrow-up" size="l" class="in-swipe" />
  </div>
);

// --- the pages -----------------------------------------------------------------------

const GROUPS_PAGE = 2;
const PAGES = [
  () => (
    <>
      <WelcomePicture />
      <h2>
        <Trans>Welcome to Shoal</Trans>
      </h2>
      <p>
        <Trans>
          Shoal is a Mastodon app based on <Out href={PHANPY_URL}>Phanpy</Out>.
          It wants to make two things better: getting along with the other
          platforms of the fediverse, and finding the good posts.
        </Trans>
      </p>
      <p>
        <Trans>
          So there’s a For You page that sorts posts by <b>your</b> rules, plus
          groups and short videos from next door. Here’s the quick tour.
        </Trans>
      </p>
    </>
  ),
  () => (
    <>
      <ForYouPicture />
      <h2>
        <Trans>For You, sorted your way</Trans>
      </h2>
      <p>
        <Trans>
          <b>Feeds</b> decide how posts are sorted. Balanced is a good start,
          Friends sticks to your people, Discover goes exploring.
        </Trans>
      </p>
      <p>
        <Trans>
          <b>Topics</b> decide what they’re about. Pick a few you like, or make
          your own.
        </Trans>
      </p>
      <p>
        <Trans>
          Every post tells you why it’s there. Don’t agree? The sliders button
          lets you change the rules. All the sorting happens on your device.
        </Trans>
      </p>
    </>
  ),
  () => {
    const { authenticated } = api();
    return (
      <>
        <GroupsPicture />
        <h2>
          <Trans>Groups, minus the clutter</Trans>
        </h2>
        <p>
          <Trans>
            Groups are forums from places like Lemmy and PieFed. You join one by
            following it from your Mastodon account, and Shoal shows it
            properly: posts, comments and votes.
          </Trans>
        </p>
        <p>
          <Trans>
            Groups you join go into a Mastodon {listWord()} called “Groups”,
            which keeps them out of your Home. In your other apps too.
          </Trans>
        </p>
        {authenticated && <MoveGroups />}
      </>
    );
  },
  () => (
    <>
      <VotesPicture />
      <h2>
        <Trans>Two worlds, one catch</Trans>
      </h2>
      <p>
        <Trans>
          Groups live on Lemmy, your account lives on Mastodon. They get along,
          but not perfectly:
        </Trans>
      </p>
      <ul class="in-facts">
        <li>
          <Trans>
            <b>
              <Icon icon="arrow-up" size="s" alt="↑" /> isn’t{' '}
              <Icon icon="heart" size="s" alt="♥" />.
            </b>{' '}
            The arrow shows upvotes from Lemmy. The heart shows Mastodon likes
            your server knows about, usually far fewer. Your like counts as an
            upvote over there.
          </Trans>
        </li>
        <li>
          <Trans>
            <b>No downvotes.</b> Mastodon doesn’t have them, so you can see them
            in the ⋯ menu but not give any.
          </Trans>
        </li>
        <li>
          <Trans>
            <b>Things take a moment.</b> Likes, comments and posts travel from
            your server to the group’s. If one of them is slow, so are they.
          </Trans>
        </li>
        <li>
          <Trans>
            <b>Some doors are closed.</b> Servers can block each other. If yours
            can’t reach a group, you can still read it here, but not post.
          </Trans>
        </li>
        <li>
          <Trans>
            <b>Can’t find a group?</b> Pick another Lemmy server in Settings. No
            server knows them all.
          </Trans>
        </li>
      </ul>
    </>
  ),
  () => (
    <>
      <WatchPicture />
      <h2>
        <Trans>Watch</Trans>
      </h2>
      <p>
        <Trans>
          Short videos from Loops and Mastodon, one at a time. Swipe up for the
          next one. The arrow next to the name shows the caption, and ⋯ has the
          feeds and topics.
        </Trans>
      </p>
      <p>
        <Trans>
          They’re the same ones as in For You, so you decide what comes up here
          as well. Likes, boosts and replies come from your Mastodon account.
        </Trans>
      </p>
      <p class="insignificant">
        <Trans>
          Have a Loops account? Connect it in Settings to get more videos. It’s
          optional and only used for watching.
        </Trans>
      </p>
    </>
  ),
  () => (
    <>
      <img class="in-logo" src={logo} alt="" width="72" height="72" />
      <h2>
        <Trans>That’s all. Have fun!</Trans>
      </h2>
      <p>
        <Trans>
          A big thank you to Chee Aun and everyone who works on Phanpy. Without
          it there would be no Shoal. If you enjoy using this app, please
          consider a donation to Phanpy.
        </Trans>
      </p>
      <div class="in-links">
        <Out class="button" href="https://github.com/sponsors/cheeaun">
          <Trans>Sponsor Phanpy</Trans>
        </Out>
        <Out class="button plain5" href="https://www.buymeacoffee.com/cheeaun">
          <Trans>Buy them a coffee</Trans>
        </Out>
      </div>
      <p>
        <Out href={PHANPY_URL}>
          <Trans>Phanpy’s code</Trans>
        </Out>{' '}
        &middot;{' '}
        <Out href={SHOAL_REPO_URL}>
          <Trans>Shoal’s code</Trans>
        </Out>
      </p>
      <p class="insignificant">
        <Trans>You can open this tour again from the bottom of Settings.</Trans>
      </p>
    </>
  ),
];

/** `start`: 'groups' opens it at the groups pages (from the ⋯ menu in Groups). */
export default function Intro({ onClose, start }) {
  const { t } = useLingui();
  const first = start === 'groups' ? GROUPS_PAGE : 0;
  const [page, setPage] = useState(first);
  const pagesRef = useRef();
  const last = page === PAGES.length - 1;

  const go = (to) => {
    const target = Math.max(0, Math.min(PAGES.length - 1, to));
    pagesRef.current.children[target].scrollIntoView({
      inline: 'start',
      block: 'nearest',
    });
  };

  useLayoutEffect(() => {
    if (first)
      pagesRef.current.scrollTo({
        left: pagesRef.current.children[first].offsetLeft,
        behavior: 'instant',
      });
  }, []);

  // Which page you swiped to.
  useEffect(() => {
    const pages = [...pagesRef.current.children];
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) setPage(pages.indexOf(e.target));
      },
      { root: pagesRef.current, threshold: 0.6 },
    );
    for (const el of pages) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      id="intro"
      role="dialog"
      aria-modal="true"
      aria-label={t`Welcome to Shoal`}
      tabIndex={-1}
      onKeyDown={(e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (step) {
          e.preventDefault();
          go(page + step);
        }
      }}
    >
      <button type="button" class="plain4 in-close" onClick={onClose}>
        <Icon icon="x" size="l" alt={t`Close`} />
      </button>
      <div class="in-pages" ref={pagesRef}>
        {PAGES.map((Page, i) => (
          <section key={i} inert={i !== page}>
            <div class="in-page">
              <Page />
            </div>
          </section>
        ))}
      </div>
      <footer>
        <button
          type="button"
          class="plain4"
          style={{ visibility: page ? 'visible' : 'hidden' }}
          onClick={() => go(page - 1)}
        >
          <Trans>Back</Trans>
        </button>
        <div class="in-dots">
          {PAGES.map((_, i) => (
            <button
              key={i}
              type="button"
              class={i === page ? 'on' : ''}
              aria-label={t`Page ${i + 1} of ${PAGES.length}`}
              aria-current={i === page ? 'step' : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <button type="button" onClick={() => (last ? onClose() : go(page + 1))}>
          {last ? t`Start` : t`Next`}
        </button>
      </footer>
    </div>
  );
}
