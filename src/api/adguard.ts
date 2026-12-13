// AdGuard Home (netui.adguard, openwrt/fork/files/usr/share/rpcd/ucode/netui-adguard).
// An error (an older netui on the router, without the plugin) hides the card.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, read } from './ubus';

// Recorded in test/fixtures/ubus/flint2/netui.adguard.status.json.

export interface AdguardStatus {
  installed: boolean;
  /** Has a login: set up, by netui or by its own setup page. */
  configured: boolean;
  running: boolean;
  enabled: boolean;
  /** Its admin page's port. */
  web_port: number;
  /** Where it answers DNS ("0.0.0.0:3053"); null before setup. */
  dns: string | null;
  /** Set up for netui: DNS on port 3053, the router's DNS as its upstream. */
  ready: boolean;
  /** active: devices' DNS goes to it; fallback: it does not answer, devices use the router's DNS; off: not switched on. */
  state: 'active' | 'fallback' | 'off';
  /** Its logins, and whether netui has the same one (read-only). */
  users: { name: string; netui: boolean }[];
}

export const adguardKey = ['netui.adguard', 'status'] as const;

async function act(method: string, args: Record<string, unknown> = {}) {
  const r = await call<{ error?: string; warning?: string }>('netui.adguard', method, args);
  if (r?.error) throw new Error(r.error);
  return r?.warning;
}

export function useAdguard() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: adguardKey,
    queryFn: () => read<AdguardStatus>('netui.adguard', 'status'),
    retry: false,
    // While devices' DNS goes through it, follow the fallback as it happens.
    refetchInterval: (q) => (q.state.data && q.state.data.state !== 'off' ? 5_000 : false),
  });
  const after = <T,>(p: Promise<T>) =>
    p.finally(() => qc.invalidateQueries({ queryKey: adguardKey }));
  return {
    status,
    /** First-time setup; resolves to a warning when the netui login could not be added. */
    setup: (username: string, password: string) =>
      after(act('setup', { username, password }).finally(() => qc.invalidateQueries({ queryKey: ['netui.users'] }))),
    service: (on: boolean) => after(act('service', { on })),
    adopt: () => after(act('adopt')),
    importUser: (username: string) =>
      after(act('import', { username }).finally(() => qc.invalidateQueries({ queryKey: ['netui.users'] }))),
  };
}
