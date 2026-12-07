import { describe, expect, it } from 'vitest';
import { wrxFixtures } from '../../test/fixtures';
import { FakeRouter, stageOn } from '../../test/fakeRouter';
import type { UciConfig } from '../api/types';
import { sectionsOfType } from '../api/uci';
import { netbootOps, readNetboot } from './netboot';

const DIR = '/usr/share/netui/netboot';
const ALL = ['netboot.xyz.kpxe', 'netboot.xyz.efi', 'netboot.xyz-arm64.efi'];

function after(dhcp: UciConfig, ops: Parameters<typeof stageOn>[1]) {
  const r = new FakeRouter({ dhcp });
  stageOn(r, ops);
  return r.current('dhcp')!;
}

describe('network boot (netboot.xyz over PXE)', () => {
  it('serves the loaders over TFTP and gives each kind of PC its own', () => {
    const dhcp = wrxFixtures('plain').uci.dhcp();
    expect(readNetboot(dhcp, DIR).on).toBe(false);
    const next = after(dhcp, netbootOps(dhcp, true, DIR, ALL));
    const d = sectionsOfType(next, 'dnsmasq')[0]!;
    expect(d).toMatchObject({ enable_tftp: '1', tftp_root: DIR });
    expect(sectionsOfType(next, 'match').map((m) => [m.networkid, m.match])).toEqual([
      ['netui_bios', 'option:client-arch,0'],
      ['netui_efi64', 'option:client-arch,7'],
      ['netui_efi64', 'option:client-arch,9'],
      ['netui_arm64', 'option:client-arch,11'],
    ]);
    expect(sectionsOfType(next, 'boot').map((b) => [b.networkid, b.filename])).toEqual([
      ['netui_bios', 'netboot.xyz.kpxe'],
      ['netui_efi64', 'netboot.xyz.efi'],
      ['netui_arm64', 'netboot.xyz-arm64.efi'],
    ]);
    expect(readNetboot(next, DIR).on).toBe(true);
  });

  it('turns off cleanly, and turning on again does not duplicate', () => {
    const dhcp = wrxFixtures('plain').uci.dhcp();
    const on = after(dhcp, netbootOps(dhcp, true, DIR, ALL));
    const again = after(on, netbootOps(on, true, DIR, ALL));
    expect(sectionsOfType(again, 'boot')).toHaveLength(3);
    const off = after(on, netbootOps(on, false, DIR, ALL));
    expect(sectionsOfType(off, 'boot')).toHaveLength(0);
    expect(sectionsOfType(off, 'match')).toHaveLength(0);
    expect(sectionsOfType(off, 'dnsmasq')[0]!.enable_tftp).toBeUndefined();
    expect(readNetboot(off, DIR).on).toBe(false);
  });

  it('only offers loaders the image has, and notices TFTP in use for something else', () => {
    const dhcp = wrxFixtures('plain').uci.dhcp();
    const next = after(dhcp, netbootOps(dhcp, true, DIR, ['netboot.xyz.efi']));
    expect(sectionsOfType(next, 'boot').map((b) => b.filename)).toEqual(['netboot.xyz.efi']);
    const d = sectionsOfType(dhcp, 'dnsmasq')[0]!;
    d.enable_tftp = '1';
    d.tftp_root = '/mnt/tftp';
    expect(readNetboot(dhcp, DIR)).toMatchObject({ on: false, otherTftp: '/mnt/tftp' });
    // Turning it off leaves someone else's TFTP alone.
    expect(netbootOps(dhcp, false, DIR, ALL)).toEqual([]);
  });
});
