import { describe, expect, it } from 'vitest';
import { wrxFixtures } from '../../test/fixtures';
import { FakeRouter, stageOn } from '../../test/fakeRouter';
import type { UciConfig } from '../api/types';
import { DOH_RESOLVERS, forceDnsOps, localZones, readForceDns } from './forceDns';

function after(fw: UciConfig, ops: Parameters<typeof stageOn>[1]): UciConfig {
  const r = new FakeRouter({ firewall: fw });
  stageOn(r, ops);
  return r.current('firewall')!;
}

const fw = () => wrxFixtures('plain').uci.firewall();

describe('force DNS through AdGuard Home', () => {
  it('covers the local zones, never the uplink', () => {
    expect(localZones(fw())).toContain('lan');
    expect(localZones(fw())).not.toContain('wan');
    expect(readForceDns(fw())).toMatchObject({ on: false, blockEncrypted: false, partial: false });
  });

  it('redirects every local zone’s DNS to the router', () => {
    const next = after(fw(), forceDnsOps(fw(), true, false));
    expect(next.netui_agh_dns_lan).toMatchObject({ '.type': 'redirect', src: 'lan', src_dport: '53', dest_port: '53', proto: ['tcp', 'udp'], target: 'DNAT' });
    expect(next.netui_agh_dns_lan!.dest_ip).toBeUndefined();
    expect(next.netui_agh_dot_lan).toBeUndefined();
    expect(readForceDns(next)).toMatchObject({ on: true, blockEncrypted: false });
  });

  it('also blocks DNS over TLS and known DNS-over-HTTPS resolvers when asked', () => {
    const next = after(fw(), forceDnsOps(fw(), true, true));
    expect(next.netui_agh_dot_lan).toMatchObject({ '.type': 'rule', src: 'lan', dest: 'wan', dest_port: '853', target: 'REJECT' });
    expect(next.netui_agh_doh_lan).toMatchObject({ '.type': 'rule', dest_port: '443', target: 'REJECT' });
    expect(next.netui_agh_doh_lan!.dest_ip).toEqual(expect.arrayContaining(['8.8.8.8', '1.1.1.1', '2620:fe::fe']));
    expect(readForceDns(next)).toMatchObject({ on: true, blockEncrypted: true });
  });

  it('turns encrypted-DNS blocking off, then everything, leaving the rest of the firewall alone', () => {
    const on = after(fw(), forceDnsOps(fw(), true, true));
    const plain = after(on, forceDnsOps(on, true, false));
    expect(plain.netui_agh_dot_lan).toBeUndefined();
    expect(plain.netui_agh_doh_lan).toBeUndefined();
    expect(plain.netui_agh_dns_lan).toBeDefined();
    const off = after(plain, forceDnsOps(plain, false, false));
    expect(Object.keys(off).filter((k) => k.startsWith('netui_agh_'))).toEqual([]);
    expect(Object.keys(off).sort()).toEqual(Object.keys(fw()).sort());
  });

  it('changes nothing when already as asked', () => {
    const on = after(fw(), forceDnsOps(fw(), true, true));
    expect(forceDnsOps(on, true, true)).toEqual([]);
  });

  it('notices a zone added since, as partial', () => {
    const on = after(fw(), forceDnsOps(fw(), true, false));
    const withGuest = after(on, [{ op: 'add', config: 'firewall', type: 'zone', values: { name: 'guest', input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', network: ['guest'] } }]);
    expect(readForceDns(withGuest)).toMatchObject({ on: false, partial: true });
    const fixed = after(withGuest, forceDnsOps(withGuest, true, false));
    expect(fixed.netui_agh_dns_guest).toMatchObject({ src: 'guest' });
  });

  it('lists only addresses, valid ones', () => {
    for (const r of DOH_RESOLVERS) for (const a of r.addrs) expect(a).toMatch(/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]+)$/);
  });
});
