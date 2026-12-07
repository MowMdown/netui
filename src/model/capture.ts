// Turns tcpdump's one-line summaries (-nn, --print) into table rows, the way
// Wireshark's packet list shows them. Lines it cannot split stay whole in info.

export type CaptureProto = 'TCP' | 'UDP' | 'DNS' | 'DHCP' | 'NTP' | 'mDNS' | 'ICMP' | 'ICMPv6' | 'ARP' | 'IPv6' | 'IP' | 'Other';

export interface CaptureRow {
  time: string;
  /** With "any": the interface and direction tcpdump names. */
  iface?: string;
  direction?: string;
  source: string;
  destination: string;
  proto: CaptureProto;
  length?: number;
  info: string;
}

const HEAD = /^(\d{2}:\d{2}:\d{2}\.\d+)\s+(?:(\S+)\s+(In|Out|B|M|P)\s+)?(.*)$/;

/** "10.0.0.5.443" → 10.0.0.5:443; "fe80::1.546" → [fe80::1]:546. */
export function endpoint(s: string): { host: string; port?: string } {
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\.(\w+))?$/.exec(s);
  if (v4) return { host: v4[1]!, port: v4[2] };
  const v6 = /^([0-9a-fA-F:]*:[0-9a-fA-F:]*)(?:\.(\w+))?$/.exec(s);
  if (v6) return { host: v6[1]!, port: v6[2] };
  return { host: s };
}

const show = (e: { host: string; port?: string }) =>
  e.port == null ? e.host : e.host.includes(':') ? `[${e.host}]:${e.port}` : `${e.host}:${e.port}`;

const PORTS: Record<string, CaptureProto> = { '53': 'DNS', '67': 'DHCP', '68': 'DHCP', '546': 'DHCP', '547': 'DHCP', '123': 'NTP', '5353': 'mDNS' };

function protoOf(family: string, rest: string, ports: (string | undefined)[]): CaptureProto {
  if (rest.startsWith('ICMP6') || rest.includes(' ICMP6,')) return 'ICMPv6';
  if (rest.startsWith('ICMP')) return 'ICMP';
  for (const p of ports) if (p && PORTS[p]) return PORTS[p];
  if (rest.startsWith('Flags [')) return 'TCP';
  if (/\bUDP,/.test(rest)) return 'UDP';
  return family === 'IP6' ? 'IPv6' : 'IP';
}

export function parseLine(line: string): CaptureRow {
  const h = HEAD.exec(line);
  if (!h) return { time: '', source: '', destination: '', proto: 'Other', info: line };
  const [, time = '', iface, direction, body = ''] = h;
  const len = /length (\d+)\s*$/.exec(body) ?? /length (\d+)/.exec(body);
  const base = { time, iface, direction, length: len ? Number(len[1]) : undefined };

  if (body.startsWith('ARP,')) {
    const who = /who-has (\S+?)(?:,)? tell (\S+?),/.exec(body);
    const at = /Reply (\S+) is-at/.exec(body);
    return {
      ...base,
      source: who?.[2] ?? at?.[1] ?? '',
      destination: who ? 'broadcast' : '',
      proto: 'ARP',
      info: body.slice(5).trim(),
    };
  }

  const ip = /^(IP6?) (\S+) > (\S+):(?:\s+(.*))?$/.exec(body);
  if (ip) {
    const [, family = '', s = '', d = '', rest = ''] = ip;
    const src = endpoint(s);
    const dst = endpoint(d);
    return {
      ...base,
      source: show(src),
      destination: show(dst),
      proto: protoOf(family, rest, [src.port, dst.port]),
      info: rest,
    };
  }
  return { ...base, source: '', destination: '', proto: 'Other', info: body };
}

/** Adds "not netui": leaves out web traffic to and from the router's own addresses. */
export function hideSelf(filter: string, addresses: string[]): string {
  const f = filter.trim();
  if (!addresses.length) return f;
  const hosts = addresses.map((a) => `host ${a}`).join(' or ');
  const self = `not ((${hosts}) and (tcp port 80 or tcp port 443))`;
  return f ? `(${f}) and ${self}` : self;
}

/** Only packets to or from one device: any of its addresses. */
export function deviceFilter(filter: string, addresses: string[]): string {
  const f = filter.trim();
  if (!addresses.length) return f;
  const hosts = `(${addresses.map((a) => `host ${a}`).join(' or ')})`;
  return f ? `${hosts} and (${f})` : hosts;
}
