// netui.capture: tcpdump on the router, saved as a .pcap. The
// status polls while a capture runs; the file downloads through cgi-io.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, cgiDownload, read } from './ubus';
import { DeviceError } from './devices';
import type { CaptureStatus } from './types';

export const captureKey = ['netui.capture', 'status'] as const;
export const CAPTURE_PATH = '/tmp/netui-capture/capture.pcap';

export interface CaptureStart {
  interface: string;
  filter: string;
  seconds: number;
  max_mb: number;
  headers_only: boolean;
}

async function act(method: string, args?: object): Promise<void> {
  const r = await call<{ error?: string }>('netui.capture', method, args);
  if (r?.error) throw new DeviceError(r.error);
}

export const downloadCapture = () => cgiDownload(CAPTURE_PATH);

/** Undefined data with an error means the plugin is missing. */
export function useCapture() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: captureKey,
    queryFn: () => read<CaptureStatus>('netui.capture', 'status'),
    refetchInterval: (q) => (q.state.data?.running ? 1_500 : false),
    retry: false,
  });
  const run = (method: string, args?: object) => async () => {
    await act(method, args);
    await qc.invalidateQueries({ queryKey: captureKey });
  };
  return {
    status,
    start: (a: CaptureStart) => run('start', a)(),
    stop: run('stop'),
    clear: run('clear'),
  };
}
