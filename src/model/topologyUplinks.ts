// The boxes next to the internet connection on Topology: the VPN client and
// multi-WAN's WAN2, with which traffic each carries.

import type { Uplink } from './network';
import { wan2State, type MultiWan, type Wan2State } from './multiwan';
import type { VpnClient } from './vpnClient';
import type { WanChoice } from './wanRules';

/** The VPN client next to the internet connection, and which traffic each carries. */
export interface TopoVpn {
  connected: boolean;
  address?: string;
  endpoint: string;
  /** What goes through the VPN. */
  carries: string;
  /** What goes out the internet connection directly. */
  rest: string;
}

/** "a, b, c and 2 more" */
function some(xs: string[]): string {
  return xs.length <= 3 ? xs.join(', ') : `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Undefined while the VPN client is not set up or switched off. */
export function topoVpn(c: VpnClient | undefined, name: (ip: string) => string): TopoVpn | undefined {
  if (!c?.enabled) return undefined;
  const carries =
    c.mode === 'all'
      ? 'All internet traffic, every device and the router'
      : c.mode === 'some'
        ? c.devices.length
          ? `${count(c.devices.length, 'device', 'devices')}: ${some(c.devices.map(name))}`
          : 'No devices chosen'
        : c.sites.length
          ? `${count(c.sites.length, 'site', 'sites')}: ${some(c.sites)}`
          : 'No sites chosen';
  const rest =
    c.mode === 'all'
      ? `Only the VPN connection itself${c.killSwitch ? ' (kill switch on: nothing else if the VPN drops)' : ''}`
      : 'Everything else';
  return { connected: !!c.live?.connected, address: c.address, endpoint: c.endpoint, carries, rest };
}

/** Multi-WAN's second connection next to the first, and which traffic each carries. */
export interface TopoWan2 {
  online: boolean;
  address?: string;
  gateway?: string;
  /** How WAN2 connects: a port, a WiFi network, or USB. */
  via: string;
  state: Wan2State;
  /** What goes out WAN1, and WAN2. */
  wan1: string[];
  wan2: string[];
}

/** Undefined without multi-WAN. `pinned`: devices given their own connection. */
export function topoWan2(
  m: MultiWan | undefined,
  up: Uplink | undefined,
  pinned: { mac: string; choice: WanChoice }[],
  name: (mac: string) => string,
): TopoWan2 | undefined {
  if (!m?.supported || !m.enabled) return undefined;
  const [role1, role2] =
    m.mode === 'balance'
      ? ['Shares new connections with WAN2', 'Shares new connections with WAN1']
      : m.mode === 'failover'
        ? [
            'Everything while it is up',
            m.idle
              ? 'On standby: connects while WAN1 is down'
              : m.standby
                ? 'Awake while WAN1 is down: carries everything'
                : 'Takes over while WAN1 is down',
          ]
        : ['As the multi-WAN rules choose', 'As the multi-WAN rules choose'];
  const always = (choices: WanChoice[]) => {
    const names = pinned.filter((p) => choices.includes(p.choice)).map((p) => name(p.mac));
    return names.length ? [`Always: ${count(names.length, 'device', 'devices')}: ${some(names)}`] : [];
  };
  const online = !!up?.up && !!up.gateway;
  return {
    online,
    address: up?.address,
    gateway: up?.gateway,
    via: m.source === 'wifi' ? `WiFi “${m.ssid ?? ''}”` : m.source === 'usb' ? 'USB phone or modem' : `Port ${m.port ?? '?'}`,
    state: wan2State(m, online),
    wan1: [role1, ...always(['wan1', 'wan1_only'])],
    wan2: [role2, ...always(['wan2', 'wan2_only'])],
  };
}
