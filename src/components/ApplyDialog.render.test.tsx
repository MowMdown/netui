import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/preact';
import type { ApplyController, ApplyState } from '../api/useApply';
import type { ApplyPlan } from '../api/apply';
import { ApplyDialog } from './ApplyDialog';

const plan: ApplyPlan = {
  packages: ['wireless'],
  timeoutS: 90,
  reconnect: ['If this device is connected to “Home”, it drops off: join “Home 2” with the new password.'],
  cutoff: ['“Guest” goes off the air.'],
};

function show(state: ApplyState) {
  const ctl: ApplyController = {
    state,
    start: vi.fn(),
    review: vi.fn(),
    confirm: vi.fn(),
    discard: vi.fn(),
    close: vi.fn(),
    busy: true,
  };
  return render(<ApplyDialog ctl={ctl} sectionLabel={(_, s) => s} />);
}

describe('ApplyDialog: reconnecting this device', () => {
  it('reviews the warnings and the real length of the safety timer', () => {
    show({ step: 'review', changes: { wireless: [['set', 'default_radio0', 'ssid', 'Home 2']] }, plan });
    expect(screen.getByText('“Guest” goes off the air.')).toBeTruthy();
    expect(screen.getByText(/This change may disconnect this device/)).toBeTruthy();
    expect(screen.getByText(plan.reconnect![0]!)).toBeTruthy();
    expect(screen.getByText(/with a 90 second safety timer/)).toBeTruthy();
  });

  it('says 30 seconds and nothing more for an ordinary change', () => {
    show({ step: 'review', changes: { dhcp: [['set', 'lan', 'leasetime', '1h']] }, plan: { packages: ['dhcp'] } });
    expect(screen.getByText(/with a 30 second safety timer/)).toBeTruthy();
    expect(screen.queryByText(/disconnect this device/)).toBeNull();
  });

  it('keeps the steps in view while waiting for the router', () => {
    show({ step: 'running', phase: { phase: 'confirming', deadline: Date.now() + 80_000 }, plan });
    expect(screen.getByText(/If this device lost its connection/)).toBeTruthy();
    expect(screen.getByText(plan.reconnect![0]!)).toBeTruthy();
    expect(screen.getByText(/netui confirms the change as soon as it reaches the router again/)).toBeTruthy();
  });

  it('in the review, says the steps are for after applying', () => {
    show({ step: 'review', changes: { wireless: [['set', 'default_radio0', 'ssid', 'Home 2']] }, plan });
    expect(screen.getByText(/Once you apply it:/)).toBeTruthy();
  });

  it('on HTTPS, offers to continue at the new address by hand', () => {
    const url = 'https://192.168.2.1/netui/#/?netui-handoff=x';
    show({
      step: 'running',
      phase: { phase: 'probing', address: '192.168.2.1', deadline: Date.now() + 100_000, manual: url },
      plan: { ...plan, newAddress: '192.168.2.1' },
    });
    expect(screen.getByText(/accept the router’s certificate there/)).toBeTruthy();
    expect(screen.queryByText(/netui confirms the change as soon as it reaches/)).toBeNull();
    // jsdom's location.assign cannot be stubbed; the button navigates to `url`.
    expect(screen.getByRole('button', { name: 'Continue at 192.168.2.1' })).toBeTruthy();
  });

  it('does not show them while still sending', () => {
    show({ step: 'running', phase: { phase: 'applying' }, plan });
    expect(screen.queryByText(/If this device lost its connection/)).toBeNull();
  });

  it('after a rollback, says how to get back on the old settings', () => {
    show({ step: 'done', result: { outcome: 'rolledback' }, plan });
    expect(screen.getByRole('alert').textContent).toMatch(/reconnect it once more to get back on the previous settings/);
  });
});
