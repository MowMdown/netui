#!/usr/bin/env bash
# Inside the test container (scripts/test-vm.sh): set up a small network,
# boot OpenWrt from /image.img.gz, install this checkout's netui as the
# package would, and run the scenario tests and the plugin checks against it.
#
#   container (main namespace)        the "internet": 198.51.100.10 and .20 on
#     br0 192.168.1.2                 lo with echo.py on port 8000, and a
#      ├─ tap0 ── router eth0 (LAN)   WireGuard server wg0 10.66.0.1 on udp
#      └─ lan1 ── netns "lan"         51820, reached by the router as
#                 192.168.1.100       10.0.2.2 through QEMU's user network,
#                 (a LAN device)      which is also its WAN (eth1).
#                                     198.51.100.30 too: site.example.net, from a DNS
#                                     server here (addons.test.ts).

set -euo pipefail
RELEASE=${NETUI_VM_RELEASE:?}
VM=192.168.1.1
W=/tmp/vm
mkdir -p $W

say() { echo "--- $*"; }

say "network"
# Docker turns IPv6 off in containers; the IPv6 tunnel test needs it.
sysctl -qw net.ipv6.conf.all.disable_ipv6=0 net.ipv6.conf.default.disable_ipv6=0 net.ipv6.conf.lo.disable_ipv6=0
ip link add br0 type bridge
ip addr add 192.168.1.2/24 dev br0
ip link set br0 up
ip tuntap add tap0 mode tap
ip link set tap0 master br0 up
ip netns add lan
ip link add lan0 type veth peer name lan1
ip link set lan1 master br0 up
ip link set lan0 netns lan
ip -n lan addr add 192.168.1.100/24 dev lan0
ip -n lan link set lan0 up
ip -n lan link set lo up
ip -n lan route add default via $VM
# Names through the router's dnsmasq, as a LAN device does (ip netns exec uses this file).
mkdir -p /etc/netns/lan
echo "nameserver $VM" > /etc/netns/lan/resolv.conf

say "internet stand-ins"
ip addr add 198.51.100.10/32 dev lo
ip addr add 198.51.100.20/32 dev lo
ip addr add 198.51.100.30/32 dev lo
ip -6 addr add 2001:db8:66::10/128 dev lo
python3 /src/test/vm/echo.py &
# An upstream DNS server for site.example.net, which the router's dnsmasq asks at
# 10.0.2.2 (QEMU's address for this container): dnsmasq fills its nft sets
# from upstream answers, as for real sites.
# --local makes it answer the IPv6 lookup with "none": without upstreams it
# refuses it otherwise, and a refused lookup fails the whole name on the LAN
# device (or leaves a failure in the router's cache).
dnsmasq --no-resolv --no-hosts --port=53 --listen-address=127.0.0.1 --bind-interfaces \
	--local=/site.example.net/ --host-record=site.example.net,198.51.100.30 --pid-file=$W/dnsmasq.pid --log-queries --log-facility=$W/dns.log
# Ubuntu's AppArmor profile for wg (it applies inside containers too) lets it
# read keys only under /etc/wireguard.
K=/etc/wireguard
mkdir -p $K
umask 077
wg genkey > $K/server.key
wg pubkey < $K/server.key > $K/server.pub
wg genkey > $K/router.key
wg pubkey < $K/router.key > $K/router.pub
umask 022
ip link add wg0 type wireguard
wg set wg0 listen-port 51820 private-key $K/server.key peer "$(cat $K/router.pub)" allowed-ips 10.66.0.2/32,fd66::2/128
ip addr add 10.66.0.1/24 dev wg0
ip -6 addr add fd66::1/64 dev wg0
ip link set wg0 up

