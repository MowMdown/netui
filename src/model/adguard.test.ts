import { describe, expect, it } from 'vitest';
import type { UciConfig, UciGet } from '../api/types';
import type { UciOp } from '../api/uci';
import recorded from '../../test/fixtures/ubus/flint2/uci.get.adguardhome.json';
import { stageOn, FakeRouter } from '../../test/fakeRouter';
import { adguardDnsOps, readAdguardDns } from './adguard';

const cfg = () => structuredClone((recorded as UciGet).values) as UciConfig;
const staged = (c: UciConfig, ops: UciOp[]) => {
  const r = new FakeRouter({ adguardhome: c });
  stageOn(r, ops);
  return r.current('adguardhome')!;
};

describe('AdGuard Home DNS switches', () => {
  it('reads off from the package’s own config', () => {
    expect(readAdguardDns(cfg())).toEqual({ dns: false, force: false });
  });

  it('turns the redirect on with devices’ own DNS, and off again without leftovers', () => {
    const c = cfg();
    const on = staged(c, adguardDnsOps(c, { dns: true, force: true }));
    expect(on.config).toMatchObject({ netui_dns: '1', netui_force: '1', config_file: '/etc/adguardhome/adguardhome.yaml' });
    expect(readAdguardDns(on)).toEqual({ dns: true, force: true });
    expect(adguardDnsOps(on, { dns: true, force: true })).toEqual([]);

    const off = staged(on, adguardDnsOps(on, { dns: false, force: true })).config!;
    expect(off.netui_dns).toBeUndefined();
    expect(off.netui_force).toBeUndefined();
  });

  it('takes no other servers’ DNS without the redirect itself', () => {
    expect(adguardDnsOps(cfg(), { dns: false, force: true })).toEqual([]);
  });
});
