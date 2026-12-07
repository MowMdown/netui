import { describe, expect, it } from 'vitest';
import { deviceFilter, endpoint, hideSelf, parseLine } from './capture';

describe('parseLine', () => {
  it('splits a TCP line', () => {
    const r = parseLine('12:00:01.123456 IP 10.0.0.5.51234 > 1.1.1.1.443: Flags [S], seq 1, win 64240, length 0');
    expect(r).toMatchObject({
      time: '12:00:01.123456',
      source: '10.0.0.5:51234',
      destination: '1.1.1.1:443',
      proto: 'TCP',
      length: 0,
    });
  });

  it('names DNS by port and keeps the query as info', () => {
    const r = parseLine('12:00:01.2 IP 10.0.0.5.40000 > 10.0.0.1.53: 4321+ A? openwrt.org. (29)');
    expect(r.proto).toBe('DNS');
    expect(r.info).toBe('4321+ A? openwrt.org. (29)');
  });

  it('reads UDP, ICMP and IPv6', () => {
    expect(parseLine('12:00:01.2 IP 10.0.0.5.4000 > 10.0.0.9.5000: UDP, length 32').proto).toBe('UDP');
    expect(parseLine('12:00:01.2 IP 10.0.0.5 > 1.1.1.1: ICMP echo request, id 1, seq 1, length 64').proto).toBe('ICMP');
    const v6 = parseLine('12:00:01.2 IP6 fe80::1.547 > fe80::2.546: dhcp6 reply');
    expect(v6).toMatchObject({ source: '[fe80::1]:547', destination: '[fe80::2]:546', proto: 'DHCP' });
  });

  it('reads the interface and direction with "any"', () => {
    const r = parseLine('12:00:01.2 br-lan In  IP 10.0.0.5.4000 > 10.0.0.9.5000: UDP, length 32');
    expect(r).toMatchObject({ iface: 'br-lan', direction: 'In', proto: 'UDP' });
  });

  it('reads ARP', () => {
    const r = parseLine('12:00:01.2 ARP, Request who-has 10.0.0.1 tell 10.0.0.5, length 28');
    expect(r).toMatchObject({ proto: 'ARP', source: '10.0.0.5', destination: 'broadcast', length: 28 });
  });

  it('keeps lines it cannot split', () => {
    expect(parseLine('tcpdump: listening on br-lan')).toMatchObject({ proto: 'Other', info: 'tcpdump: listening on br-lan' });
  });
});

describe('endpoint', () => {
  it('leaves a host without a port alone', () => {
    expect(endpoint('1.1.1.1')).toEqual({ host: '1.1.1.1', port: undefined });
  });
});

describe('hideSelf', () => {
  it('leaves out web traffic to the router', () => {
    expect(hideSelf('', ['10.0.0.1'])).toBe('not ((host 10.0.0.1) and (tcp port 80 or tcp port 443))');
    expect(hideSelf('port 53', ['10.0.0.1', 'fd00::1'])).toBe(
      '(port 53) and not ((host 10.0.0.1 or host fd00::1) and (tcp port 80 or tcp port 443))',
    );
  });

  it('changes nothing without addresses', () => {
    expect(hideSelf(' port 53 ', [])).toBe('port 53');
  });
});

describe('deviceFilter', () => {
  it('limits the capture to the device addresses', () => {
    expect(deviceFilter('', ['10.0.0.5'])).toBe('(host 10.0.0.5)');
    expect(deviceFilter('port 53', ['10.0.0.5', 'fd00::5'])).toBe('(host 10.0.0.5 or host fd00::5) and (port 53)');
    expect(deviceFilter('port 53', [])).toBe('port 53');
  });
});
