import { describe, expect, it } from 'vitest';
import type { UciChange, UciConfig, UciGet } from '../api/types';
import type { UciOp } from '../api/uci';
import wrxWireless from '../../test/fixtures/ubus/dl-wrx36/plain/uci.get.wireless.json';
import wrxNetwork from '../../test/fixtures/ubus/dl-wrx36/plain/uci.get.network.json';
import { applyImpact, changesImpact, withChanges, withOps } from './reconnect';
import { RADAR_TIMEOUT_S, RECONNECT_TIMEOUT_S } from '../api/apply';
import { isHostName } from '../lib/ip';
import { needsRadarCheck } from './radio';
import { deleteWlanOps, normalizeWifi, radioDraft, radioOps, wlanDraft, wlanOps } from './wifi';
import { networkOps, networkDraft, normalizeNetworks, moveDraft } from './network';

const wireless = (): UciConfig => structuredClone((wrxWireless as UciGet).values);
const network = (): UciConfig => structuredClone((wrxNetwork as UciGet).values);
const HOST = '192.168.1.1';

// The recorded DL-WRX36: "netui-test" (WPA2) on radio0 (5 GHz, 36, HE80) and radio1 (2.4 GHz).
function wlan(cfg = wireless()) {
  const w = normalizeWifi(cfg).wlans.find((x) => x.ssid === 'netui-test')!;
  return { cfg, w, draft: wlanDraft(w) };
}

function radio(section: string, cfg = wireless()) {
  return { cfg, r: normalizeWifi(cfg).radios.find((x) => x.section === section)! };
}

describe('withOps', () => {
  it('applies set, unset, add and delete like rpcd staging', () => {
    const cfg = wireless();
    const out = withOps(
      cfg,
      'wireless',
      [
        { op: 'set', config: 'wireless', section: 'radio0', values: { channel: '52' } },
        { op: 'unset', config: 'wireless', section: 'radio0', options: ['htmode'] },
        { op: 'delete', config: 'wireless', section: 'default_radio1' },
        { op: 'add', config: 'wireless', type: 'wifi-iface', values: { ssid: 'Guest', device: 'radio1' } },
        { op: 'set', config: 'network', section: 'lan', values: { ipaddr: 'x' } },
      ],
    );
    expect(out.radio0).toMatchObject({ channel: '52' });
    expect(out.radio0!.htmode).toBeUndefined();
    expect(out.default_radio1).toBeUndefined();
    expect(Object.values(out).find((s) => s.ssid === 'Guest')).toMatchObject({ '.type': 'wifi-iface', device: 'radio1' });
    // The input is untouched.
    expect(cfg.radio0!.channel).toBe('36');
    expect(cfg.default_radio1).toBeDefined();
  });
});

describe('isHostName', () => {
  it('tells names from addresses', () => {
    expect(isHostName('router.lan')).toBe(true);
    expect(isHostName('localhost')).toBe(true);
    expect(isHostName('192.168.1.1')).toBe(false);
    expect(isHostName('[fd00::1]')).toBe(false);
    expect(isHostName('fd00::1')).toBe(false);
  });
});

describe('needsRadarCheck', () => {
  it('follows the channel block at the width in use', () => {
    expect(needsRadarCheck('5g', '36', 'HE80')).toBe(false);
    expect(needsRadarCheck('5g', '52', 'HE20')).toBe(true);
    expect(needsRadarCheck('5g', '48', 'HE40')).toBe(false);
    // 160 MHz from 36 spans 52-64.
    expect(needsRadarCheck('5g', '36', 'HE160')).toBe(true);
    expect(needsRadarCheck('5g', '149', 'HE80')).toBe(false);
    expect(needsRadarCheck('5g', '100', 'VHT80')).toBe(true);
  });

  it('is unsure on Auto and never on other bands', () => {
    expect(needsRadarCheck('5g', 'auto', 'HE80')).toBe('maybe');
    expect(needsRadarCheck('2g', '6', 'HE20')).toBe(false);
    expect(needsRadarCheck('6g', '37', 'HE160')).toBe(false);
  });
});

