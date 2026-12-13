# Fork glue

Everything the fork adds to upstream pages goes through here, so a merge
from upstream touches one line per hook instead of whole files:

- `addons.ts`: the fork's add-ons (AddonKey, the add-on list, demo package names)
- `slots.tsx`: `<ForkSlot name=... />`, the fork's cards on upstream pages
- `demo.ts`: the demo router's answers for the fork's rpcd calls

The features themselves stay in their own files (features/firewall/AdGuard.tsx,
features/networks/Netboot.tsx, model/netboot.ts, api|model/adguard.ts), and
the router side in openwrt/fork/files, copied in by one Makefile line.
