import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { resetRouter, router } from '../../../test/fakeRouter';
import { seedJob } from '../../../test/fakeReads/packages';
import { recorded, seedDevices } from '../../../test/fakeReads/devices';
import { fixtures } from '../../../test/fixtures';
import { renderApp } from '../../../test/renderApp';
import release from '../../../test/fixtures/github/releases.latest.json';
import { updateCommands } from './About';

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

const realFetch = globalThis.fetch;
let github: ReturnType<typeof vi.fn<typeof fetch>>;

/** GitHub answers with `tag` as the latest release. */
function latestIs(tag: string) {
  github = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ...release, tag_name: tag, html_url: `https://github.com/mowmdown/netui/releases/tag/${tag}` })));
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    String(input).startsWith('https://api.github.com/') ? github(input, init) : realFetch(input, init),
  );
}

async function about() {
  return (await screen.findByRole('heading', { name: 'About netui' })).closest('section')!;
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetRouter();
});

describe('About netui', () => {
  it('shows the build version and links to the project', async () => {
    latestIs(`v${__NETUI_VERSION__}`);
    renderApp('#/settings/system');
    const card = await about();
    expect(within(card).getByText(__NETUI_VERSION__)).toBeTruthy();
    expect(__NETUI_VERSION__).toMatch(/^\d+(\.\d+)*$/);
    expect(within(card).getByText('mowmdown')).toBeTruthy();
    const href = (name: string) => within(card).getByRole('link', { name }).getAttribute('href');
    expect(href('MIT License')).toBe('https://github.com/mowmdown/netui/blob/HEAD/LICENSE');
    expect(href('github.com/mowmdown/netui')).toBe('https://github.com/mowmdown/netui');
    expect(href('Report a Problem')).toBe('https://github.com/mowmdown/netui/issues');
    expect(href('Third-Party Licenses')).toBe('licenses.txt');
    await within(card).findByText('Up to date');
  });

  it('announces a newer release in the header and says how to install it', async () => {
    latestIs('v99.0.0');
    renderApp('#/');
    const pill = await screen.findByRole('link', { name: /netui 99\.0\.0 available/ });
    fireEvent.click(pill);
    await waitFor(() => expect(location.hash).toBe('#/settings/system'));
    const card = await about();
    await within(card).findByText('netui 99.0.0 is available');
    expect(within(card).getByRole('link', { name: 'What’s new' }).getAttribute('href')).toBe(
      'https://github.com/mowmdown/netui/releases/tag/v99.0.0',
    );
    // The dev container runs 25.x: the .apk.
    expect(within(card).getByText(/apk add --allow-untrusted netui\.apk/)).toBeTruthy();
    expect(within(card).queryByText(/--force-space/)).toBeNull();
    // One request for the header and the card together.
    expect(github).toHaveBeenCalledTimes(1);
    // No access points here: nothing about them.
    expect(within(card).queryByText(/netui-agent/)).toBeNull();
  });

  it('points to Devices for the access points\' netui-agent', async () => {
    seedDevices(router, { managed: [recorded.device] });
    latestIs('v99.0.0');
    renderApp('#/settings/system');
    const card = await about();
    const note = await within(card).findByText(/it offers to update netui-agent on your access points/);
    expect(within(note).getByRole('link', { name: 'Devices' }).getAttribute('href')).toBe('#/devices');
  });

  it('on 24.10, says what to do when opkg finds too little room', async () => {
    latestIs('v99.0.0');
    resetRouter().overrides.push((c) => {
      if (c.object !== 'system' || c.method !== 'board') return undefined;
      const b = fixtures.systemBoard();
      return { ...b, release: { ...b.release, version: '24.10.8' } };
    });
    renderApp('#/settings/system');
    const card = await about();
    await within(card).findByText(/opkg install netui\.ipk/);
    expect(within(card).getByText('opkg install --force-space netui.ipk')).toBeTruthy();
  });

  it('checks only when asked once automatic checks are off', async () => {
    latestIs('v99.0.0');
    localStorage.setItem('netui.updateCheck', 'off');
    renderApp('#/settings/system');
    const card = await about();
    expect(within(card).getByText('Never')).toBeTruthy();
    expect(github).not.toHaveBeenCalled();
    expect(screen.queryByText(/99\.0\.0 available/)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Check Now' }));
    await within(card).findByText('netui 99.0.0 is available');
    expect(github).toHaveBeenCalledTimes(1);
  });

  it('says why a check failed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      String(input).startsWith('https://api.github.com/') ? Promise.reject(new TypeError('Failed to fetch')) : realFetch(input, init),
    );
    renderApp('#/settings/system');
    await within(await about()).findByText('This browser could not reach GitHub.');
  });
});

describe('updateCommands', () => {
  it('uses opkg and the .ipk on 24.10, apk on 25.x and snapshots', () => {
    expect(updateCommands('24.10.8')).toContain('opkg install netui.ipk');
    expect(updateCommands('25.12.6')).toContain('apk add --allow-untrusted netui.apk');
    expect(updateCommands('SNAPSHOT')).toContain('netui.apk');
  });

  it('installs the update from the router, from the update source’s site', async () => {
    latestIs('v99.0.0');
    renderApp('#/settings/system');
    const card = await about();
    fireEvent.click(await within(card).findByRole('button', { name: 'Update Now' }));
    await waitFor(() =>
      expect(router.calls).toContainEqual(expect.objectContaining({ object: 'netui.packages', method: 'update', args: { source: 'mowmdown/netui' } })),
    );
    expect((await within(card).findByText(/Downloading https:\/\/mowmdown\.github\.io\/netui\/download\/netui\.apk/)).closest('[role=status]')).toBeTruthy();
  });

  it('says why an update failed, keeping the ssh commands', async () => {
    latestIs('v99.0.0');
    renderApp('#/settings/system');
    const card = await about();
    fireEvent.click(await within(card).findByRole('button', { name: 'Update Now' }));
    await within(card).findByText(/Downloading/);
    seedJob(router, '', { action: 'update', addon: 'netui', packages: ['netui'], started: 1e10, running: false, exit: 1, log: 'Downloading x\nThe download failed.\n' });
    expect((await within(card).findByRole('alert', {}, { timeout: 5_000 })).textContent).toBe('The update failed: The download failed.');
    expect(within(card).getByRole('button', { name: 'Update Now' })).toBeTruthy();
    expect(within(card).getByText(/apk add --allow-untrusted netui\.apk/)).toBeTruthy();
  }, 10_000);

  it('offers only the ssh commands to read-only users', async () => {
    latestIs('v99.0.0');
    renderApp('#/settings/system', undefined, { readOnly: true });
    const card = await about();
    await within(card).findByText(/apk add --allow-untrusted netui\.apk/);
    expect(within(card).queryByRole('button', { name: 'Update Now' })).toBeNull();
  });

  it('reads an update source saved in capitals as lowercase', async () => {
    localStorage.setItem('netui.updateSource', 'MowMdown/netui');
    latestIs('v99.0.0');
    renderApp('#/settings/system');
    const card = await about();
    expect(await within(card).findByText(/https:\/\/mowmdown\.github\.io\/netui\/download\/netui\.apk/)).toBeTruthy();
  });
});
