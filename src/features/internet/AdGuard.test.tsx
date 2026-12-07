import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { resetRouter, router } from '../../../test/fakeRouter';
import { renderApp } from '../../../test/renderApp';
import { seedAdGuard, seedAdGuardLogin } from '../../../test/fakeReads/adguard';

async function openFiltering() {
  renderApp('#/settings/security');
  fireEvent.click(await screen.findByRole('tab', { name: 'Ad Blocking & Filtering' }));
}

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

beforeEach(() => resetRouter());

const card = async () => (await screen.findByRole('heading', { name: 'AdGuard Home' })).closest('section, div.rounded-xl')! as HTMLElement;

describe('AdGuard Home', () => {
  it('shows the usual ad blocking without AdGuard Home', async () => {
    await openFiltering();
    await screen.findByText('Content Filtering');
    expect(screen.queryByText('AdGuard Home')).toBeNull();
  });

  it('sits next to the usual ad blocking, not in its place', async () => {
    seedAdGuard(router);
    await openFiltering();
    await card();
    expect(screen.getAllByText('Ad blocking').length).toBeGreaterThan(0);
  });

  it('forces DNS through it, with encrypted DNS blocked, via the apply flow', async () => {
    seedAdGuard(router);
    await openFiltering();
    const c = await card();
    expect(within(c).getByRole('link', { name: /Open AdGuard Home/ }).getAttribute('href')).toMatch(/:3000\/$/);
    fireEvent.click(within(c).getByRole('switch', { name: 'Force all DNS through AdGuard Home' }));
    fireEvent.click(await within(c).findByRole('switch', { name: 'Block encrypted DNS' }));
    fireEvent.click(within(c).getByRole('button', { name: /Apply/ }));
    await screen.findByRole('dialog');
    const staged = () => router.calls.filter((x) => x.object === 'uci' && x.method === 'add' && x.args.config === 'firewall').map((x) => x.args.name);
    await waitFor(() => expect(staged()).toEqual(expect.arrayContaining(['netui_agh_dns_lan', 'netui_agh_dot_lan', 'netui_agh_doh_lan'])));
  });

  it('will not force DNS while AdGuard Home is not on port 53', async () => {
    seedAdGuard(router, { dns_port: 5353 });
    await openFiltering();
    const c = await card();
    expect(within(c).getByText(/not answering DNS on port 53 \(it uses 5353\)/)).toBeTruthy();
    expect((within(c).getByRole('switch', { name: 'Force all DNS through AdGuard Home' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sets AdGuard Home up with its own wizard, and can cancel', async () => {
    seedAdGuard(router, { web_port: null, dns_port: null, config: null, setup: { configured: false, setting_up: false, router_dns_port: 53 } });
    await openFiltering();
    fireEvent.click(await screen.findByRole('button', { name: 'Set Up AdGuard Home' }));
    const link = await screen.findByRole('link', { name: /Open AdGuard Home’s Setup/ });
    expect(link.getAttribute('href')).toMatch(/:3000\/$/);
    expect(screen.getByText(/moved to port 3053/)).toBeTruthy();
    expect(router.calls.some((c) => c.object === 'netui.adguard' && c.method === 'setup')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Set Up AdGuard Home' });
  });

  it('shows the usual card once AdGuard Home is set up', async () => {
    seedAdGuard(router, { setup: { configured: true, setting_up: false, router_dns_port: 3053 } });
    await openFiltering();
    await screen.findByText('Force all DNS through AdGuard Home');
    expect(screen.queryByRole('button', { name: 'Set Up AdGuard Home' })).toBeNull();
  });

  it('turns AdGuard Home off and on again', async () => {
    seedAdGuard(router, { setup: { configured: true, setting_up: false, enabled: true, router_dns_port: 3053 } });
    await openFiltering();
    const c = await card();
    fireEvent.click(within(c).getByRole('switch', { name: 'AdGuard Home' }));
    await waitFor(() => expect(router.calls.some((x) => x.object === 'netui.adguard' && x.method === 'off')).toBe(true));
    await waitFor(() => expect(within(c).getByText('Stopped')).toBeTruthy());
    fireEvent.click(within(c).getByRole('switch', { name: 'AdGuard Home' }));
    await waitFor(() => expect(router.calls.some((x) => x.object === 'netui.adguard' && x.method === 'on')).toBe(true));
  });

  it('shows AdGuard Home statistics after signing in once', async () => {
    seedAdGuard(router, { setup: { configured: true, setting_up: false, enabled: true, router_dns_port: 3053 } });
    seedAdGuardLogin(router);
    await openFiltering();
    const c = await card();
    fireEvent.click(await within(c).findByRole('button', { name: 'Show Statistics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign in to AdGuard Home' });
    fireEvent.input(within(dialog).getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign In' }));
    await within(dialog).findByText(/did not accept/);
    fireEvent.input(within(dialog).getByLabelText('Password'), { target: { value: 'secret pw' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign In' }));
    await within(c).findByText('12,345');
    expect(within(c).getByText('1,234 (10%)')).toBeTruthy();
    expect(within(c).getByRole('list', { name: 'Most blocked' }).textContent).toMatch(/ads\.example/);
  });
});

