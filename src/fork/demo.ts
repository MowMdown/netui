// The demo router's answers for the fork's rpcd calls (demo/router.ts spreads
// them into its table and WRITES).
import type { AddonKey } from '../api/types';

type Handler = (args: Record<string, unknown>) => unknown;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export const FORK_WRITES = [
  'netui.packages.update',
  'netui.adguard.setup',
  'netui.adguard.service',
  'netui.adguard.adopt',
  'netui.adguard.import',
];

type Adguard = { configured: boolean; running: boolean; enabled: boolean; users: string[] };
/** AdGuard Home (netui.adguard) per demo router: set up from its card, on 127.0.0.1:3053. */
const states = new WeakMap<object, Adguard>();

/**
 * `installed` is the demo router's add-on state (one object per router, read
 * live); the router builds its table on every call, so state lives here.
 */
export function forkDemoCalls(installed: Record<AddonKey, boolean>): Record<string, Handler> {
  let adguard = states.get(installed);
  if (!adguard) states.set(installed, (adguard = { configured: false, running: false, enabled: false, users: [] }));
  const a0 = adguard;
  const status = () => {
    const a = a0;
    const on = installed.adguard;
    return {
      installed: on,
      configured: on && a.configured,
      running: on && a.running,
      enabled: on && a.enabled,
      web_port: 3000,
      dns: a.configured ? '0.0.0.0:3053' : null,
      ready: true,
      state: a.enabled ? (a.running ? 'active' : 'fallback') : 'off',
      users: a.users.map((name) => ({ name, netui: true })),
    };
  };
  return {
    'netui.packages.update': () => ({ error: 'The demo router cannot install updates.' }),
    'netui.adguard.status': status,
    'netui.adguard.setup': (a) => {
      if (!installed.adguard) return { error: 'AdGuard Home is not installed' };
      if (a0.configured) return { error: 'AdGuard Home is already set up' };
      const name = str(a.username) ?? '';
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) return { error: 'Use lowercase letters, digits and _, starting with a letter.' };
      if ((str(a.password) ?? '').length < 8) return { error: 'Use a password of 8 to 128 characters, without line breaks or tabs.' };
      Object.assign(a0, { configured: true, running: true, enabled: true, users: [name] });
      return { result: true };
    },
    'netui.adguard.service': (a) => {
      a0.running = a0.enabled = !!a.on;
      return { result: true };
    },
    'netui.adguard.adopt': () => ({ result: true }),
    'netui.adguard.import': () => ({ result: true }),
  };
}
