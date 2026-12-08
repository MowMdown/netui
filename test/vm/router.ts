// The VM tests' hands on the router (test/vm/run.sh sets the environment):
// root over ssh for looking at what OpenWrt did, rpcd as netui's own login
// for changing it the way the UI does, and the LAN device's network namespace
// for traffic through the router.

import { execFileSync } from 'node:child_process';
import type { UciConfig } from '../../src/api/types';
import type { UciOp } from '../../src/api/uci';

export const VM = process.env.NETUI_VM ?? '192.168.1.1';
export const RELEASE = process.env.NETUI_VM_RELEASE ?? '';
export const SERVER_PUB = process.env.NETUI_VM_SERVER_PUB ?? '';
export const ROUTER_KEY = process.env.NETUI_VM_ROUTER_KEY ?? '';
const PASSWORD = process.env.NETUI_VM_PASSWORD ?? '';

/** Root on the router. Throws on a non-zero exit unless `ok` says otherwise. */
export function ssh(cmd: string, ok = false): string {
  try {
    return execFileSync(
      'ssh',
      ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'BatchMode=yes', `root@${VM}`, cmd],
      { encoding: 'utf8', timeout: 180_000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (e) {
    if (ok) return (e as { stdout?: string }).stdout ?? '';
    throw e;
  }
}

/** A request from the LAN device; the answer (echo.py: the address it came from), or '' if it failed. */
export function fromLan(url: string, extra: string[] = []): string {
  try {
    return execFileSync('ip', ['netns', 'exec', 'lan', 'curl', '-s', '-m', '6', ...extra, url], {
      encoding: 'utf8',
      timeout: 20_000,
    }).trim();
  } catch {
    return '';
  }
}

let sid = '';

async function rpc(session: string, object: string, method: string, args: object): Promise<unknown> {
  const r = await fetch(`http://${VM}/ubus`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [session, object, method, args] }),
  });
  const j = (await r.json()) as { result?: [number, unknown]; error?: { code: number; message: string } };
  if (j.error) throw new Error(`${object}.${method}: ${j.error.code} ${j.error.message}`);
  const [status, data] = j.result!;
  if (status !== 0) throw new Error(`${object}.${method}: status ${status}`);
  return data;
}

/** Sign in as netui's login (its ACL, not root's). */
export async function login(): Promise<void> {
  const d = (await rpc('0'.repeat(32), 'session', 'login', { username: 'netui', password: PASSWORD })) as {
    ubus_rpc_session: string;
  };
  sid = d.ubus_rpc_session;
}

export const call = <T = unknown>(object: string, method: string, args: object = {}) =>
  rpc(sid, object, method, args) as Promise<T>;

export async function config(pkg: string): Promise<UciConfig> {
  return (await call<{ values: UciConfig }>('uci', 'get', { config: pkg })).values;
}

/** netui's changes, staged as api/uci.ts stage() does, then applied with rollback and confirmed. */
export async function apply(ops: UciOp[]): Promise<void> {
  for (const o of ops) {
    if (o.op === 'set' && Object.keys(o.values).length)
      await call('uci', 'set', { config: o.config, section: o.section, values: o.values });
    else if (o.op === 'unset' && o.options.length)
      await call('uci', 'delete', { config: o.config, section: o.section, options: o.options });
    else if (o.op === 'add')
      await call('uci', 'add', { config: o.config, type: o.type, ...(o.name ? { name: o.name } : {}), values: o.values });
    else if (o.op === 'delete') await call('uci', 'delete', { config: o.config, section: o.section });
  }
  await call('uci', 'apply', { rollback: true, timeout: 30 });
  await sleep(3000);
  await call('uci', 'confirm');
  // netifd and the firewall settle after the confirm.
  await sleep(5000);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until `fn` returns something truthy, or give up after `ms`. */
export async function until<T>(fn: () => T | Promise<T>, ms = 60_000, step = 2000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(step);
  }
}

/**
 * An add-on through netui's own job (netui.packages), waited for. Tried again
 * once when a download failed: QEMU's user network drops the odd one.
 */
export async function installAddon(addon: string): Promise<{ exit: number | null; log: string }> {
  const job = await installOnce(addon);
  if (job.exit === 0 || !/Failed to download|wget returned|fetch|could not download/i.test(job.log)) return job;
  return installOnce(addon);
}

async function installOnce(addon: string): Promise<{ exit: number | null; log: string }> {
  const r = await call<{ error?: string }>('netui.packages', 'install', { addon });
  if (r?.error) throw new Error(r.error);
  const done = await until(async () => {
    const s = await call<{ job: { running: boolean; exit: number | null; log: string } | null }>('netui.packages', 'status');
    return s.job && !s.job.running && s.job.exit !== null ? s.job : null;
  }, 300_000, 3000);
  return done ?? { exit: null, log: 'timed out' };
}

/** WireGuard through netui's add-on, once, and netifd restarted so it knows the new protocol. */
export async function ensureWireguard(): Promise<void> {
  if (ssh('ubus list luci.wireguard 2>/dev/null', true).trim()) return;
  const job = await installAddon('wireguard');
  if (job.exit !== 0) throw new Error(`WireGuard did not install: ${job.log}`);
  ssh('/etc/init.d/network restart', true);
  await until(() => ssh('ubus call network.interface.lan status', true).includes('"up": true'), 60_000);
  await login();
}

/** KiB free where the router keeps its settings. */
export const freeKib = () => Number(ssh("df -k /overlay 2>/dev/null | awk 'NR==2{print $4}'").trim());