describe('applyImpact: WiFi', () => {
  it('asks to join the renamed WiFi with the new password, with a longer window', () => {
    const { cfg, w, draft } = wlan();
    const ops = wlanOps({ ...draft, ssid: 'netui-new', key: 'another-password' }, w, cfg);
    const impact = applyImpact(ops, { wireless: cfg }, HOST);
    expect(impact.reconnect).toEqual([
      'If this device is connected to “netui-test”, it drops off: join “netui-new” with the new password.',
    ]);
    expect(impact.cutoff).toEqual([]);
    expect(impact.timeoutS).toBe(RECONNECT_TIMEOUT_S);
  });

  it('a new password alone: join the same WiFi again', () => {
    const { cfg, w, draft } = wlan();
    const impact = applyImpact(wlanOps({ ...draft, key: 'another-password' }, w, cfg), { wireless: cfg }, HOST);
    expect(impact.reconnect).toEqual([
      'If this device is connected to “netui-test”, it drops off: join “netui-test” again with the new password.',
    ]);
  });

  it('a new name on an open WiFi mentions no password', () => {
    const { cfg, w, draft } = wlan();
    for (const id of ['default_radio0', 'default_radio1']) cfg[id]!.encryption = 'none';
    const impact = applyImpact(wlanOps({ ...draft, security: 'none', key: '', ssid: 'Cafe' }, normalizeWifi(cfg).wlans[0]!, cfg), { wireless: cfg }, HOST);
    expect(impact.reconnect[0]).toBe('If this device is connected to “netui-test”, it drops off: join “Cafe”.');
    expect(w.ssid).toBe('netui-test');
  });

  it('security, hiding and the network get softer hints', () => {
    const { cfg, w, draft } = wlan();
    expect(applyImpact(wlanOps({ ...draft, security: 'sae' }, w, cfg), { wireless: cfg }, HOST).reconnect).toEqual([
      'If this device is connected to “netui-test” and does not reconnect by itself, join it again.',
    ]);
    expect(applyImpact(wlanOps({ ...draft, hidden: true }, w, cfg), { wireless: cfg }, HOST).reconnect).toEqual([
      'If this device is connected to “netui-test” and does not reconnect by itself, join it again by typing its name.',
    ]);
    const moved = applyImpact(wlanOps({ ...draft, network: 'iot' }, w, cfg), { wireless: cfg }, HOST);
    expect(moved.reconnect).toHaveLength(1);
    expect(moved.reconnect[0]).toMatch(/^Devices on “netui-test” move to the .+ network and get a new address\./);
    expect(moved.timeoutS).toBe(RECONNECT_TIMEOUT_S);
  });

  it('warns, without a longer window, when the WiFi goes off the air', () => {
    const { cfg, w, draft } = wlan();
    for (const ops of [wlanOps({ ...draft, enabled: false }, w, cfg), deleteWlanOps(w)]) {
      const impact = applyImpact(ops, { wireless: cfg }, HOST);
      expect(impact.cutoff).toEqual([
        '“netui-test” goes off the air. If this device is connected to it, it loses the router, and the router undoes the change when the safety timer runs out: make this change over a cable or another WiFi.',
      ]);
      expect(impact.reconnect).toEqual([]);
      expect(impact.timeoutS).toBeUndefined();
    }
  });

  it('dropping one band is fine: devices move to the other band by themselves', () => {
    const { cfg, w, draft } = wlan();
    const impact = applyImpact(wlanOps({ ...draft, radios: ['radio1'] }, w, cfg), { wireless: cfg }, HOST);
    expect(impact).toEqual({ reconnect: [], cutoff: [] });
  });

  it('ignores WiFi that was not on the air', () => {
    const { cfg, w, draft } = wlan();
    cfg.radio0!.disabled = '1';
    cfg.radio1!.disabled = '1';
    const impact = applyImpact(wlanOps({ ...draft, ssid: 'Renamed' }, w, cfg), { wireless: cfg }, HOST);
    expect(impact.reconnect).toEqual([]);
  });

  it('an unrelated change has no impact', () => {
    const { cfg, w, draft } = wlan();
    const impact = applyImpact(wlanOps({ ...draft, maxClients: '20' }, w, cfg), { wireless: cfg }, HOST);
    expect(impact).toEqual({ reconnect: [], cutoff: [] });
  });
});

