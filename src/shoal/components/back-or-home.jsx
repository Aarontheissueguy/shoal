// Shoal: Back when you came here from another page in the app, Home otherwise.
import { useLingui } from '@lingui/react/macro';
import { useId } from 'preact/hooks';
import { useLocation } from 'react-router-dom';

import Icon from '../../components/icon';
import Link from '../../components/link';
import Tooltip from '../../components/tooltip';
import { previousPath } from '../utils/nav-trail';

/** Main tabs keep the Home button (Back from them would just hop between tabs). */
const MAIN_PATHS = [
  '/',
  '/foryou',
  '/notifications',
  '/mentions',
  '/groups',
  '/watch',
  '/following',
];

export default function BackOrHome() {
  const { t } = useLingui();
  const { pathname } = useLocation();
  const tooltipId = useId();
  if (!MAIN_PATHS.includes(pathname) && previousPath()) {
    return (
      <button
        type="button"
        class="plain4 back-button"
        title={t`Back`}
        onClick={() => window.history.back()}
      >
        <Icon icon="chevron-left" size="l" alt={t`Back`} />
      </button>
    );
  }
  return (
    <>
      <Link
        to="/"
        class="button plain4 home-button"
        aria-label={t`Home`}
        interestfor={tooltipId}
        aria-describedby={tooltipId}
      >
        <Icon icon="home" size="l" />
      </Link>
      <Tooltip id={tooltipId}>{t`Home`}</Tooltip>
    </>
  );
}
