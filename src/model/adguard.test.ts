import { describe, expect, it } from 'vitest';
import { wrxFixtures } from '../../test/fixtures';
import { stageOn, FakeRouter } from '../../test/fakeRouter';
import { ADGUARD_SERVERS, adguardRouteOps, readAdguardRoute } from './adguard';
import { dnsSettingsOps, normalizeDnsSettings } from './dns';

const dhcp = () => wrxFixtures('plain').uci.dhcp();

describe('DNS through AdGuard Home', () => {
  it('moves the own servers to the fallback, keeps forwarding entries, and puts them back', () => {
    const cfg = dhcp();
    cfg.cfg01411c!.server = ['10.0.0.10', '/corp.example/10.8.0.1'];
    cfg.cfg01411c!.noresolv = '1';
    const on = stageOn(new FakeRouter({ dhcp: cfg }), adguardRouteOps(cfg, true)).dhcp!;
    expect(on.cfg01411c).toMatchObject({ serversfile: ADGUARD_SERVERS, noresolv: '1', netui_fallback: ['10.0.0.10'], server: ['/corp.example/10.8.0.1'] });
    expect(readAdguardRoute(on)).toBe(true);
    expect(adguardRouteOps(on, true)).toEqual([]);

    const off = stageOn(new FakeRouter({ dhcp: on }), adguardRouteOps(on, false)).dhcp!.cfg01411c!;
    expect(off).toMatchObject({ server: ['10.0.0.10', '/corp.example/10.8.0.1'], noresolv: '1' });
    expect(off.serversfile).toBeUndefined();
    expect(off.netui_fallback).toBeUndefined();
  });

  it('falls back to the ISP when the router used it, and goes back to it', () => {
    const cfg = dhcp();
    delete cfg.cfg01411c!.server;
    delete cfg.cfg01411c!.noresolv;
    const on = stageOn(new FakeRouter({ dhcp: cfg }), adguardRouteOps(cfg, true)).dhcp!;
    expect(on.cfg01411c!.netui_fallback).toBeUndefined();
    const off = stageOn(new FakeRouter({ dhcp: on }), adguardRouteOps(on, false)).dhcp!.cfg01411c!;
    expect(off.noresolv).toBeUndefined();
    expect(off.server).toBeUndefined();
  });

  it('leaves DNS over HTTPS alone', () => {
    const cfg = dhcp();
    cfg.cfg01411c!.doh_server = ['127.0.0.1#5053'];
    expect(adguardRouteOps(cfg, true)).toEqual([]);
  });

  it('has DNS Settings edit the fallback while on', () => {
    const cfg = dhcp();
    cfg.cfg01411c!.server = ['10.0.0.10'];
    const on = stageOn(new FakeRouter({ dhcp: cfg }), adguardRouteOps(cfg, true)).dhcp!;
    const s = normalizeDnsSettings(on)!;
    expect(s).toMatchObject({ adguard: true, servers: ['10.0.0.10'] });
    const out = stageOn(new FakeRouter({ dhcp: on }), dnsSettingsOps({ ...s, servers: ['9.9.9.9'] }, on)).dhcp!.cfg01411c!;
    expect(out).toMatchObject({ netui_fallback: ['9.9.9.9'], serversfile: ADGUARD_SERVERS, noresolv: '1' });
    expect(out.server).toBeUndefined();
  });
});
