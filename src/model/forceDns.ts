// Force every device's DNS through AdGuard Home on the router.
//
// Per local zone (every firewall zone that is not an uplink), named sections:
//   redirect netui_agh_dns_<zone>  DNAT tcp/udp 53 arriving from the zone to
//                           the router itself. Conntrack rewrites the answers back, so a
//                           device that asked 8.8.8.8 gets its answer "from"
//                           8.8.8.8: it never notices, and AdGuard filters it.
//   rule netui_agh_dot_<zone>  REJECT tcp/udp 853 to the internet (DNS over TLS;
//                           Android Private DNS then falls back to plain DNS).
//   rule netui_agh_doh_<zone>  REJECT tcp/udp 443 to well-known DNS-over-HTTPS
//                           resolvers, whose addresses serve nothing but DNS.
// The last two only with "block encrypted DNS". The router's own lookups
// (AdGuard's upstreams) leave through the output chain and are not affected.

import type { UciConfig } from '../api/types';
import { diffSection, sectionsOfType, str, type UciOp } from '../api/uci';
import { FILTER_PREFIX } from './contentFilter';
import { internetZone, zoneList } from './policy';

const DNS = 'netui_agh_dns_';
const DOT = 'netui_agh_dot_';
const DOH = 'netui_agh_doh_';

/** Public resolvers whose addresses only serve DNS: safe to block on 443. */
export const DOH_RESOLVERS: { name: string; addrs: string[] }[] = [
  { name: 'Google', addrs: ['8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844'] },
  {
    name: 'Cloudflare',
    addrs: [
      '1.1.1.1', '1.0.0.1', '1.1.1.2', '1.0.0.2', '1.1.1.3', '1.0.0.3',
      '2606:4700:4700::1111', '2606:4700:4700::1001', '2606:4700:4700::1112',
      '2606:4700:4700::1002', '2606:4700:4700::1113', '2606:4700:4700::1003',
    ],
  },
  { name: 'Quad9', addrs: ['9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9'] },
  { name: 'OpenDNS', addrs: ['208.67.222.222', '208.67.220.220', '2620:119:35::35', '2620:119:53::53'] },
  { name: 'AdGuard DNS', addrs: ['94.140.14.14', '94.140.15.15', '2a10:50c0::ad1:ff', '2a10:50c0::ad2:ff'] },
];

export interface ForceDns {
  /** Every local zone has its DNS redirect. */
  on: boolean;
  /** Every local zone also blocks DoT and known DoH. */
  blockEncrypted: boolean;
  /** Local zones (the ones the rules cover). */
  zones: string[];
  /** Some zones have the redirect, others not (e.g. a network added since). */
  partial: boolean;
  /** Networks with Content Filtering, which forcing DNS replaces. */
  filtered: string[];
}

const id = (zone: string) => zone.replace(/[^A-Za-z0-9_]/g, '_');

export function localZones(fw: UciConfig): string[] {
  return zoneList(fw)
    .filter((z) => !z.internet)
    .map((z) => z.name);
}

export function readForceDns(fw: UciConfig): ForceDns {
  const zones = localZones(fw);
  const has = (prefix: string, z: string) => !!fw[prefix + id(z)];
  const redirected = zones.filter((z) => has(DNS, z));
  const filtered = sectionsOfType(fw, 'rule')
    .map((r) => str(r.name) ?? '')
    .filter((n) => n.startsWith(FILTER_PREFIX))
    .map((n) => n.slice(FILTER_PREFIX.length));
  return {
    on: zones.length > 0 && redirected.length === zones.length,
    blockEncrypted: zones.length > 0 && zones.every((z) => has(DOT, z) && has(DOH, z)),
    zones,
    partial: redirected.length > 0 && redirected.length < zones.length,
    filtered,
  };
}

function wanted(fw: UciConfig, on: boolean, blockEncrypted: boolean): Map<string, { type: string; values: Record<string, string | string[]> }> {
  const out = new Map<string, { type: string; values: Record<string, string | string[]> }>();
  if (!on) return out;
  const wan = internetZone(fw);
  for (const zone of localZones(fw)) {
    out.set(DNS + id(zone), {
      type: 'redirect',
      values: { name: `netui: DNS to AdGuard (${zone})`, src: zone, src_dport: '53', dest_port: '53', proto: ['tcp', 'udp'], target: 'DNAT' },
    });
    if (!blockEncrypted) continue;
    out.set(DOT + id(zone), {
      type: 'rule',
      values: { name: `netui: block DNS over TLS (${zone})`, src: zone, dest: wan, dest_port: '853', proto: ['tcp', 'udp'], target: 'REJECT' },
    });
    out.set(DOH + id(zone), {
      type: 'rule',
      values: {
        name: `netui: block DNS over HTTPS (${zone})`,
        src: zone,
        dest: wan,
        dest_ip: DOH_RESOLVERS.flatMap((r) => r.addrs),
        dest_port: '443',
        proto: ['tcp', 'udp'],
        target: 'REJECT',
      },
    });
  }
  return out;
}

/** Add, update or remove netui's AdGuard DNS sections to match the choice. */
export function forceDnsOps(fw: UciConfig, on: boolean, blockEncrypted: boolean): UciOp[] {
  const want = wanted(fw, on, blockEncrypted);
  const ops: UciOp[] = [];
  for (const name of Object.keys(fw)) {
    if ((name.startsWith(DNS) || name.startsWith(DOT) || name.startsWith(DOH)) && !want.has(name))
      ops.push({ op: 'delete', config: 'firewall', section: name });
  }
  for (const [name, s] of want) {
    if (fw[name]) ops.push(...diffSection('firewall', name, fw[name], { ...s.values, enabled: '' }));
    else ops.push({ op: 'add', config: 'firewall', type: s.type, name, values: s.values });
  }
  return ops;
}
