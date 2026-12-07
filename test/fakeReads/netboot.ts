// netui.netboot for component tests; unseeded routers do not have it.

import type { FakeReadHandler, FakeRouter } from '../fakeRouter';
import type { NetbootStatus } from '../../src/api/netboot';

const states = new WeakMap<FakeRouter, NetbootStatus>();

export function seedNetboot(r: FakeRouter, files = ['netboot.xyz.kpxe', 'netboot.xyz.efi', 'netboot.xyz-arm64.efi']): void {
  states.set(r, { dir: '/usr/share/netui/netboot', files, downloading: false, error: null });
}

export const handle: FakeReadHandler = (object, method, _args, router) => {
  if (object !== 'netui.netboot') return undefined;
  const s = states.get(router);
  if (!s) return undefined;
  if (method === 'status') return structuredClone(s);
  // The download finishes at once here.
  if (method === 'download') {
    s.files = ['netboot.xyz.kpxe', 'netboot.xyz.efi', 'netboot.xyz-arm64.efi'];
    return { result: true };
  }
  if (method === 'remove') {
    s.files = [];
    return { result: true };
  }
  return undefined;
};
