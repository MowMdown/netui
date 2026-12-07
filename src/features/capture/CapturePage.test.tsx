import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/preact';
import { resetRouter, router } from '../../../test/fakeRouter';
import { renderApp } from '../../../test/renderApp';

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

const idle = {
  available: true,
  interfaces: ['br-lan', 'eth1'],
  running: false,
  capture: null,
  now: 1000,
  lines: [],
  error: null,
};

beforeEach(() => {
  resetRouter();
});

describe('Packet Capture', () => {
  it('starts a capture with the chosen settings', async () => {
    router.overrides.push((c) =>
      c.object !== 'netui.capture' ? undefined : c.method === 'status' ? idle : { result: true },
    );
    renderApp('#/settings/capture');
    fireEvent.input(await screen.findByLabelText('Filter'), { target: { value: 'port 53' } });
    fireEvent.click(screen.getByRole('button', { name: /Start Capture/ }));
    await vi.waitFor(() => expect(router.calls.some((c) => c.method === 'start')).toBe(true));
    const start = router.calls.find((c) => c.object === 'netui.capture' && c.method === 'start')!;
    expect(start.args).toMatchObject({ seconds: 60, max_mb: 20, headers_only: true });
    // Hide netUI traffic is on by default.
    expect(start.args.filter).toMatch(/^\(port 53\) and not \(\(host .+\) and \(tcp port 80 or tcp port 443\)\)$/);
  });

  it('shows packets as table rows', async () => {
    router.overrides.push((c) =>
      c.object !== 'netui.capture'
        ? undefined
        : {
            ...idle,
            capture: { interface: 'br-lan', filter: '', seconds: 60, max_mb: 20, headers_only: true, started: 990, size: 2048, packets: 1, reason: 'time', file: true },
            lines: ['12:00:01.2 IP 10.0.0.5.40000 > 10.0.0.1.53: 4321+ A? openwrt.org. (29)'],
          },
    );
    renderApp('#/settings/capture');
    expect(await screen.findByText('10.0.0.5:40000')).toBeTruthy();
    expect(screen.getByRole('table').textContent).toContain('DNS');
    expect(screen.getByRole('button', { name: /Download .pcap/ })).toBeTruthy();
  });

  it('offers tcpdump as an add-on when it is missing', async () => {
    router.overrides.push((c) => (c.object === 'netui.capture' ? { ...idle, available: false } : undefined));
    renderApp('#/settings/capture');
    expect(await screen.findByText('Record traffic on the router and open it in Wireshark.')).toBeTruthy();
  });
});
