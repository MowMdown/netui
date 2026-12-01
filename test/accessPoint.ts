// The dev router set up as an access point, as testers run it: the WAN is
// configured but unplugged, and the LAN takes an address and a default route
// from the main router (192.168.1.1), like the Lab AP's recorded dump
// (test/fixtures/ubus/ap/tl-wdr4300/network.interface.dump.json).

import type { DeviceStatusMap, InterfaceDump } from '../src/api/types';
import type { FakeRouter } from './fakeRouter';

export function asAccessPoint(router: FakeRouter): void {
  const { ifaceDump, deviceStatus } = router.live;
  router.live.ifaceDump = () => {
    const d = structuredClone(ifaceDump()) as InterfaceDump;
    for (const i of d.interface) {
      if (i.interface === 'lan')
        Object.assign(i, {
          proto: 'dhcp',
          'ipv4-address': [{ address: '192.168.1.174', mask: 24 }],
          route: [{ target: '0.0.0.0', mask: 0, nexthop: '192.168.1.1', source: '192.168.1.174/32' }],
          'dns-server': ['192.168.1.1'],
        });
      if (i.interface === 'wan') Object.assign(i, { up: false, 'ipv4-address': [], route: [], 'dns-server': [] });
    }
    return d;
  };
  router.live.deviceStatus = () => {
    const s = structuredClone(deviceStatus()) as DeviceStatusMap;
    if (s.eth1) s.eth1.carrier = false;
    return s;
  };
}
