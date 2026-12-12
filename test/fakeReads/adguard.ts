// netui.adguard for component tests: not set up until the card's setup, from
// the recorded status of a set-up AdGuard Home; installed as netui.packages
// says, switched on as its uci config says.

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
    const on = router.configs.adguardhome?.config?.netui_dns === '1';
    return { ...s, installed, state: on ? (s.running ? 'active' : 'fallback') : 'off' };
  }
  if (!installed) return { error: 'AdGuard Home is not installed' };
  if (method === 'setup') {
    if (s.configured) return { error: 'AdGuard Home is already set up' };
    Object.assign(s, { configured: true, running: true, enabled: true, dns: '0.0.0.0:3053', users: [{ name: String(args.username), netui: true }] });
    return { result: true };
  }
  if (method === 'service') {
    s.running = s.enabled = !!args.on;
    return { result: true };
  }
  if (method === 'adopt') {
    s.ready = true;
    return { result: true };
  }
  if (method === 'import') {
    s.users = s.users.map((u) => (u.name === args.username ? { ...u, netui: true } : u));
    return { result: true };
  }
  return undefined;
};
