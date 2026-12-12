import { describe, expect, it } from 'vitest';
import type { UciConfig } from '../api/types';
import { netbootOps, readNetboot, validateServer } from './netboot';

const dhcp = (): UciConfig =>
  ({ cfg01: { '.name': 'cfg01', '.type': 'dnsmasq', '.anonymous': true, '.index': 0 } }) as unknown as UciConfig;

const apply = (c: UciConfig, ops: ReturnType<typeof netbootOps>) => {
  for (const o of ops) {
    if (o.op === 'add') c[o.name!] = { '.name': o.name!, '.type': o.type, '.anonymous': false, '.index': 9, ...o.values } as UciConfig[string];
    if (o.op === 'delete') delete c[o.section];
  }
  return c;
};

describe('network boot from a self-hosted netboot.xyz', () => {
  it('matches each client CPU to its loader on the server', () => {
    const c = apply(dhcp(), netbootOps(dhcp(), true, '10.0.0.20'));
    expect(c.netui_pxe_efi64_7).toMatchObject({ '.type': 'match', networkid: 'netui_efi64', match: 'option:client-arch,7' });
    expect(c.netui_pxe_efi64_9).toMatchObject({ match: 'option:client-arch,9' });
    expect(c.netui_boot_arm64).toMatchObject({ '.type': 'boot', filename: 'netboot.xyz-arm64.efi', servername: 'netboot.xyz', serveraddress: '10.0.0.20' });
    expect(readNetboot(c)).toEqual({ on: true, server: '10.0.0.20' });
    // A new address replaces the sections; off removes them.
    expect(readNetboot(apply(c, netbootOps(c, true, '10.0.0.21'))).server).toBe('10.0.0.21');
    const off = apply(c, netbootOps(c, false, ''));
    expect(Object.keys(off)).toEqual(['cfg01']);
    expect(readNetboot(off)).toEqual({ on: false });
  });

  it('wants an IPv4 address', () => {
    expect(validateServer('10.0.0.20')).toBeUndefined();
    expect(validateServer('nas.lan')).toBeDefined();
  });
});
