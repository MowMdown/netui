import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/preact';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentChildren } from 'preact';
import { useApplyController, withImpact, type ApplyTarget } from './useApply';
import { browserDeps } from './apply';
import type { UciOp } from './uci';

const OPS: UciOp[] = [{ op: 'set', config: 'wireless', section: 'default_radio0', values: { ssid: 'New' } }];

describe('withImpact', () => {
  it('gives an HTTPS page that moves to a new address time to open it by hand', () => {
    const https = { protocol: 'https:', hostname: '192.168.1.1' };
    expect(withImpact({ packages: ['network'], newAddress: '192.168.2.1' }, undefined, https).timeoutS).toBe(120);
    expect(withImpact({ packages: ['network'], newAddress: '192.168.2.1' }, undefined, { ...https, protocol: 'http:' }).timeoutS).toBeUndefined();
    expect(withImpact({ packages: ['network'], newAddress: '192.168.2.1' }, undefined, { ...https, hostname: 'router.lan' }).timeoutS).toBeUndefined();
    expect(withImpact({ packages: ['network'] }, undefined, https).timeoutS).toBeUndefined();
  });

  it('adds the hints and a window long enough to reconnect in', () => {
    const plan = withImpact({ packages: ['wireless'] }, { reconnect: ['join New'], cutoff: [], timeoutS: 90 });
    expect(plan).toEqual({ packages: ['wireless'], reconnect: ['join New'], timeoutS: 90 });
  });

  it("keeps the caller's own hints, cut-off warnings and a longer window", () => {
    const plan = withImpact(
      { packages: ['wireless'], timeoutS: 120, reconnect: ['replug'] },
      { reconnect: ['join New'], cutoff: ['off the air'], timeoutS: 90 },
    );
    expect(plan).toEqual({ packages: ['wireless'], timeoutS: 120, reconnect: ['replug', 'join New'], cutoff: ['off the air'] });
  });

  it("a caller's hint alone still gets the reconnect window", () => {
    expect(withImpact({ packages: ['network'], reconnect: ['replug'] }, undefined).timeoutS).toBe(90);
  });

  it("takes the new address from the analysis only when the form gave none", () => {
    expect(withImpact({ packages: ['network'] }, { reconnect: [], cutoff: [], newAddress: '10.0.0.1' }).newAddress).toBe('10.0.0.1');
    expect(withImpact({ packages: ['network'], newAddress: '10.0.0.2' }, { reconnect: [], cutoff: [], newAddress: '10.0.0.1' }).newAddress).toBe('10.0.0.2');
  });

  it('changes nothing without an impact', () => {
    expect(withImpact({ packages: ['dhcp'] }, { reconnect: [], cutoff: [] })).toEqual({ packages: ['dhcp'] });
  });
});

describe('useApplyController.start', () => {
  function setup(impact: ApplyTarget['impact'], stagedImpact?: ApplyTarget['stagedImpact']) {
    const order: string[] = [];
    const target: ApplyTarget = {
      stage: vi.fn(async () => void order.push('stage')),
      changes: vi.fn(async () => ({ wireless: [['set', 'default_radio0', 'ssid', 'New']] as [string, string, string, string][] })),
      revert: vi.fn(async () => {}),
      after: vi.fn(async () => []),
      impact: impact && vi.fn(async (...a: Parameters<NonNullable<ApplyTarget['impact']>>) => (order.push('impact'), impact(...a))),
      ...(stagedImpact ? { stagedImpact: vi.fn(stagedImpact) } : {}),
    };
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ComponentChildren }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useApplyController(browserDeps, target), { wrapper });
    return { result, target, order };
  }

  it('reads the impact before staging and puts it in the plan under review', async () => {
    const { result, target, order } = setup(async () => ({ reconnect: ['join New'], cutoff: [], timeoutS: 90 }));
    await act(() => result.current.start(OPS, { disruptive: true }));
    await waitFor(() => expect(result.current.state.step).toBe('review'));
    expect(order).toEqual(['impact', 'stage']);
    expect(target.impact).toHaveBeenCalledWith(OPS, 30);
    const s = result.current.state;
    expect(s.step === 'review' && s.plan).toMatchObject({ reconnect: ['join New'], timeoutS: 90, disruptive: true });
  });

  it('applies with the usual window when the impact cannot be read', async () => {
    const { result } = setup(async () => {
      throw new Error('uci get failed');
    });
    await act(() => result.current.start(OPS));
    await waitFor(() => expect(result.current.state.step).toBe('review'));
    const s = result.current.state;
    expect(s.step === 'review' && s.plan).toEqual({ packages: ['wireless'] });
  });
});

describe('useApplyController.review', () => {
  it('reads the impact of changes found staged, which come without ops', async () => {
    const order: string[] = [];
    const staged = vi.fn(async () => ({ reconnect: ['replug'], cutoff: [], timeoutS: 90 }));
    const target: ApplyTarget = {
      stage: vi.fn(async () => void order.push('stage')),
      changes: vi.fn(async () => ({ network: [['set', 'lan', 'ipaddr', '10.0.0.1/24']] as [string, string, string, string][] })),
      revert: vi.fn(async () => {}),
      after: vi.fn(async () => []),
      impact: vi.fn(async () => undefined),
      stagedImpact: staged,
    };
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ComponentChildren }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useApplyController(browserDeps, target), { wrapper });
    await act(() => result.current.review(['network']));
    await waitFor(() => expect(result.current.state.step).toBe('review'));
    expect(staged).toHaveBeenCalledWith({ network: [['set', 'lan', 'ipaddr', '10.0.0.1/24']] }, 30);
    const s = result.current.state;
    expect(s.step === 'review' && s.plan).toMatchObject({ reconnect: ['replug'], timeoutS: 90 });
  });

  it('start() does not read it a second time', async () => {
    const staged = vi.fn(async () => ({ reconnect: ['x'], cutoff: [] }));
    const target: ApplyTarget = {
      stage: vi.fn(async () => {}),
      changes: vi.fn(async () => ({ wireless: [['set', 'default_radio0', 'ssid', 'New']] as [string, string, string, string][] })),
      revert: vi.fn(async () => {}),
      after: vi.fn(async () => []),
      stagedImpact: staged,
    };
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ComponentChildren }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useApplyController(browserDeps, target), { wrapper });
    await act(() => result.current.start(OPS));
    await waitFor(() => expect(result.current.state.step).toBe('review'));
    expect(staged).not.toHaveBeenCalled();
  });
});
