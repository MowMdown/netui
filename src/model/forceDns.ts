// Force every device to use the router's DNS. Per local zone, a redirect
// netui_dns_<zone>: DNAT tcp/udp 53 arriving from the zone to the router
// itself, IPv4 and IPv6 (family any). Conntrack rewrites the answers back, so
// a device that asked 8.8.8.8 gets the router's answer "from" 8.8.8.8 and
// never notices; local names, ad blocking and the VPN's chosen sites then
// work for it too. The router's own lookups leave through the output chain
// and are not affected. Not caught: DNS over TLS or HTTPS, and VPNs.
//
// Local zones: not an uplink, not Tailscale's (tailnet devices choose their
// own DNS), and not one holding a network with Content Filtering (its devices
// use Cloudflare's filtering servers on purpose, and the filter already
// blocks the others).

import type { UciConfig, UciValue } from '../api/types';
import { diffSection, sectionsOfType, str, type UciOp } from '../api/uci';
import { FILTER_PREFIX } from './contentFilter';
import { zoneList, zoneOfNetwork } from './policy';

const PREFIX = 'netui_dns_';
const sectionName = (zone: string) => PREFIX + zone.replace(/[^A-Za-z0-9_]/g, '_');

export interface ForceDns {
  /** Some local zone has the redirect. */
  on: boolean;
  /** Local zones without it while on (a network added since): applying covers them. */
  missing: string[];
}

export function forceDnsZones(fw: UciConfig): string[] {
  const filtered = new Set(
    sectionsOfType(fw, 'rule')
      .map((r) => str(r.name) ?? '')
      .filter((n) => n.startsWith(FILTER_PREFIX))
      .map((n) => zoneOfNetwork(fw, n.slice(FILTER_PREFIX.length))?.name)
      .filter((z): z is string => !!z),
  );
  return zoneList(fw)
    .filter((z) => !z.internet && z.section !== 'netui_tailscale_zone' && z.name !== 'tailscale' && !filtered.has(z.name))
    .map((z) => z.name);
}

export function readForceDns(fw: UciConfig): ForceDns {
  const zones = forceDnsZones(fw);
  const on = Object.keys(fw).some((n) => n.startsWith(PREFIX));
  return { on, missing: on ? zones.filter((z) => !fw[sectionName(z)]) : [] };
}

/** Add, update or delete the redirects to match `on`; nothing when they already do. */
export function forceDnsOps(fw: UciConfig, on: boolean): UciOp[] {
  const want = new Map<string, Record<string, UciValue>>();
  if (on)
    for (const zone of forceDnsZones(fw))
      want.set(sectionName(zone), {
        name: `netui: router DNS (${zone})`,
        src: zone,
        src_dport: '53',
        dest_port: '53',
        proto: ['tcp', 'udp'],
        family: 'any',
        target: 'DNAT',
      });
  const ops: UciOp[] = Object.keys(fw)
    .filter((n) => n.startsWith(PREFIX) && !want.has(n))
    .map((section): UciOp => ({ op: 'delete', config: 'firewall', section }));
  for (const [name, values] of want)
    ops.push(...(fw[name] ? diffSection('firewall', name, fw[name], values) : [{ op: 'add', config: 'firewall', type: 'redirect', name, values } as UciOp]));
  return ops;
}
