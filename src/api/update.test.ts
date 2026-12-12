import { beforeEach, describe, expect, it, vi } from 'vitest';
import release from '../../test/fixtures/github/releases.latest.json';
import { parseSource, saveSource } from '../features/system/UpdateSource';
import { DEFAULT_SOURCE, checkForUpdate, fetchLatestRelease, getSource, isNewer, parseVersion, downloadUrl } from './update';

const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('versions', () => {
  it('reads tags and package versions', () => {
    expect(parseVersion('v0.4.6')).toEqual([0, 4, 6]);
    expect(parseVersion('0.4.6-r1')).toEqual([0, 4, 6]);
    expect(parseVersion('dev')).toBeNull();
  });

  it('compares numerically, never calling an unreadable version newer', () => {
    expect(isNewer('0.4.10', '0.4.9')).toBe(true);
    expect(isNewer('0.5.0', '0.4.12')).toBe(true);
    expect(isNewer('0.4.6', '0.4.6')).toBe(false);
    expect(isNewer('0.4.5', '0.4.6')).toBe(false);
    expect(isNewer('garbage', '0.4.6')).toBe(false);
    expect(isNewer('0.5.1.12', '0.5.1.9')).toBe(true);
    expect(isNewer('0.5.1.1', '0.5.1')).toBe(true);
    expect(isNewer('0.5.1', '0.5.1.3')).toBe(false);
    expect(isNewer('0.5.2', '0.5.1.300')).toBe(true);
  });
});

describe('fetchLatestRelease (recorded response)', () => {
  it('takes the version and page from the latest release', async () => {
    const f = answer(release);
    expect(await fetchLatestRelease(f)).toEqual({
      version: '0.4.6',
      url: 'https://github.com/msjonker/netui/releases/tag/v0.4.6',
      published: '2026-11-30T12:04:22Z',
    });
    const init = f.mock.calls[0]![1] as RequestInit;
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
  });

  it('says when GitHub limits requests', async () => {
    await expect(fetchLatestRelease(answer({ message: 'API rate limit exceeded' }, 403))).rejects.toThrow(/limiting/);
  });
});

describe('checkForUpdate', () => {
  it('asks GitHub at most once a day', async () => {
    const f = answer({ ...release, tag_name: 'v9.0.0' });
    expect((await checkForUpdate(false, f)).latest?.version).toBe('9.0.0');
    expect((await checkForUpdate(false, f)).latest?.version).toBe('9.0.0');
    expect(f).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ now: Date.now() + 25 * 3600_000, toFake: ['Date'] });
    await checkForUpdate(false, f);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('keeps the last answer when a check fails, and waits 6 hours before trying again', async () => {
    await checkForUpdate(false, answer(release));
    vi.useFakeTimers({ now: Date.now() + 25 * 3600_000, toFake: ['Date'] });
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const c = await checkForUpdate(false, offline);
    expect(c).toMatchObject({ latest: { version: '0.4.6' }, error: 'This browser could not reach GitHub.' });
    await checkForUpdate(false, offline);
    expect(offline).toHaveBeenCalledTimes(1);
  });

  it('does not check by itself when switched off, but does when asked', async () => {
    localStorage.setItem('netui.updateCheck', 'off');
    const f = answer(release);
    expect(await checkForUpdate(false, f)).toEqual({ auto: false });
    expect(f).not.toHaveBeenCalled();
    expect((await checkForUpdate(true, f)).latest?.version).toBe('0.4.6');
  });
});

describe('update source', () => {
  it('reads owner/repo or a github.com link', () => {
    expect(parseSource('MowMdown/netui')).toBe('mowmdown/netui');
    expect(parseSource('https://github.com/MowMdown/netui/releases')).toBe('mowmdown/netui');
    expect(parseSource('https://github.com/msjonker/netui.git')).toBe('msjonker/netui');
    expect(parseSource('netui')).toBeNull();
    expect(parseSource('https://example.com/a/b')).toBeNull();
  });

  it('asks the chosen repository and downloads from its Pages site', async () => {
    expect(getSource()).toBe(DEFAULT_SOURCE);
    saveSource('https://github.com/Someone/NetUI');
    expect(downloadUrl(getSource())).toBe('https://someone.github.io/netui/download');
    const f = answer(release);
    await fetchLatestRelease(f);
    expect(f.mock.calls[0]![0]).toBe('https://api.github.com/repos/someone/netui/releases/latest');
    saveSource('');
    expect(getSource()).toBe(DEFAULT_SOURCE);
  });
});