say "booting OpenWrt $RELEASE"
# OpenWrt images carry data after the gzip stream: gunzip warns and exits 2.
gunzip -c /image.img.gz > $W/openwrt.img 2>/dev/null || [ -s $W/openwrt.img ]
accel=(-accel tcg)
[ -w /dev/kvm ] && accel=(-accel kvm -cpu host)
qemu-system-x86_64 "${accel[@]}" -m 256 -smp 2 -display none -serial file:$W/console.log \
	-drive file=$W/openwrt.img,format=raw,if=virtio \
	-netdev tap,id=lan,ifname=tap0,script=no,downscript=no -device virtio-net-pci,netdev=lan \
	-netdev user,id=wan,ipv6=off -device virtio-net-pci,netdev=wan &
QEMU=$!
trap 'kill $QEMU 2>/dev/null || true' EXIT

SSH=(ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 -o BatchMode=yes root@$VM)
up=0
for _ in $(seq 1 90); do
	if "${SSH[@]}" true 2>/dev/null; then up=1; break; fi
	sleep 2
done
[ $up = 1 ] || { echo "the router did not come up"; tail -30 $W/console.log; exit 1; }
for _ in $(seq 1 30); do
	"${SSH[@]}" 'ping -c1 -W2 downloads.openwrt.org >/dev/null 2>&1' && break
	sleep 2
done

say "installing netui from this checkout"
# QEMU's user network drops the odd download: try again before giving up.
if "${SSH[@]}" 'command -v apk >/dev/null'; then deps='apk update && apk add ucode-mod-digest ucode-mod-rtnl'
else deps='opkg update && opkg install ucode-mod-digest ucode-mod-rtnl'; fi
for try in 1 2 3; do "${SSH[@]}" "$deps" >/dev/null 2>&1 && break; [ $try = 3 ] && { echo "could not install ucode-mod-digest and ucode-mod-rtnl"; exit 1; }; sleep 5; done
tar -C /src/openwrt/files -c . | "${SSH[@]}" 'tar -x -C /'
tar -C /src/dist -c . | "${SSH[@]}" 'mkdir -p /www/netui && tar -x -C /www/netui'
"${SSH[@]}" '[ -e /etc/config/wireless ] || touch /etc/config/wireless; /etc/init.d/rpcd restart'
"${SSH[@]}" "printf 'netui-test\nnetui-test\n' | netui-passwd netui >/dev/null"
sleep 2

export NETUI_VM=$VM NETUI_VM_PASSWORD=netui-test NETUI_VM_RELEASE=$RELEASE
export NETUI_VM_SERVER_PUB=$(cat $K/server.pub) NETUI_VM_ROUTER_KEY=$(cat $K/router.key)
status=0

say "scenario tests"
cd /src
npx vitest run --configLoader runner --config test/vm/vitest.config.ts ${NETUI_VM_ONLY:+-t "$NETUI_VM_ONLY"} || status=1

say "plugin checks on the router"
A=/src/openwrt/agent/files
sed -e 's/@VERSION@/0.0.0-test/' $A/usr/share/rpcd/ucode/netui-agent | "${SSH[@]}" 'cat > /usr/share/rpcd/ucode/netui-agent'
tar -C $A -c usr/share/rpcd/acl.d/netui-agent.json usr/libexec/netui-agent | "${SSH[@]}" 'tar -x -C /'
"${SSH[@]}" 'mkdir -p /etc/netui; /etc/init.d/rpcd reload; sleep 2'
"${SSH[@]}" 'cat > /tmp/check.uc' < /src/test/plugins/check.uc
# They write stand-in certificate files for uhttpd: keep the real ones for afterwards.
"${SSH[@]}" 'cp -a /etc/uhttpd.crt /etc/uhttpd.key /tmp/ 2>/dev/null; true'
"${SSH[@]}" 'ucode /tmp/check.uc' || status=1
"${SSH[@]}" 'cp -a /tmp/uhttpd.crt /tmp/uhttpd.key /etc/ 2>/dev/null; /etc/init.d/uhttpd restart' || true

# NETUI_VM_HOLD=1: keep the router up for a look (docker exec into this container).
if [ -n "${NETUI_VM_HOLD:-}" ]; then say "holding (status $status)"; sleep infinity; fi
exit $status
