// What a change does to the device netui runs on. The apply flow confirms a
// change only if this browser can still reach the router afterwards, inside the
// rollback window. Some changes cut it off in a way it does not recover from by
// itself within 30 seconds:
//
//   - a network moved to another subnet: a wired device keeps its old address
//     until its lease runs out (no link change, so no new DHCP request);
//   - a new WiFi name, password or security mode: a device cannot rejoin with
//     the old ones;
//   - a 5 GHz radio restarting on a channel that needs a radar check (DFS):
//     off the air for 60-70 s (measured on the DL-WRX36), longer than the window.
//
// Those get a longer window and tell the user what to do. Changes that take the
// device's connection away for good (its WiFi switched off) are only warned
// about: the router undoing them is the safety net working.
//
// netui cannot tell which network or WiFi the browser is on (rpcd is not told
// the caller's address), so every hint is conditional: "if this device ...".
// Hints read the same before and during the apply (no "now"): the review says
// they are for after applying, the running dialog that they are for now.

import type { UciChange, UciConfig, UciSection } from '../api/types';
import { APPLY_TIMEOUT_S, bool, list, sectionsOfType, str, type UciOp } from '../api/uci';
import { RADAR_TIMEOUT_S, RECONNECT_TIMEOUT_S } from '../api/apply';
import { inSubnet, isHostName, networkAddress } from '../lib/ip';
import { networkLabel, readAddress } from './network';
import { needsRadarCheck } from './radio';
import { BAND_LABEL, radioBand, securityOf } from './wifi';

// Loaded on demand by the apply flow (api/useApply.ts), outside the initial bundle.

export interface Impact {
  /** What to do so this device reaches the router again; shown before and while applying. */
  reconnect: string[];
  /** Ways this device may lose the router for good; the router then undoes the change. */
  cutoff: string[];
  /** Rollback window the change needs, when longer than the default. */
  timeoutS?: number;
  /** This page's address (the router's on that network) after the change, when it moves. */
  newAddress?: string;
}

/** The current config with `ops` applied, as rpcd stages them. New sections get placeholder names. */
export function withOps(config: UciConfig, pkg: string, ops: UciOp[]): UciConfig {
  const out: UciConfig = Object.fromEntries(Object.entries(config).map(([k, s]) => [k, { ...s }]));
  let index = Object.keys(out).length;
  ops.forEach((o, i) => {
    if (o.config !== pkg) return;
    if (o.op === 'add') {
      const name = o.name ?? `$new${i}`;
      out[name] = { '.anonymous': !o.name, '.index': index++, '.name': name, '.type': o.type, ...o.values };
    } else if (o.op === 'delete') {
      delete out[o.section];
    } else if (o.op === 'set') {
      if (out[o.section]) Object.assign(out[o.section]!, o.values);
    } else if (out[o.section]) {
      for (const opt of o.options) delete out[o.section]![opt];
    }
  });
  return out;
}

/**
 * The config with rpcd's staged changes (`uci changes`) applied: for changes
 * left staged in the session (an interrupted apply, a rollback), which come
 * without the ops that made them. Renames and reordering are ignored.
 */
export function withChanges(config: UciConfig, changes: UciChange[]): UciConfig {
  const out: UciConfig = Object.fromEntries(Object.entries(config).map(([k, s]) => [k, { ...s }]));
  let index = Object.keys(out).length;
  const create = (name: string, type: string) => {
    out[name] = { '.anonymous': false, '.index': index++, '.name': name, '.type': type };
  };
  for (const [op, section, a, b] of changes) {
    const s = out[section];
    if (op === 'add' && a !== undefined) create(section, a);
    else if (op === 'set' && a !== undefined && b === undefined) create(section, a);
    else if (op === 'set' && s && a !== undefined) s[a] = b ?? '';
    else if (op === 'list-add' && s && a !== undefined) {
      const cur = s[a];
      s[a] = [...(Array.isArray(cur) ? cur : typeof cur === 'string' ? [cur] : []), b ?? ''];
    } else if (op === 'remove' && a === undefined) delete out[section];
    else if (op === 'remove' && s && a !== undefined) delete s[a];
  }
  return out;
}

const quote = (s: string) => `“${s}”`;

// ---------------------------------------------------------------------------
// Networks

