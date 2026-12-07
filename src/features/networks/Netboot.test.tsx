import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/preact';
import { resetRouter, router } from '../../../test/fakeRouter';
import { renderApp } from '../../../test/renderApp';
import { applyReviewed } from '../../../test/applyFlow';
import { type } from '../../../test/dom';
import { sectionsOfType } from '../../api/uci';

vi.mock('../../api/ubus', async (orig) => (await import('../../../test/fakeRouter')).fakeUbusModule(await orig()));

beforeEach(() => resetRouter());

const card = async () => (await screen.findByText('Network Boot')).closest('section, div.rounded-xl')! as HTMLElement;

describe('Network Boot', () => {
  it('sends PXE clients to a self-hosted netboot.xyz through the apply flow', async () => {
    renderApp('#/settings/networks');
    const c = await card();
    fireEvent.click(within(c).getByRole('switch', { name: 'Boot computers from my netboot.xyz server' }));
    type(c, 'Server address', '10.0.0.20');
    fireEvent.click(within(c).getByRole('button', { name: 'Apply Changes' }));
    await applyReviewed();
    const boots = sectionsOfType(router.configs.dhcp!, 'boot');
    expect(boots.map((b) => b.filename)).toEqual(['netboot.xyz.kpxe', 'netboot.xyz.efi', 'netboot.xyz-arm64.efi']);
    expect(boots[0]).toMatchObject({ networkid: 'netui_bios', servername: 'netboot.xyz', serveraddress: '10.0.0.20' });
    // The router serves nothing itself.
    expect(sectionsOfType(router.configs.dhcp!, 'dnsmasq')[0]!.enable_tftp).toBeUndefined();
  });

  it('needs an address', async () => {
    renderApp('#/settings/networks');
    const c = await card();
    fireEvent.click(within(c).getByRole('switch', { name: 'Boot computers from my netboot.xyz server' }));
    type(c, 'Server address', 'nas');
    expect(await within(c).findByText(/IPv4 address/)).toBeTruthy();
    expect((within(c).getByRole('button', { name: 'Apply Changes' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
