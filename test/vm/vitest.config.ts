// The scenario tests against an OpenWrt VM (scripts/test-vm.sh runs them in
// its container; the router is at $NETUI_VM). Not part of `npm test`.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The checkout is mounted read-only in the container.
  cacheDir: '/tmp/netui-vm-vite',
  test: {
    include: ['test/vm/**/*.test.ts'],
    environment: 'node',
    testTimeout: 240_000,
    hookTimeout: 300_000,
    // One router: one test at a time, in file order.
    fileParallelism: false,
  },
});
