import './welcome.css';

// Shoal: the landing page for people who aren't logged in. What Shoal is, how it works,
// how it was made, and the way in.
import { Trans } from '@lingui/react/macro';

import logo from '../assets/logo.svg';

import Link from '../components/link';
import states from '../utils/states';
import useTitle from '../utils/useTitle';

const {
  PHANPY_DEFAULT_INSTANCE: DEFAULT_INSTANCE,
  PHANPY_PRIVACY_POLICY_URL: PRIVACY_POLICY_URL,
} = import.meta.env;

const appVersion = __COMMIT_TIME__
  ? `${__COMMIT_TIME__.slice(0, 10).replace(/-/g, '.')}${__COMMIT_HASH__ ? `.${__COMMIT_HASH__}` : ''}`
  : null;

function Welcome() {
  useTitle(null, ['/', '/welcome']);
  return (
    <main id="welcome">
      <section class="sw-hero">
        <img src={logo} alt="" width="72" height="72" />
        <h1 class="shoal-wordmark">
          <Trans>Shoal</Trans>
        </h1>
        <p class="sw-tagline">
          <Trans>A Mastodon app with a feed you control.</Trans>
        </p>
        <div class="sw-actions">
          <Link
            to={
              DEFAULT_INSTANCE
                ? `/login?instance=${DEFAULT_INSTANCE}&submit=1`
                : '/login'
            }
            class="button"
          >
            <Trans>Log in with Mastodon</Trans>
          </Link>
          <Link to="/mastodon.social/foryou" class="button plain5">
            <Trans>Look around without an account</Trans>
          </Link>
        </div>
        <button
          type="button"
          class="plain"
          onClick={() => {
            states.showIntro = true;
          }}
        >
          <Trans>Take the quick tour</Trans>
        </button>
        <p class="sw-note">
          <Trans>Works with your existing Mastodon or fediverse account.</Trans>
        </p>
      </section>

      <section class="sw-block">
        <h2>
          <Trans>What it is</Trans>
        </h2>
        <p>
          <Trans>
            Shoal is an app for Mastodon and the wider fediverse. Next to your
            normal timeline it has a <b>For You</b> feed: the posts most worth
            your time, from people you follow and from beyond, ranked in a way
            you can see and change. It also brings in <b>groups</b>, the
            Reddit-style forums of Lemmy and PieFed, so you can read and join
            them from the same app.
          </Trans>
        </p>
      </section>

      <section class="sw-block">
        <h2>
          <Trans>How it works</Trans>
        </h2>
        <ol class="sw-steps">
          <li>
            <Trans>
              <b>It gathers posts</b> from your timeline, people you talk to,
              what’s trending, topics you pick and groups you join.
            </Trans>
          </li>
          <li>
            <Trans>
              <b>It ranks them on your device</b> using signals like “someone
              you talk to” or “lively conversation”. Every post says why it’s
              there, and every signal has a slider.
            </Trans>
          </li>
          <li>
            <Trans>
              <b>Your data stays with you.</b> There is no Shoal server and no
              tracking. The app talks to your own Mastodon server and reads
              public posts from others, nothing else.
            </Trans>
          </li>
        </ol>
        <p class="insignificant">
          <Trans>
            Pick a feed to change the mood (Chronological+, Balanced, Friends,
            Discover…), or open its settings and tune it yourself. Your regular
            chronological timeline is always there too.
          </Trans>
        </p>
      </section>

      <section class="sw-block">
        <h2>
          <Trans>How it was made</Trans>
        </h2>
        <p>
          <Trans>
            Shoal is a personal project. It is built on{' '}
            <a
              href="https://github.com/cheeaun/phanpy"
              target="_blank"
              rel="noopener"
            >
              Phanpy
            </a>
            , the open-source Mastodon app by Chee Aun, which provides the
            timelines, posting and the rest of the client. The For You feed, its
            ranking engine, groups and this page were written together with{' '}
            <b>Claude Code</b>, Anthropic’s AI coding assistant: a person
            deciding what to build and testing it day to day, the AI writing and
            checking most of the code.
          </Trans>
        </p>
      </section>

      <footer class="sw-footer">
        {appVersion && (
          <span>
            <Trans>Version {appVersion}</Trans>
          </span>
        )}
        {PRIVACY_POLICY_URL && (
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener">
            <Trans>Privacy policy</Trans>
          </a>
        )}
      </footer>
    </main>
  );
}

export default Welcome;
