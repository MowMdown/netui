// The fork's add-ons, merged into upstream's lists (api/types AddonKey,
// model/addons ADDONS, the demo's INSTALLED and PACKAGE_NAMES).
import type { AddonInfo } from '../model/addons';

export type ForkAddonKey = 'adguard';

export const FORK_ADDONS: Record<ForkAddonKey, AddonInfo> = {
  adguard: {
    label: 'AdGuard Home',
    description: 'Blocks ads and trackers for every device, with its own filter lists and settings page.',
    mb: 32,
    note: 'Set it up afterwards in Firewall & Security, Ad Blocking & Filtering. Installed switched off.',
  },
};

/** Demo router: installed at start, and the package each add-on stands for. */
export const FORK_INSTALLED: Record<ForkAddonKey, boolean> = { adguard: false };
export const FORK_PACKAGE_NAMES: Record<ForkAddonKey, string> = { adguard: 'adguardhome' };
