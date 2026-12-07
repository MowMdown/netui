// netui.netboot: netboot.xyz's loaders on the router
// (openwrt/files/usr/share/rpcd/ucode/netui-netboot). The router downloads
// them once from netboot.xyz's GitHub release. An error (an older netui on the
// router) hides the Network Boot card.

import { useQuery } from '@tanstack/react-query';
import { call, read } from './ubus';

export interface NetbootStatus {
  dir: string;
  /** Loaders on the router. */
  files: string[];
  /** A download is running. */
  downloading: boolean;
  /** Why the last download failed. */
  error: string | null;
}

export const netbootKey = ['netui.netboot', 'status'] as const;

export const useNetboot = () =>
  useQuery({
    queryKey: netbootKey,
    queryFn: () => read<NetbootStatus>('netui.netboot', 'status'),
    retry: false,
    refetchInterval: (q) => (q.state.data?.downloading ? 1500 : false),
  });

async function act(method: 'download' | 'remove'): Promise<void> {
  const r = await call<{ error?: string }>('netui.netboot', method);
  if (r?.error) throw new Error(r.error);
}

export const netbootDownload = () => act('download');
export const netbootRemove = () => act('remove');
