// The bridges' forwarding tables: which port each device was last heard
// from, and how long ago. Shared by the gateway (netui.traffic bridge) and
// access points (netui.agent bridge).
//
// The kernel learns a device's MAC on the port its frames arrive on and
// forgets it after the bridge's ageing time (300 s) of silence, so this says
// who is on the network now and whether through a cable or a radio; a DHCP
// lease only says who was there in the last hours. Learned entries only: the
// bridge's own addresses, static entries and a switch port's hardware table
// (NTF_SELF) are left out, as are group addresses. One entry per device and
// port (VLAN-aware bridges list a device once per VLAN), the freshest.
//
//   hosts()  { hosts: [{ mac, port, bridge, age, wifi }] } or { error }
//
// age: whole seconds since a frame from it arrived (the kernel counts in
// centiseconds). wifi: the port is a wireless interface (access point or
// mesh), from sysfs.

'use strict';

const access = require('fs').access;

// Neighbor flags and states (linux/neighbour.h).
const NTF_SELF = 0x02;
const NUD_NOARP = 0x40;
const NUD_PERMANENT = 0x80;

function hosts() {
	let rtnl;
	try {
		rtnl = require('rtnl');
	}
	catch (e) {
		return { error: 'The bridge table is not available' };
	}
	const r = rtnl.request(rtnl.const.RTM_GETNEIGH, rtnl.const.NLM_F_DUMP, { family: rtnl.const.AF_BRIDGE });
	if (r == null)
		return { error: 'The bridge table is not available' };
	const seen = {};
	const wifi = {};
	for (let e in r) {
		const mac = lc(e.lladdr ?? '');
		if (!e.master || !e.dev || length(mac) != 17 || (e.flags & NTF_SELF) || (e.state & (NUD_NOARP | NUD_PERMANENT)) ||
		    (hex(substr(mac, 0, 2)) & 1))
			continue;
		const age = (e.cacheinfo?.updated ?? 0) / 100;
		const key = `${mac} ${e.dev}`;
		if (seen[key] && seen[key].age <= age)
			continue;
		wifi[e.dev] ??= !!access(`/sys/class/net/${e.dev}/phy80211`);
		seen[key] = { mac, port: e.dev, bridge: e.master, age, wifi: wifi[e.dev] };
	}
	return { hosts: values(seen) };
}

return { hosts };
