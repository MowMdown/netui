// AdGuard Home (netui.adguard, openwrt/files/usr/share/rpcd/ucode/netui-adguard).
// An error (an older netui on the router, without the plugin) hides the card.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdguardStatus } from './types';
import { call, read } from './ubus';

export type { AdguardStatus };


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
    refetchInterval: (q) => (q.state.data && q.state.data.state !== 'off' ? 10_000 : false),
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
