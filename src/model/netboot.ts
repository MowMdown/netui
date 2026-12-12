// Network boot (PXE) from a self-hosted netboot.xyz (its Docker image, say,
// with your own ISOs). The router serves nothing: dnsmasq hands each PXE
// client the server's address and the loader for its CPU (DHCP option 93,
// client-arch), and the client fetches it from that server over TFTP, then
// gets the server's menu. Named sections, so they are easy to find and remove:
//
//   netui_pxe_<arch>  match: networkid netui_<kind>, match option:client-arch,<n>
//   netui_boot_<kind> boot:  networkid netui_<kind>, filename <loader>,
//                     servername, serveraddress <server> (servername too: the
//                     init script reads the address as the name otherwise)

import type { UciConfig } from '../api/types';
import { sectionsOfType, str, type UciOp } from '../api/uci';
import { isIPv4 } from '../lib/ip';

/** Loader per kind of client (netboot.xyz's names), and the client-arch values that mean it. */
export const LOADERS = [
  { kind: 'bios', file: 'netboot.xyz.kpxe', arches: [0], label: 'BIOS (legacy)' },
  { kind: 'efi64', file: 'netboot.xyz.efi', arches: [7, 9], label: 'UEFI' },
  { kind: 'arm64', file: 'netboot.xyz-arm64.efi', arches: [11], label: 'UEFI on ARM' },
] as const;

const OURS = /^netui_(pxe|boot)_/;

export interface Netboot {
  on: boolean;
  server?: string;
}

export function readNetboot(dhcp: UciConfig): Netboot {
  const server = sectionsOfType(dhcp, 'boot')
    .filter((s) => s['.name'].startsWith('netui_boot_'))
    .map((s) => str(s.serveraddress))
    .find(Boolean);
  return server ? { on: true, server } : { on: false };
}

export function netbootOps(dhcp: UciConfig, on: boolean, server: string): UciOp[] {
  const ops: UciOp[] = Object.values(dhcp)
    .filter((s) => OURS.test(s['.name']))
    .map((s): UciOp => ({ op: 'delete', config: 'dhcp', section: s['.name'] }));
  if (!on) return ops;
  for (const l of LOADERS) {
    for (const a of l.arches)
      ops.push({
        op: 'add',
        config: 'dhcp',
        type: 'match',
        name: `netui_pxe_${l.kind}${l.arches.length > 1 ? `_${a}` : ''}`,
        values: { networkid: `netui_${l.kind}`, match: `option:client-arch,${a}` },
      });
    ops.push({
      op: 'add',
      config: 'dhcp',
      type: 'boot',
      name: `netui_boot_${l.kind}`,
      values: { networkid: `netui_${l.kind}`, filename: l.file, servername: 'netboot.xyz', serveraddress: server },
    });
  }
  return ops;
}

export function validateServer(v: string): string | undefined {
  return isIPv4(v) ? undefined : 'Enter the server’s IPv4 address, e.g. 10.0.0.20.';
}
