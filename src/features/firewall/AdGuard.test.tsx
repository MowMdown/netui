import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { seedFreeSpace, seedPackages } from '../../../test/fakeReads/packages';
import { seedAdguard } from '../../../test/fakeReads/adguard';
import { resetRouter, router } from '../../../test/fakeRouter';
import { renderApp } from '../../../test/renderApp';
import { type } from '../../../test/dom';
import { applyReviewed } from '../../../test/applyFlow';

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

async function card(session?: { readOnly: boolean }) {
  renderApp('#/settings/security/filtering', undefined, session);
  return (await screen.findByRole('heading', { name: /^AdGuard Home/ })).closest('section') as HTMLElement;
}

describe('AdGuard Home', () => {
  it('installs from the card, then sets up with the chosen login', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: false });
    const c = await card();
    fireEvent.click(within(c).getByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog', { name: 'Install AdGuard Home?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }));
    expect(await within(dialog).findByText('AdGuard Home is installed.', {}, { timeout: 8000 })).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);

    const setup = (await screen.findByRole('button', { name: 'Set Up' })).closest('section') as HTMLElement;
    type(setup, 'Password', 'correct horse');
    fireEvent.click(within(setup).getByRole('button', { name: 'Set Up' }));
    expect(await screen.findByRole('switch', { name: 'AdGuard Home' })).toBeTruthy();
    expect(router.calls).toContainEqual(
      expect.objectContaining({ object: 'netui.adguard', method: 'setup', args: { username: 'admin', password: 'correct horse' } }),
    );
  }, 12_000);

  it('switches it on, which also sends devices’ DNS through it', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: false, enabled: false, dns: '0.0.0.0:3053', users: [{ name: 'admin', netui: true }] });
    const c = await card();
    fireEvent.click(await within(c).findByRole('switch', { name: 'AdGuard Home' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Apply Changes' }));
    await waitFor(() => expect(router.calls).toContainEqual(expect.objectContaining({ object: 'netui.adguard', method: 'service', args: { on: true } })));
  });

  it('turns on Force DNS from the card, the same setting as on the DNS page', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: true, enabled: true, dns: '0.0.0.0:3053', users: [{ name: 'admin', netui: true }] });
    const c = await card();
    fireEvent.click(await within(c).findByRole('switch', { name: 'Force devices to use AdGuard DNS' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Apply Changes' }));
    await applyReviewed();
    expect(Object.values(router.configs.firewall!).some((x) => x['.type'] === 'redirect' && String(x.name ?? '').length > 0 && x['.name'].startsWith('netui_dns_'))).toBe(true);
  }, 12_000);

  it('offers to fix an AdGuard Home set up outside netui', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: true, enabled: true, dns: '0.0.0.0:53', ready: false, users: [] });
    const c = await card();
    expect((await within(c).findByRole('status')).textContent).toMatch(/set up outside netui/);
    fireEvent.click(within(c).getByRole('button', { name: 'Fix Settings' }));
    await waitFor(() => expect(router.calls).toContainEqual(expect.objectContaining({ object: 'netui.adguard', method: 'adopt' })));
  });

  it('says when it does not answer and the router’s DNS is in use', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: false, enabled: true, users: [] });
    const c = await card();
    expect((await within(c).findByRole('status')).textContent).toMatch(/isn’t answering. Using the router’s DNS for now/);
  });

  it('offers to add a login made in AdGuard Home to netui', async () => {
    resetRouter();
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: true, enabled: true, users: [{ name: 'aghtest', netui: false }] });
    const c = await card();
    fireEvent.click(await within(c).findByRole('button', { name: 'Add to netui' }));
    await waitFor(() => expect(router.calls).toContainEqual(expect.objectContaining({ object: 'netui.adguard', method: 'import', args: { username: 'aghtest' } })));
    await waitFor(() => expect(within(c).queryByRole('button', { name: 'Add to netui' })).toBeNull());
  });

  it('says up front when the router has no room for it', async () => {
    resetRouter();
    seedFreeSpace(router, '', 1200);
    const c = await card();
    fireEvent.click(within(c).getByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog', { name: 'Install AdGuard Home?' });
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/Not enough storage: AdGuard Home needs about 32 MB/);
  });

  it('offers no install to a read-only user', async () => {
    resetRouter();
    const c = await card({ readOnly: true });
    expect(c.textContent).toMatch(/Block ads and trackers for every device with AdGuard Home/);
    expect(within(c).queryByRole('button', { name: 'Install' })).toBeNull();
  });
});