describe('applyImpact: radar check', () => {
  it('a DFS channel gets two minutes and says why', () => {
    const { cfg, r } = radio('radio0');
    const impact = applyImpact(radioOps({ ...radioDraft(r), channel: '52' }, r, cfg), { wireless: cfg }, HOST);
    expect(impact.timeoutS).toBe(RADAR_TIMEOUT_S);
    expect(impact.reconnect).toEqual([
      'Channel 52 needs a radar check: the 5 GHz WiFi stays off the air for about a minute. If this device uses it, it reconnects afterwards; netui waits up to 2 minutes to confirm.',
    ]);
  });

  it('a width that reaches into the DFS channels counts too', () => {
    const { cfg, r } = radio('radio0');
    expect(applyImpact(radioOps({ ...radioDraft(r), htmode: 'HE160' }, r, cfg), { wireless: cfg }, HOST).timeoutS).toBe(RADAR_TIMEOUT_S);
  });

  it('mentions the weather radar channels', () => {
    const { cfg, r } = radio('radio0');
    const impact = applyImpact(radioOps({ ...radioDraft(r), channel: '124' }, r, cfg), { wireless: cfg }, HOST);
    expect(impact.reconnect[0]).toContain('(up to 10 minutes in some countries)');
  });

  it('Auto may pick a DFS channel', () => {
    const { cfg, r } = radio('radio0');
    const impact = applyImpact(radioOps({ ...radioDraft(r), channel: 'auto' }, r, cfg), { wireless: cfg }, HOST);
    expect(impact.reconnect[0]).toMatch(/^The 5 GHz radio picks its channel by itself and may choose one that needs a radar check/);
  });

  it('transmit power and network changes on a DFS radio restart nothing (measured on the bench)', () => {
    const { cfg, r: r0 } = radio('radio0');
    cfg.radio0!.channel = '52';
    const r = { ...r0, channel: '52' };
    expect(applyImpact(radioOps({ ...radioDraft(r), channel: '52', txpower: '17' }, r, cfg), { wireless: cfg }, HOST).timeoutS).toBeUndefined();
    const { w, draft } = wlan(cfg);
    const impact = applyImpact(wlanOps({ ...draft, maxClients: '20' }, w, cfg), { wireless: cfg }, HOST);
    expect(impact).toEqual({ reconnect: [], cutoff: [] });
  });

  it('a 5 GHz radio with a WiFi uplink follows its channel: two minutes, whatever channel is set', () => {
    const { cfg, r } = radio('radio0');
    cfg.wanb_sta = { '.name': 'wanb_sta', '.type': 'wifi-iface', '.anonymous': false, '.index': 9, device: 'radio0', mode: 'sta', network: 'wanb', ssid: 'Cafe' };
    const impact = applyImpact(radioOps({ ...radioDraft(r), channel: '157' }, r, cfg), { wireless: cfg }, HOST);
    expect(impact.timeoutS).toBe(RADAR_TIMEOUT_S);
    expect(impact.reconnect[0]).toMatch(/^The 5 GHz radio follows the channel of the network it joins for internet, which may need a radar check/);
    // Changing the uplink restarts the radio too; standby does not.
    const join = (values: Record<string, string>) =>
      applyImpact([{ op: 'set', config: 'wireless', section: 'wanb_sta', values }], { wireless: cfg }, HOST);
    expect(join({ ssid: 'Other' }).timeoutS).toBe(RADAR_TIMEOUT_S);
    expect(join({ netui_standby: '1' }).timeoutS).toBeUndefined();
  });

  it('non-DFS channels and the 2.4 GHz radio need nothing', () => {
    const a = radio('radio0');
    expect(applyImpact(radioOps({ ...radioDraft(a.r), channel: '44' }, a.r, a.cfg), { wireless: a.cfg }, HOST)).toEqual({ reconnect: [], cutoff: [] });
    const b = radio('radio1');
    expect(applyImpact(radioOps({ ...radioDraft(b.r), channel: '6' }, b.r, b.cfg), { wireless: b.cfg }, HOST)).toEqual({ reconnect: [], cutoff: [] });
  });

  it('a radio with nothing on the air is not a concern', () => {
    const { cfg, r } = radio('radio0');
    cfg.default_radio0!.disabled = '1';
    expect(applyImpact(radioOps({ ...radioDraft(r), channel: '52' }, r, cfg), { wireless: cfg }, HOST).timeoutS).toBeUndefined();
  });
});

