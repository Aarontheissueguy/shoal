// Shoal: small helpers shared by For You, Groups and Watch.
import { t } from '@lingui/core/macro';
import { MastoClient } from '@shoal/engine';

export const errorText = (e) => e?.message || String(e);

/** "https://Example.org/about" → "example.org" */
export const cleanServer = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

/** Checks that a typed server answers like the kind it should be; returns its host name. */
export async function checkServer(input, { kind, path, isKind }) {
  const host = cleanServer(input);
  if (!/^[\w.-]+\.[a-z]{2,}$/.test(host)) {
    throw new Error(t`That doesn’t look like a server name.`);
  }
  const res = await new MastoClient({ instance: host, timeoutMs: 8000 })
    .get(path)
    .catch(() => null);
  if (!isKind(res))
    throw new Error(t`${host} doesn’t answer like a ${kind} server.`);
  return host;
}

/** "just now", "5 min ago", "3h ago", "2d ago" (status lines). */
export function timeAgo(ts) {
  if (!ts) return t`never`;
  const m = Math.round((Date.now() - ts) / 60_000);
  if (m < 1) return t`just now`;
  if (m < 60) return t`${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return t`${h}h ago`;
  const d = Math.round(h / 24);
  return t`${d}d ago`;
}
