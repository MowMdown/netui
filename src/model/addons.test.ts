import { describe, expect, it } from 'vitest';
import type { PackagesStatus } from '../api/types';
import { ADDONS, fits, jobError, jobStep } from './addons';
import installing from '../../test/fixtures/ubus/bench-v2/netui.packages.status.installing.json';
import installed from '../../test/fixtures/ubus/bench-v2/netui.packages.status.installed.json';
import noSpace from '../../test/fixtures/ubus/bench-v2/netui.packages.status.no-space.json';

const job = (s: unknown) => (s as PackagesStatus).job!;

describe('jobStep', () => {
  it('is the last step the router printed', () => {
    expect(jobStep(job(installing))).toBe('Refreshing the package lists');
    expect(jobStep(job(installed))).toBe('Done');
  });

  it('skips the package manager progress lines', () => {
    const j = job(installed);
    expect(jobStep({ ...j, log: j.log.replace('Done\n', '') })).toBe('Installing etherwake');
    expect(jobStep({ ...j, log: '' })).toBe('Starting');
  });
});

describe('jobError', () => {
  it('passes on the space check', () => {
    expect(jobError(job(noSpace))).toBe('Not enough space: needs about 3 MB, 1 MB free.');
  });

  it('says the router is offline when the package lists do not download', () => {
    const j = { ...job(noSpace), exit: 1, log: 'Refreshing the package lists\n' };
    expect(jobError(j)).toMatch(/Check that the router is online/);
  });

  it('shows the package manager error', () => {
    const j = { ...job(noSpace), exit: 1, log: 'Refreshing the package lists\nInstalling foo\nERROR: unable to select packages:\n' };
    expect(jobError(j)).toBe('ERROR: unable to select packages:');
  });
});

describe('jobError on 24.10', () => {
  it("turns opkg's own refusal into the same sentence", () => {
    const log = 'Installing libnettle8 (3.9.1-r1) to root...\nCollected errors:\n * verify_pkg_installable: Only have 464kb available on filesystem /overlay, pkg libnettle8 needs 650\n * opkg_install_cmd: Cannot install package libnettle8.\n';
    const j = { action: 'install', addon: 'dnsfull', packages: ['dnsmasq-full'], started: 0, running: false, exit: 1, log } as const;
    expect(jobError({ ...j, packages: [...j.packages] })).toBe('Not enough space: needs about 0.6 MB, 0.5 MB free.');
  });
});

describe('fits', () => {
  it('needs the add-on plus 256 KB to spare, as the router does', () => {
    expect(fits(ADDONS.tunnel, 25 * 1024 + 256)).toBe(true);
    expect(fits(ADDONS.tunnel, 25 * 1024 + 255)).toBe(false);
    // An 8 MB router with netui on it has about 0.75 MB free: WireGuard fits
    // (it took 304 KB on the 24.10 bench router), 1 MB extra had refused it.
    expect(fits(ADDONS.wireguard, 776)).toBe(true);
    expect(fits(ADDONS.wol, 0.4 * 1024)).toBe(true);
  });

  it('counts the smaller version of an add-on that has one', () => {
    // The speed test falls back to a 2.8 MB tool when space is short.
    expect(fits(ADDONS.speedtest, 4 * 1024)).toBe(true);
    expect(fits(ADDONS.speedtest, 3 * 1024)).toBe(false);
  });

  it('leaves unknown free space to the router', () => {
    expect(fits(ADDONS.tailscale, null)).toBe(true);
  });
});

