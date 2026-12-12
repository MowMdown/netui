// AdGuard Home behind the router's DNS (netui.adguard; the netui-adguard
// service runs /usr/libexec/netui/adguard). AdGuard answers on 127.0.0.1:3053
// only; dnsmasq stays on 53 for every device.
//
// "Send all DNS through AdGuard Home": dnsmasq reads its upstream servers from
// netui's servers file (serversfile, noresolv) instead of `server` and the
// ISP's. The service writes AdGuard there while it answers and the router's own
// servers when it does not, checking every 10 s (two misses switch). Those own
// servers move to netui_fallback (none: the ISP's) and back to `server` when
// it is switched off. Forwarding entries (/domain/server: the VPN's chosen
// sites, local zones) stay in `server`: dnsmasq still sends those domains past
// AdGuard.

import type { UciConfig } from '../api/types';
import { diffSection, list, str, type UciOp } from '../api/uci';
import { ADGUARD_SERVERS, dnsmasqSection } from './dns';

export { ADGUARD_SERVERS };

const isForwarding = (s: string) => s.startsWith('/');

export function readAdguardRoute(dhcp: UciConfig): boolean {
  return str(dnsmasqSection(dhcp)?.serversfile) === ADGUARD_SERVERS;
}

/**
 * Switch dnsmasq to AdGuard (with fallback) or back. Nothing while DNS over
 * HTTPS owns the servers (its proxy rewrites them), or when already so.
 */
export function adguardRouteOps(dhcp: UciConfig, on: boolean): UciOp[] {
  const s = dnsmasqSection(dhcp);
  if (!s || list(s.doh_server).length || readAdguardRoute(dhcp) === on) return [];
  const servers = list(s.server);
  const forwarding = servers.filter(isForwarding);
  if (on) {
    return diffSection('dhcp', s['.name'], s, {
      serversfile: ADGUARD_SERVERS,
      noresolv: '1',
      netui_fallback: servers.filter((x) => !isForwarding(x)),
      server: forwarding,
    });
  }
  const fallback = list(s.netui_fallback);
  return diffSection('dhcp', s['.name'], s, {
    serversfile: '',
    netui_fallback: [],
    server: [...fallback, ...forwarding],
    noresolv: fallback.length ? '1' : '',
  });
}
