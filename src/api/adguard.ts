// netui.adguard: AdGuard Home on the router (openwrt/files/usr/share/rpcd/ucode/netui-adguard).
// An error (an older netui on the router) hides the AdGuard card.

import { useQuery } from '@tanstack/react-query';
import { call, read } from './ubus';

export interface AdGuardStatus {
  installed: boolean;
  running: boolean;
  /** Its config file, and the ports read from it (null when not found). */
  config?: string | null;
  web_port?: number | null;
  dns_port?: number | null;
  /** Set up with AdGuard's own wizard (null without the script). */
  setup?: { configured: boolean; setting_up: boolean; enabled?: boolean; router_dns_port: number } | null;
}

export const adguardKey = ['netui.adguard', 'status'] as const;

export function useAdGuard() {
  return useQuery({
    queryKey: adguardKey,
    queryFn: () => read<AdGuardStatus>('netui.adguard', 'status'),
    refetchInterval: (q) => (q.state.data?.setup?.setting_up ? 3_000 : 30_000),
    retry: false,
  });
}

async function act(method: 'setup' | 'revert' | 'on' | 'off'): Promise<void> {
  const r = await call<{ error?: string }>('netui.adguard', method);
  if (r?.error) throw new Error(r.error);
}

/** Move the router's DNS to 3053 and start AdGuard's wizard; the router finishes when the wizard is done. */
export const adguardSetup = () => act('setup');
/** Give up on the wizard: the router's DNS back on 53. */
export const adguardRevert = () => act('revert');
/** Turn AdGuard Home on or off; off gives DNS back to the router. */
export const adguardSwitch = (on: boolean) => act(on ? 'on' : 'off');

/** AdGuard Home's statistics, fetched by the router with a sign-in given once. */
export interface AdGuardStats {
  connected: boolean;
  error?: string;
  /** The period the numbers cover. */
  hours?: number;
  queries?: number;
  blocked?: number;
  avg_ms?: number;
  top_blocked?: [string, number][];
  top_clients?: [string, number][];
}

export const adguardStatsKey = ['netui.adguard', 'stats'] as const;

export function useAdGuardStats(enabled: boolean) {
  return useQuery({
    queryKey: adguardStatsKey,
    queryFn: () => read<AdGuardStats>('netui.adguard', 'stats'),
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
}

export async function adguardConnect(username: string, password: string): Promise<void> {
  const r = await call<{ error?: string }>('netui.adguard', 'connect', { username, password }, { timeoutMs: 15_000 });
  if (r?.error) throw new Error(r.error);
}

export async function adguardDisconnect(): Promise<void> {
  await call('netui.adguard', 'disconnect');
}

