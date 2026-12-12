// AdGuard Home in front of the router's DNS (netui.adguard; the netui-adguard
// service runs /usr/libexec/netui/adguard). AdGuard answers on port 3053 and
// asks the router's dnsmasq; while it answers, devices' DNS to the router is
// redirected to it, keeping their addresses, so it shows each device. When it
// does not answer (checked every 10 s, two misses), the redirect goes and
// devices reach the router's DNS directly. dnsmasq itself is not touched.
//
// The switches are netui's options in AdGuard's own uci config
// (adguardhome.config, recorded: test/fixtures/ubus/flint2/uci.get.adguardhome.json):
// netui_dns '1' redirects DNS sent to the router; netui_force '1' also DNS
// sent to any other server (Content Filtering's resolvers and the router's own
// upstream servers on a local network excepted).

import type { UciConfig } from '../api/types';
import { diffSection, str, type UciOp } from '../api/uci';

export interface AdguardDns {
  /** Devices' DNS to the router goes to AdGuard Home. */
  dns: boolean;
  /** So does DNS to any other server. */
  force: boolean;
}

export function readAdguardDns(cfg: UciConfig): AdguardDns {
  const s = cfg.config;
  const dns = str(s?.netui_dns) === '1';
  return { dns, force: dns && str(s?.netui_force) === '1' };
}

export function adguardDnsOps(cfg: UciConfig, next: AdguardDns): UciOp[] {
  if (!cfg.config) return [];
  return diffSection('adguardhome', 'config', cfg.config, {
    netui_dns: next.dns ? '1' : '',
    netui_force: next.dns && next.force ? '1' : '',
  });
}
