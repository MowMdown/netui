import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { seedFreeSpace, seedPackages } from '../../../test/fakeReads/packages';
import { seedAdguard } from '../../../test/fakeReads/adguard';
import { resetRouter, router } from '../../../test/fakeRouter';
import { renderApp } from '../../../test/renderApp';
import { applyReviewed } from '../../../test/applyFlow';
import { type } from '../../../test/dom';
import type { UciConfig, UciGet } from '../../api/types';
import adguardhome from '../../../test/fixtures/ubus/flint2/uci.get.adguardhome.json';

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

const config = () => structuredClone((adguardhome as UciGet).values) as UciConfig;

async function card(session?: { readOnly: boolean }) {
  renderApp('#/settings/security/filtering', undefined, session);
  return (await screen.findByRole('heading', { name: /^AdGuard Home/ })).closest('section') as HTMLElement;
}

describe('AdGuard Home', () => {
  it('installs from the card, then sets up with the chosen login', async () => {
    resetRouter();
    const c = await card();
    fireEvent.click(within(c).getByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog', { name: 'Install AdGuard Home?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }));
    expect(await within(dialog).findByText('AdGuard Home is installed.', {}, { timeout: 8000 })).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);

    const setup = (await screen.findByRole('button', { name: 'Set Up' })).closest('section') as HTMLElement;
    type(setup, 'Password', 'correct horse');
    fireEvent.click(within(setup).getByRole('button', { name: 'Set Up' }));
    expect(await screen.findByRole('switch', { name: 'Send devices’ DNS through AdGuard Home' })).toBeTruthy();
    expect(router.calls).toContainEqual(
      expect.objectContaining({ object: 'netui.adguard', method: 'setup', args: { username: 'admin', password: 'correct horse' } }),
    );
  }, 12_000);

  it('sends devices’ DNS through it, and DNS to other servers too', async () => {
    resetRouter({ adguardhome: config() });
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: true, enabled: true, dns: '0.0.0.0:3053', users: [{ name: 'admin', netui: true }] });
    const c = await card();
    fireEvent.click(await within(c).findByRole('switch', { name: 'Send devices’ DNS through AdGuard Home' }));
    fireEvent.click(within(c).getByRole('switch', { name: 'Also catch devices with their own DNS' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Apply Changes' }));
    await applyReviewed();
    expect(router.configs.adguardhome!.config).toMatchObject({ netui_dns: '1', netui_force: '1' });
  }, 12_000);

  it('asks to set up an AdGuard Home made elsewhere before sending DNS to it', async () => {
    resetRouter({ adguardhome: config() });
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: true, enabled: true, dns: '0.0.0.0:53', ready: false, users: [] });
    const c = await card();
    expect((await within(c).findByRole('status')).textContent).toMatch(/set up elsewhere \(DNS on 0.0.0.0:53\)/);
    expect((within(c).getByRole('switch', { name: 'Send devices’ DNS through AdGuard Home' }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(c).getByRole('button', { name: 'Set Up for netui' }));
    await waitFor(() => expect(router.calls).toContainEqual(expect.objectContaining({ object: 'netui.adguard', method: 'adopt' })));
  });

  it('says when it does not answer and devices use the router’s DNS', async () => {
    const cfg = config();
    cfg.config!.netui_dns = '1';
    resetRouter({ adguardhome: cfg });
    seedPackages(router, '', { adguard: true });
    seedAdguard(router, { configured: true, running: false, enabled: true, users: [] });
    const c = await card();
    expect((await within(c).findByRole('status')).textContent).toMatch(/not answering: devices use the router’s DNS directly/);
  });

  it('offers to add a login made in AdGuard Home to netui', async () => {
    resetRouter({ adguardhome: config() });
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
