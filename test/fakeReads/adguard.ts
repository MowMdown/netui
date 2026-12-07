// netui.adguard for component tests; unseeded routers do not have it.

import type { FakeReadHandler, FakeRouter } from '../fakeRouter';
import type { AdGuardStatus } from '../../src/api/adguard';

const states = new WeakMap<FakeRouter, AdGuardStatus>();
/** The sign-in AdGuard Home accepts, and whether the router has one saved. */
const logins = new WeakMap<FakeRouter, { user: string; pass: string; saved: boolean }>();

export const SAMPLE_STATS = {
  hours: 24,
  queries: 12_345,
  blocked: 1_234,
  avg_ms: 12,
  top_blocked: [['ads.example', 300], ['tracker.example', 120]] as [string, number][],
  top_clients: [['10.0.1.5', 4_000]] as [string, number][],
};

export function seedAdGuardLogin(r: FakeRouter, user = 'admin', pass = 'secret pw', saved = false): void {
  logins.set(r, { user, pass, saved });
}

export function seedAdGuard(r: FakeRouter, s: Partial<AdGuardStatus> = {}): void {
  states.set(r, { installed: true, running: true, config: '/etc/adguardhome.yaml', web_port: 3000, dns_port: 53, ...s });
}

export const handle: FakeReadHandler = (object, method, args, router) => {
  if (object !== 'netui.adguard') return undefined;
  const s = states.get(router);
  if (!s) return undefined;
  if (method === 'status') return structuredClone(s);
  const l = logins.get(router);
  if (method === 'stats') return l?.saved ? { connected: true, ...structuredClone(SAMPLE_STATS) } : { connected: false };
  if (method === 'connect') {
    const a = args as { username: string; password: string };
    if (!l || a.username !== l.user || a.password !== l.pass) return { error: 'AdGuard Home did not accept that user name and password.' };
    l.saved = true;
    return { result: true };
  }
  if (method === 'disconnect') {
    if (l) l.saved = false;
    return { result: true };
  }
  if (method === 'setup' && s.setup) {
    s.setup = { ...s.setup, setting_up: true, router_dns_port: 3053 };
    return { result: true };
  }
  if ((method === 'on' || method === 'off') && s.setup) {
    const on = method === 'on';
    s.setup = { ...s.setup, enabled: on, router_dns_port: on ? 3053 : 53 };
    s.running = on;
    return { result: true };
  }
  if (method === 'revert' && s.setup) {
    s.setup = { ...s.setup, setting_up: false, router_dns_port: 53 };
    return { result: true };
  }
  return undefined;
};