describe('applyImpact: networks', () => {
  const lan = () => {
    const cfg = network();
    const n = normalizeNetworks(cfg, undefined, undefined, undefined).find((x) => x.id === 'lan')!;
    return { cfg, n };
  };
  const ops = (address: string, prefix: number) => {
    const { cfg, n } = lan();
    return { cfg, ops: networkOps(moveDraft(networkDraft(n), address, prefix), n, cfg, {}) };
  };

  it('a move to another subnet asks to reconnect and says where netui continues', () => {
    const { cfg, ops: o } = ops('10.0.0.1', 24);
    const impact = applyImpact(o, { network: cfg }, HOST);
    expect(impact.reconnect).toEqual([
      'Devices on LAN need an address in 10.0.0.0/24. If this device is one of them, it gets one when it reconnects: unplug its cable and plug it back in, or turn its WiFi off and on. netui then continues at 10.0.0.1.',
    ]);
    expect(impact.timeoutS).toBe(RECONNECT_TIMEOUT_S);
  });

  it('a move inside the subnet, or a larger subnet, needs no reconnect', () => {
    const near = ops('192.168.1.254', 24);
    expect(applyImpact(near.ops, { network: near.cfg }, HOST)).toEqual({ reconnect: [], cutoff: [], newAddress: '192.168.1.254' });
    const wider = ops('192.168.1.1', 16);
    expect(applyImpact(wider.ops, { network: wider.cfg }, HOST)).toEqual({ reconnect: [], cutoff: [] });
  });

  it('a smaller subnet may leave this device outside it', () => {
    const { cfg, ops: o } = ops('192.168.1.1', 25);
    const impact = applyImpact(o, { network: cfg }, HOST);
    expect(impact.reconnect[0]).toMatch(/^Devices on LAN need an address in 192\.168\.1\.0\/25\./);
    expect(impact.reconnect[0]).not.toContain('continues at');
  });

  it('only when this page may be on that network', () => {
    const { cfg, ops: o } = ops('10.0.0.1', 24);
    // Opened at another network's address: this device is not on the LAN.
    expect(applyImpact(o, { network: cfg }, '192.168.2.1').reconnect).toEqual([]);
    // Opened by name: it may be.
    const named = applyImpact(o, { network: cfg }, 'router.lan');
    expect(named.reconnect).toHaveLength(1);
    expect(named.reconnect[0]).not.toContain('continues at');
  });

  it('reads an address written with a netmask', () => {
    const cfg = network();
    cfg.lan!.ipaddr = '192.168.1.1';
    cfg.lan!.netmask = '255.255.255.0';
    const o: UciOp[] = [{ op: 'set', config: 'network', section: 'lan', values: { ipaddr: '10.1.2.1' } }];
    expect(applyImpact(o, { network: cfg }, HOST).timeoutS).toBe(RECONNECT_TIMEOUT_S);
  });

  it('keeps a caller window that is already longer', () => {
    const { cfg, ops: o } = ops('10.0.0.1', 24);
    expect(applyImpact(o, { network: cfg }, HOST, 120).timeoutS).toBeUndefined();
  });
});

