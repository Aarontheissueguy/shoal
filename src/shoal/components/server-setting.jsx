import './server-setting.css';

// Shoal: a setting for which server something comes from: a list of known servers, or any
// other one you type (checked before it's used).
import { Trans, useLingui } from '@lingui/react/macro';
import { useState } from 'preact/hooks';

import showToast from '../../utils/show-toast';
import { errorText } from '../utils/utils';

export default function ServerSetting({
  label,
  options,
  value,
  onChange,
  check,
  placeholder,
  usedText,
  hint,
  children,
}) {
  const { _, t } = useLingui();
  const known = options.some((o) => o.host === value);
  const [custom, setCustom] = useState(known ? '' : value);
  const [typing, setTyping] = useState(!known);
  const [busy, setBusy] = useState(false);

  async function applyCustom(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const host = await check(custom);
      onChange(host);
      showToast(`${usedText} ${host}`);
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shoal-server-setting">
      <label>
        <span>{label}</span>
        <select
          value={known ? value : ''}
          onChange={(e) => {
            const host = e.target.value;
            setTyping(!host);
            if (host) onChange(host);
          }}
        >
          {options.map(({ host, note }) => (
            <option key={host} value={host}>
              {host} ({_(note)})
            </option>
          ))}
          <option value="">
            <Trans>Custom…</Trans>
          </option>
        </select>
      </label>
      {typing ? (
        <form class="shoal-server-custom" onSubmit={applyCustom}>
          <input
            type="text"
            placeholder={placeholder}
            aria-label={t`${label}: custom server`}
            value={custom}
            onInput={(e) => setCustom(e.target.value)}
          />
          <button type="submit" disabled={busy || !custom.trim()}>
            {busy ? t`Checking…` : t`Use`}
          </button>
        </form>
      ) : (
        <button
          type="button"
          class="plain6 small"
          onClick={() => setTyping(true)}
        >
          <Trans>Use another server…</Trans>
        </button>
      )}
      {children}
      <small class="insignificant">{hint}</small>
    </div>
  );
}
