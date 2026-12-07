// Network boot (PXE) into netboot.xyz for LAN computers.
//
// dnsmasq serves the loaders over TFTP and hands each PXE client the one for
// its CPU (DHCP option 93, client-arch): named sections, so they are easy to
// find and remove.
//
//   @dnsmasq[0]       enable_tftp 1, tftp_root <dir>
//   netui_pxe_<arch>  match: networkid netui_<kind>, match option:client-arch,<n>
//   netui_boot_<kind> boot:  networkid netui_<kind>, filename <loader>
//
// The loaders then fetch netboot.xyz's menu from the internet.

import type { UciConfig } from '../api/types';
import { bool, diffSection, sectionsOfType, str, type UciOp } from '../api/uci';

/** Loader per kind of client, and the client-arch values that mean it. */
export const LOADERS = [
  { kind: 'bios', file: 'netboot.xyz.kpxe', arches: [0], label: 'BIOS (legacy)' },
  { kind: 'efi64', file: 'netboot.xyz.efi', arches: [7, 9], label: 'UEFI' },
  { kind: 'arm64', file: 'netboot.xyz-arm64.efi', arches: [11], label: 'UEFI on ARM' },
] as const;

const OURS = /^netui_(pxe|boot)_/;

export interface Netboot {
  on: boolean;
  /** TFTP is on for another folder: turning this on would take it over. */
  otherTftp?: string;
  dnsmasq?: string;
}

export function readNetboot(dhcp: UciConfig, dir: string): Netboot {
  const d = sectionsOfType(dhcp, 'dnsmasq')[0];
  const tftp = !!d && bool(d.enable_tftp, false);
  const root = str(d?.tftp_root);
  const boots = sectionsOfType(dhcp, 'boot').some((s) => s['.name'].startsWith('netui_boot_'));
  return {
    on: tftp && root === dir && boots,
    otherTftp: tftp && root && root !== dir ? root : undefined,
    dnsmasq: d?.['.name'],
  };
}

export function netbootOps(dhcp: UciConfig, on: boolean, dir: string, files: string[]): UciOp[] {
  const ops: UciOp[] = [];
  for (const s of Object.values(dhcp)) if (OURS.test(s['.name'])) ops.push({ op: 'delete', config: 'dhcp', section: s['.name'] });
  const d = sectionsOfType(dhcp, 'dnsmasq')[0];
  if (!d) return ops;
  if (!on) {
    if (str(d.tftp_root) === dir) ops.push(...diffSection('dhcp', d['.name'], d, { enable_tftp: '', tftp_root: '' }));
    return ops;
  }
  ops.push(...diffSection('dhcp', d['.name'], d, { enable_tftp: '1', tftp_root: dir }));
  for (const l of LOADERS) {
    if (!files.includes(l.file)) continue;
    for (const a of l.arches)
      ops.push({ op: 'add', config: 'dhcp', type: 'match', name: `netui_pxe_${l.kind}${l.arches.length > 1 ? `_${a}` : ''}`, values: { networkid: `netui_${l.kind}`, match: `option:client-arch,${a}` } });
    ops.push({ op: 'add', config: 'dhcp', type: 'boot', name: `netui_boot_${l.kind}`, values: { networkid: `netui_${l.kind}`, filename: l.file } });
  }
  return ops;
}
