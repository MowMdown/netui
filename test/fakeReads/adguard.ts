// netui.adguard for component tests: not set up until the card's setup, from
// the recorded status of a set-up AdGuard Home; installed as netui.packages says.

import type { FakeReadHandler, FakeRouter } from '../fakeRouter';
import type { AdguardStatus } from '../../src/api/types';
import recorded from '../fixtures/ubus/flint2/netui.adguard.status.json';
import { hasAddon } from './packages';

const states = new WeakMap<FakeRouter, AdguardStatus>();

function stateOf(r: FakeRouter): AdguardStatus {
  let s = states.get(r);
  if (!s) states.set(r, (s = { ...(structuredClone(recorded) as AdguardStatus), configured: false, running: false, enabled: false, dns: null, users: [] }));
  return s;
}

export function seedAdguard(r: FakeRouter, status: Partial<AdguardStatus>): void {
  Object.assign(stateOf(r), status);
}

export const handle: FakeReadHandler = (object, method, args, router) => {
  if (object !== 'netui.adguard') return undefined;
  const s = stateOf(router);
  const installed = hasAddon(router, 'adguard');
  if (method === 'status') {
    const routed = Object.values(router.configs.dhcp ?? {}).some((x) => x.serversfile === '/var/run/netui-adguard.servers');
    return { ...s, installed, routed, state: routed ? (s.running ? 'active' : 'fallback') : 'off' };
  }
  if (!installed) return { error: 'AdGuard Home is not installed' };
  if (method === 'setup') {
    if (s.configured) return { error: 'AdGuard Home is already set up' };
    Object.assign(s, { configured: true, running: true, enabled: true, dns: '127.0.0.1:3053', users: [{ name: String(args.username), netui: true }] });
    return { result: true };
  }
  if (method === 'service') {
    s.running = s.enabled = !!args.on;
    return { result: true };
  }
  if (method === 'import') {
    s.users = s.users.map((u) => (u.name === args.username ? { ...u, netui: true } : u));
    return { result: true };
  }
  return undefined;
};
