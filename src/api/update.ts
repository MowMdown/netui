// Is a newer netui released? The browser asks GitHub's API for the latest
// release (CORS is open, 60 requests an hour per address without a token), at
// most once a day per browser, and keeps the answer in localStorage. Nothing
// runs on the router: the check needs the browser to reach the internet, not
// the router. It can be switched off (System > About), per browser.
// Response shape: test/fixtures/github/releases.latest.json (recorded).

import { useQuery, useQueryClient } from '@tanstack/react-query';

export const NETUI_VERSION = __NETUI_VERSION__;
// Releases come from a GitHub repository, "owner/repo": the build's default
// (NETUI_UPDATE_REPO) or the one chosen in System > About (UpdateSource.tsx).
export const DEFAULT_SOURCE = __NETUI_UPDATE_REPO__;
export const SOURCE_KEY = 'netui.updateSource';
// Lowercase: sources saved before parseSource lowercased them.
export const getSource = () => (localStorage.getItem(SOURCE_KEY) || DEFAULT_SOURCE).toLowerCase();

/** OpenWrt's wget hangs on github.com downloads, so routers use the Pages mirror (host names ignore case). */
export const downloadUrl = (source: string) => `https://${source.replace('/', '.github.io/')}/download`;

export const CACHE_KEY = 'netui.update';
const AUTO_KEY = 'netui.updateCheck';
const DAY_MS = 24 * 3600_000;
/** After a failed check (no internet, rate limit) the next automatic one waits this long. */
const RETRY_MS = 6 * 3600_000;

/** The fields netui reads from GitHub's release object. */
export interface GithubRelease {
  html_url: string;
  tag_name: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
}

export interface Release {
  version: string;
  url: string;
  published?: string;
}

export interface UpdateCheck {
  /** Automatic daily checks are on in this browser. */
  auto: boolean;
  /** When the last check ran (ms), whether it worked or not. */
  checked?: number;
  /** The latest release from the last check that worked. */
  latest?: Release;
  /** Why the last check failed; cleared by one that works. */
  error?: string;
}

/** "v0.4.6", "0.4.6-r1" -> [0, 4, 6]; "0.5.1.12" -> [0, 5, 1, 12]; null for anything else. */
export function parseVersion(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/.exec(v.trim());
  return m ? m.slice(1).filter(Boolean).map(Number) : null;
}

/** True if `latest` is a newer release than `current`. Unreadable versions are never newer. */
export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  // A missing fourth part counts as 0: 0.5.1 = 0.5.1.0.
  for (let i = 0; i < 4; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

export async function fetchLatestRelease(fetchFn: typeof fetch = fetch): Promise<Release> {
  const res = await fetchFn(`https://api.github.com/repos/${getSource()}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    credentials: 'omit',
    // GitHub does not need to know the router's address.
    referrerPolicy: 'no-referrer',
  });
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests from this address. Try again later.');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const d = (await res.json()) as GithubRelease;
  const v = parseVersion(d.tag_name);
  if (!v || d.draft || d.prerelease) throw new Error('GitHub sent no release netui can read.');
  return { version: v.join('.'), url: d.html_url, published: d.published_at ?? undefined };
}

function readCache(): Omit<UpdateCheck, 'auto'> {
  try {
    return (JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as Omit<UpdateCheck, 'auto'> | null) ?? {};
  } catch {
    return {};
  }
}

const autoOn = () => localStorage.getItem(AUTO_KEY) !== 'off';

/**
 * The stored answer, refreshed from GitHub when `force`d or when automatic
 * checks are on and it is a day old (6 h after a failure). Never throws.
 */
export async function checkForUpdate(force = false, fetchFn: typeof fetch = fetch): Promise<UpdateCheck> {
  const auto = autoOn();
  const cached = readCache();
  const age = Date.now() - (cached.checked ?? 0);
  if (!force && (!auto || age < (cached.error ? RETRY_MS : DAY_MS))) return { auto, ...cached };
  let next: Omit<UpdateCheck, 'auto'>;
  try {
    next = { checked: Date.now(), latest: await fetchLatestRelease(fetchFn) };
  } catch (e) {
    const error = e instanceof TypeError ? 'This browser could not reach GitHub.' : e instanceof Error ? e.message : String(e);
    next = { ...cached, checked: Date.now(), error };
  }
  localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  return { auto, ...next };
}

const KEY = ['netui-update'];

/** The update check, shared by the header, the rail and System > About. */
export function useNetuiUpdate() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => checkForUpdate(),
    staleTime: DAY_MS,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const latest = q.data?.latest;
  return {
    check: q.data,
    /** The newer release, if there is one. */
    available: latest && isNewer(latest.version, NETUI_VERSION) ? latest : undefined,
    source: getSource(),
    checkNow: async () => qc.setQueryData(KEY, await checkForUpdate(true)),
    setAuto: async (on: boolean) => {
      if (on) localStorage.removeItem(AUTO_KEY);
      else localStorage.setItem(AUTO_KEY, 'off');
      qc.setQueryData(KEY, await checkForUpdate());
    },
  };
}
