// Connection table for the Clients and Insights pages: the DL-WRX36
// recording (netui.traffic connections, nf_conntrack_acct on). Tests that need
// traffic for dev-container clients override it per call.

import type { FakeReadHandler } from '../fakeRouter';
import type { BridgeReply, ConnectionsReply } from '../../src/api/types';
import conntrackJson from '../fixtures/ubus/dl-wrx36/plain/netui.traffic.connections.json';

export const conntrack: ConnectionsReply = conntrackJson;

export const handle: FakeReadHandler = (object, method, args, router) =>
  object === 'netui.traffic' && method === 'connections' ? structuredClone(conntrack) : handleBridge(object, method, args, router);

/**
 * Bridge table for the dev-container clients: the laptop heard on lan1 two
 * seconds ago; the other leased host (DA:A1:19:00:01:11) and the hint-only
 * one are not in it, so they are away despite the lease. Shaped like the
 * DL-WRX36 recording (dl-wrx36/plain/netui.traffic.bridge.json).
 */
export const bridge: BridgeReply = {
  hosts: [{ mac: '02:4e:55:00:01:10', port: 'lan1', bridge: 'br-lan', age: 2 }],
};

const handleBridge: FakeReadHandler = (object, method) =>
  object === 'netui.traffic' && method === 'bridge' ? structuredClone(bridge) : undefined;