describe('changes left staged (Review of an interrupted apply)', () => {
  // As rpcd listed them on the DL-WRX36 after a rolled-back subnet move.
  const moved: UciChange[] = [
    ['remove', 'lan', 'ipaddr'],
    ['set', 'lan', 'ipaddr', '10.0.0.1/24'],
  ];

  it('withChanges applies rpcd change entries, lists included', () => {
    const cfg = network();
    expect(withChanges(cfg, moved).lan!.ipaddr).toBe('10.0.0.1/24');
    const asList = withChanges(cfg, [
      ['remove', 'lan', 'ipaddr'],
      ['list-add', 'lan', 'ipaddr', '10.0.0.1/24'],
      ['list-add', 'lan', 'ipaddr', '10.0.1.1/24'],
    ]);
    expect(asList.lan!.ipaddr).toEqual(['10.0.0.1/24', '10.0.1.1/24']);
    const added = withChanges(cfg, [
      ['add', 'cfg0a1b2c', 'route'],
      ['set', 'cfg0a1b2c', 'target', '10.9.0.0/16'],
      ['set', 'guest', 'interface'],
      ['remove', 'wan6'],
    ]);
    expect(added.cfg0a1b2c).toMatchObject({ '.type': 'route', target: '10.9.0.0/16' });
    expect(added.guest).toMatchObject({ '.type': 'interface' });
    expect(added.wan6).toBeUndefined();
    expect(cfg.lan!.ipaddr).toEqual(['192.168.1.1/24']);
  });

  it('a staged subnet move gets the same hint and window, and the address to follow', () => {
    const impact = changesImpact({ network: network() }, { network: moved }, HOST);
    expect(impact.timeoutS).toBe(RECONNECT_TIMEOUT_S);
    expect(impact.newAddress).toBe('10.0.0.1');
    // Opened at another address: nothing to follow.
    expect(changesImpact({ network: network() }, { network: moved }, '192.168.10.1').newAddress).toBeUndefined();
    // A move within the subnet needs no hint, but the page still follows it.
    const near = changesImpact({ network: network() }, { network: [['set', 'lan', 'ipaddr', '192.168.1.254/24']] }, HOST);
    expect(near).toEqual({ reconnect: [], cutoff: [], newAddress: '192.168.1.254' });
    expect(impact.reconnect[0]).toMatch(/^Devices on LAN need an address in 10\.0\.0\.0\/24\./);
  });

  it('masked keys compare equal unless the staged changes set one', () => {
    // netui.config masks credentials the same way on both sides.
    const cfg = wireless();
    for (const id of ['default_radio0', 'default_radio1']) cfg[id]!.key = '********';
    expect(changesImpact({ wireless: cfg }, { wireless: [['set', 'default_radio0', 'macaddr', 'random']] }, HOST)).toEqual({
      reconnect: [],
      cutoff: [],
    });
    const rekeyed = changesImpact(
      { wireless: cfg },
      { wireless: [['set', 'default_radio0', 'key', 'new-password'], ['set', 'default_radio1', 'key', 'new-password']] },
      HOST,
    );
    expect(rekeyed.reconnect).toEqual([
      'If this device is connected to “netui-test”, it drops off: join “netui-test” again with the new password.',
    ]);
  });

  it('packages without staged changes are left out', () => {
    expect(changesImpact({ network: network(), wireless: wireless() }, { dhcp: [['set', 'lan', 'leasetime', '1h']] }, HOST)).toEqual({
      reconnect: [],
      cutoff: [],
    });
  });
});