function subnetHints(before: UciConfig, after: UciConfig, host: string): string[] {
  const out: string[] = [];
  for (const s of sectionsOfType(before, 'interface')) {
    const id = s['.name'];
    const next = after[id];
    if (str(s.proto) !== 'static' || !next || str(next.proto) !== 'static') continue;
    const a = readAddress(s);
    const b = readAddress(next);
    if (!a.address || a.prefix === undefined || !b.address || b.prefix === undefined) continue;
    // Still inside the new subnet: every device on it can reach the new address.
    const covered = b.prefix <= a.prefix && inSubnet(a.address, b.address, b.prefix);
    if (covered) continue;
    // Only matters if this page may be on that network: opened at its address, or by name.
    const here = host === a.address;
    if (!here && !isHostName(host)) continue;
    const moved = b.address !== a.address && here;
    out.push(
      `Devices on ${networkLabel(id)} need an address in ${networkAddress(b.address, b.prefix)}/${b.prefix}. ` +
        `If this device is one of them, it gets one when it reconnects: unplug its cable and plug it back in, or turn its WiFi off and on.` +
        (moved ? ` netui then continues at ${b.address}.` : ''),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// WiFi

/** An access-point section that is broadcasting: enabled, on an enabled radio. */
function onAir(s: UciSection | undefined, cfg: UciConfig): boolean {
  if (!s || (str(s.mode) ?? 'ap') !== 'ap' || bool(s.disabled, false)) return false;
  const radio = cfg[str(s.device) ?? ''];
  return !!radio && !bool(radio.disabled, false);
}

const secured = (s: UciSection) => !['none', 'owe'].includes(securityOf(str(s.encryption) ?? 'none'));

function wifiHints(before: UciConfig, after: UciConfig): Pick<Impact, 'reconnect' | 'cutoff'> {
  const reconnect: string[] = [];
  const cutoff: string[] = [];
  // One WiFi per SSID across bands, as the WiFi page shows it.
  const groups = new Map<string, UciSection[]>();
  for (const s of sectionsOfType(before, 'wifi-iface')) {
    if (!onAir(s, before)) continue;
    const ssid = str(s.ssid) ?? '';
    groups.set(ssid, [...(groups.get(ssid) ?? []), s]);
  }
  for (const [ssid, members] of groups) {
    const kept = members.filter((m) => onAir(after[m['.name']], after));
    if (!kept.length) {
      cutoff.push(
        `${quote(ssid)} goes off the air. If this device is connected to it, it loses the router, and the router undoes the change when the safety timer runs out: make this change over a cable or another WiFi.`,
      );
      continue;
    }
    const pairs = kept.map((m) => [m, after[m['.name']]!] as const);
    const changed = (f: (s: UciSection) => unknown) => pairs.find(([a, b]) => f(a) !== f(b));
    const renamed = changed((s) => str(s.ssid) ?? '');
    const rekeyed = changed((s) => (secured(s) ? (str(s.key) ?? '') : ''));
    const resecured = changed((s) => securityOf(str(s.encryption) ?? 'none'));
    const hidden = pairs.find(([a, b]) => !bool(a.hidden, false) && bool(b.hidden, false));
    const moved = changed((s) => list(s.network).join(' '));
    const name = renamed ? (str(renamed[1].ssid) ?? '') : ssid;
    const withKey = rekeyed && secured(rekeyed[1]) ? ' with the new password' : '';
    if (renamed || rekeyed) {
      reconnect.push(
        `If this device is connected to ${quote(ssid)}, it drops off: join ${quote(name)}${renamed ? '' : ' again'}${withKey}.`,
      );
    } else if (resecured) {
      reconnect.push(`If this device is connected to ${quote(ssid)} and does not reconnect by itself, join it again.`);
    } else if (hidden) {
      reconnect.push(`If this device is connected to ${quote(ssid)} and does not reconnect by itself, join it again by typing its name.`);
    }
    if (moved) {
      const net = list(moved[1].network)[0];
      reconnect.push(
        `Devices on ${quote(name)} move to the ${net ? networkLabel(net) : 'other'} network and get a new address. ` +
          `If this device is one of them and does not reconnect by itself, turn its WiFi off and on.`,
      );
    }
  }
  return { reconnect, cutoff };
}

/** Weather radar channels (5600-5650 MHz): a 10 minute check in some countries. */
const weather = (channel: string) => ['120', '124', '128'].includes(channel);

/**
 * A radio's options that make it restart (and run its radar check again).
 * Transmit power is applied live; changing a network on the radio (name,
 * password) reloads only that network. Both checked on the DL-WRX36 on
 * channel 52: the radio kept broadcasting.
 */
const restartKey = (s: UciSection) =>
  JSON.stringify(
    Object.entries(s)
      .filter(([k]) => !k.startsWith('.') && k !== 'txpower')
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/** A radio's WiFi uplink (client) sections, as restart keys; standby is applied live. */
const uplinks = (cfg: UciConfig, radio: string) =>
  sectionsOfType(cfg, 'wifi-iface')
    .filter((s) => str(s.device) === radio && str(s.mode) === 'sta' && !bool(s.disabled, false))
    .map((s) => restartKey(Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'netui_standby')) as UciSection))
    .join('|');

/**
 * Radios that restart on a channel needing a radar check. A 5 GHz radio that
 * also joins a network (a WiFi uplink, e.g. WAN2) runs on that network's
 * channel, not its own: it may need one whatever channel is set (on a Flint 2,
 * set to 157 behind an uplink on 116, the WiFi came back after about 75 s).
 */
function radarHints(before: UciConfig, after: UciConfig): string[] {
  const out: string[] = [];
  for (const r of sectionsOfType(after, 'wifi-device')) {
    const name = r['.name'];
    const old = before[name];
    const uplink = uplinks(after, name);
    if (bool(r.disabled, false) || (old && restartKey(old) === restartKey(r) && uplinks(before, name) === uplink)) continue;
    if (!sectionsOfType(after, 'wifi-iface').some((s) => str(s.device) === name && onAir(s, after))) continue;
    const channel = str(r.channel) ?? 'auto';
    const follows = !!uplink && radioBand(r) === '5g';
    const radar = follows ? 'uplink' : needsRadarCheck(radioBand(r), channel, str(r.htmode));
    if (!radar) continue;
    const band = BAND_LABEL[radioBand(r)!];
    out.push(
      (radar === 'uplink'
        ? `The ${band} radio follows the channel of the network it joins for internet, which may need a radar check`
        : radar === 'maybe'
          ? `The ${band} radio picks its channel by itself and may choose one that needs a radar check`
          : `Channel ${channel} needs a radar check`) +
        `: the ${band} WiFi stays off the air for about a minute${weather(channel) ? ' (up to 10 minutes in some countries)' : ''}. ` +
        `If this device uses it, it reconnects afterwards; netui waits up to ${RADAR_TIMEOUT_S / 60} minutes to confirm.`,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------

type Pair = { network?: UciConfig; wireless?: UciConfig };

/** Where the address this page was opened at goes, if a change moves it. */
function movedFrom(before: UciConfig, after: UciConfig, host: string): string | undefined {
  for (const s of sectionsOfType(before, 'interface')) {
    const a = readAddress(s).address;
    const next = after[s['.name']];
    const b = next && readAddress(next).address;
    if (a === host && b && b !== a) return b;
  }
  return undefined;
}

function impactBetween(before: Pair, after: Pair, host: string, timeoutS: number): Impact {
  const impact: Impact = { reconnect: [], cutoff: [] };
  let need = 0;
  if (before.network && after.network) {
    const moved = movedFrom(before.network, after.network, host);
    if (moved) impact.newAddress = moved;
    const hints = subnetHints(before.network, after.network, host);
    impact.reconnect.push(...hints);
    if (hints.length) need = RECONNECT_TIMEOUT_S;
  }
  if (before.wireless && after.wireless) {
    const radar = radarHints(before.wireless, after.wireless);
    const wifi = wifiHints(before.wireless, after.wireless);
    impact.reconnect.push(...radar, ...wifi.reconnect);
    impact.cutoff.push(...wifi.cutoff);
    if (wifi.reconnect.length) need = Math.max(need, RECONNECT_TIMEOUT_S);
    if (radar.length) need = RADAR_TIMEOUT_S;
  }
  if (need > timeoutS) impact.timeoutS = need;
  return impact;
}

/**
 * What `ops` do to this device's connection. `configs` holds the current
 * network and wireless packages (whichever the ops touch); `host` is
 * location.hostname. `timeoutS` is the window the change would otherwise get.
 */
export function applyImpact(ops: UciOp[], configs: Pair, host: string, timeoutS = APPLY_TIMEOUT_S): Impact {
  const touches = (pkg: string) => ops.some((o) => o.config === pkg);
  const before: Pair = {
    ...(configs.network && touches('network') ? { network: configs.network } : {}),
    ...(configs.wireless && touches('wireless') ? { wireless: configs.wireless } : {}),
  };
  const after: Pair = {
    ...(before.network ? { network: withOps(before.network, 'network', ops) } : {}),
    ...(before.wireless ? { wireless: withOps(before.wireless, 'wireless', ops) } : {}),
  };
  return impactBetween(before, after, host, timeoutS);
}

/** The same for changes already staged, against the committed configs (netui.config: secrets masked alike on both sides). */
export function changesImpact(
  committed: Pair,
  changes: Record<string, UciChange[]>,
  host: string,
  timeoutS = APPLY_TIMEOUT_S,
): Impact {
  const after: Pair = {};
  if (committed.network && changes.network?.length) after.network = withChanges(committed.network, changes.network);
  if (committed.wireless && changes.wireless?.length) after.wireless = withChanges(committed.wireless, changes.wireless);
  return impactBetween(committed, after, host, timeoutS);
}
