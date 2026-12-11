#!/usr/bin/env bash
# The bench check: what only real routers show, before a release. Each router
# in the config is first identified (its ssh host key, and the interface the
# route to it uses), so nothing goes to a stand-in at the same address; then:
#
#   every router   release, netui/netui-agent version, free flash and memory
#   gateway        netui's rpcd objects all loaded; the reads the pages poll,
#                  as a temporary login with netui's own ACL (removed after);
#                  adopted access points online, verified, secure, and a read
#                  relayed to each; the VPN service, when one is set up:
#                  handshake, IPv6 refused around an IPv4-only tunnel, and
#                  where traffic from a device behind the router goes
#   room=<addon>   an add-on that cannot fit is refused with nothing installed
#                  (only run when the free space makes that certain)
#   --stress       scripts/stress.sh --installed on routers marked `stress`
#
#   scripts/bench-check.sh [--config FILE] [--only NAME,...] [--stress]
#
# Config (default ~/.cache/netui-bench/bench.conf), one router per line:
#
#   name|role|host|ssh command|host key (SHA256:...)|options
#
#   role      gateway or ap
#   options   space-separated: iface=<dev> (the route to host must use it),
#             room=<addon>, stress, from=<local ip> (for stress.sh; default:
#             the route's source address, which follows a new lease),
#             probe=<name>,<url through the VPN>,<url that skips it>
#             (a router behind this gateway to send requests from)
#
# The ssh command is run as: <command> root@<host> <remote command>. Needs
# curl and python3 here. Exit status 1 if any check fails.

set -uo pipefail
cd "$(dirname "$0")/.."

CONFIG=$HOME/.cache/netui-bench/bench.conf
ONLY=''
STRESS=0
while [ $# -gt 0 ]; do
	case "$1" in
	--config) CONFIG=$2; shift 2 ;;
	--only) ONLY=$2; shift 2 ;;
	--stress) STRESS=1; shift ;;
	*) echo "unknown option $1" >&2; exit 2 ;;
	esac
done
[ -r "$CONFIG" ] || { echo "no config at $CONFIG" >&2; exit 2; }

fails=0
result() { # status name detail
	printf '%-5s %-44s %s\n' "$1" "$2" "${3:-}"
	[ "$1" = FAIL ] && fails=$((fails + 1))
	return 0
}

declare -A SSH HOST
while IFS='|' read -r name role host ssh key opts; do
	[ -z "$name" ] || [ "${name:0:1}" = '#' ] && continue
	SSH[$name]=$ssh
	HOST[$name]=$host
done <"$CONFIG"

# No stdin for ssh: it would eat the rest of the config.
R() { ${SSH[$1]} "root@${HOST[$1]}" "$2" </dev/null 2>/dev/null | grep -v -e 'post-quantum' -e 'store now, decrypt' -e 'server may need'; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1" 2>/dev/null; }

# rpcd over HTTP as a given session.
SID=''
ubus() { # host object method [args-json]
	curl -s -m 20 "http://$1/ubus" -H 'Content-Type: application/json' \
		-d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"call\",\"params\":[\"$SID\",\"$2\",\"$3\",${4:-{\}}]}"
}
# One read as the check login: PASS/FAIL with its time. A missing object is a
# FAIL, except where the label says it is optional (an add-on not installed: SKIP).
read_check() { # host label object method [args]
	local t0 out st
	t0=$(date +%s%N)
	out=$(ubus "$1" "$3" "$4" "${5:-}")
	local ms=$((($(date +%s%N) - t0) / 1000000))
	st=$(printf '%s' "$out" | json 'd["result"][0] if "result" in d else d["error"]["code"]')
	case "$st" in
	0) result PASS "  $2" "$ms ms" ;;
	-32000 | 4)
		if [[ "$2" == *"(add-on)"* ]]; then result SKIP "  $2" "not installed"; else result FAIL "  $2" "missing on the router"; fi ;;
	*) result FAIL "  $2" "answer: ${out:0:120}" ;;
	esac
}

check_router() {
	local name=$1 role=$2 host=$3 key=$4 opts=$5 opt iface='' room='' probe='' stress=0 from=''
	for opt in $opts; do
		case "$opt" in
		iface=*) iface=${opt#iface=} ;;
		room=*) room=${opt#room=} ;;
		probe=*) probe=${opt#probe=} ;;
		from=*) from=${opt#from=} ;;
		stress) stress=1 ;;
		esac
	done
	echo "=== $name ($role, $host)"

	# --- Identity: before anything is sent to it.
	if [ -n "$iface" ]; then
		local dev
		dev=$(ip route get "$host" 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "dev") print $(i + 1)}' | head -1)
		if [ "$dev" != "$iface" ]; then
			result FAIL "identity: route" "$host goes out $dev, not $iface: skipped"
			return
		fi
	fi
	local live
	live=$(ssh-keyscan -t ed25519 -T 5 "$host" 2>/dev/null | ssh-keygen -lf - 2>/dev/null | awk '{print $2}')
	if [ "$live" != "$key" ]; then
		result FAIL "identity: host key" "${live:-no answer} is not $key: skipped, nothing sent"
		return
	fi
	result PASS "identity" "host key and route"

	# --- What it runs.
	local facts
	facts=$(R "$name" '. /etc/openwrt_release; echo "$DISTRIB_RELEASE"
		if command -v apk >/dev/null; then apk list -I 2>/dev/null | grep -oE "^netui(-agent)?-[0-9][^ ]*"; else opkg list-installed | awk "/^netui(-agent)? /{print \$1\"-\"\$3}"; fi | head -2 | tr "\n" " "; echo
		df -k /overlay 2>/dev/null | awk "NR==2{print \$4}"
		awk "/MemAvailable/{print int(\$2/1024)}" /proc/meminfo')
	if [ -z "$facts" ]; then
		result FAIL "ssh" "no answer"
		return
	fi
	local rel pkgs flash mem
	rel=$(sed -n 1p <<<"$facts"); pkgs=$(sed -n 2p <<<"$facts"); flash=$(sed -n 3p <<<"$facts"); mem=$(sed -n 4p <<<"$facts")
	result INFO "OpenWrt $rel" "${pkgs:-no netui package} | flash free ${flash:-?} KiB | memory available ${mem:-?} MB"
	[ -n "$pkgs" ] || result FAIL "netui installed" "neither netui nor netui-agent"
	[ -n "$flash" ] && [ "$flash" -lt 256 ] && result FAIL "flash" "$flash KiB free: settings may not save"

	if [ "$role" = gateway ]; then
		# --- rpcd objects: one per plugin in this checkout.
		local want have missing=''
		want=$(ls openwrt/files/usr/share/rpcd/ucode | sed 's/^netui-/netui./')
		have=$(R "$name" 'ubus list "netui.*"')
		for o in $want; do grep -qx "$o" <<<"$have" || missing="$missing $o"; done
		if [ -z "$missing" ]; then result PASS "rpcd objects" "$(wc -w <<<"$want") netui objects"; else result FAIL "rpcd objects" "missing:$missing"; fi

		# --- The pages' reads, as a login with netui's ACL (not root's).
		local user=netui_bench_check pw
		pw=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')
		printf '%s\n%s\n' "$pw" "$pw" | ${SSH[$name]} "root@$host" "netui-passwd $user >/dev/null" 2>/dev/null
		SID=00000000000000000000000000000000
		# netui-passwd reloads rpcd, which drops its objects for a moment ("Object not found").
		local login i
		for i in 1 2 3 4 5; do
			login=$(ubus "$host" session login "{\"username\":\"$user\",\"password\":\"$pw\"}")
			grep -q '"Object not found"' <<<"$login" || break
			sleep 1
		done
		SID=$(json 'd["result"][1]["ubus_rpc_session"]' <<<"$login" 2>/dev/null)
		if [ -z "$SID" ]; then
			result FAIL "sign in as netui's ACL" "no session: ${login:0:160}"
		else
			result PASS "sign in as netui's ACL"
			read_check "$host" "system board / info" system board
			read_check "$host" "network.interface dump" network.interface dump
			read_check "$host" "network.device status" network.device status
			read_check "$host" "DHCP leases" luci-rpc getDHCPLeases
			read_check "$host" "host hints" luci-rpc getHostHints
			read_check "$host" "board layout" luci-rpc getBoardJSON
			read_check "$host" "radios" iwinfo devices
			for c in network wireless dhcp firewall system; do read_check "$host" "uci $c" uci get "{\"config\":\"$c\"}"; done
			read_check "$host" "connections" netui.traffic connections
			read_check "$host" "bridge table" netui.traffic bridge
			read_check "$host" "change history" netui.history list
			read_check "$host" "add-ons" netui.packages status
			read_check "$host" "access points" netui.devices list
			read_check "$host" "clock services" netui.services clock
			read_check "$host" "WireGuard (add-on)" luci.wireguard getWgInstances
			read_check "$host" "system log" log read '{"lines":50}'

			# --- Access points through the gateway's relay.
			local aps
			aps=$(ubus "$host" netui.devices list | json '"\n".join("|".join([x["mac"], x.get("name",""), str(x.get("online")), str(x.get("verified")), str(x.get("secure")), str(x.get("monitor", False))]) for x in d["result"][1].get("devices", []))')
			while IFS='|' read -r mac apname online verified secure monitor; do
				[ -n "$mac" ] || continue
				if [ "$online" != True ]; then result FAIL "  AP $apname" "offline"; continue; fi
				[ "$verified" = True ] && [ "$secure" = True ] || result FAIL "  AP $apname" "verified $verified, secure $secure"
				local t0 out ms
				t0=$(date +%s%N)
				# Its bridge table rides in the same batch, as the Clients page asks for it.
				out=$(ubus "$host" netui.devices batch "{\"mac\":\"$mac\",\"calls\":[{\"object\":\"system\",\"method\":\"board\",\"args\":{}},{\"object\":\"netui.agent\",\"method\":\"bridge\",\"args\":{}}]}")
				ms=$((($(date +%s%N) - t0) / 1000000))
				local bridge
				bridge=$(printf '%s' "$out" | json '(lambda r: ("%d hosts" % len(r["data"]["hosts"])) if r.get("status") == 0 and "hosts" in r.get("data", {}) else ("older agent" if r.get("status") == 3 else "error " + str(r)[:80]))(d["result"][1]["results"][1])' 2>/dev/null)
				if printf '%s' "$out" | grep -q '"board_name"' && [[ "$bridge" != error* && -n "$bridge" ]]; then
					result PASS "  AP $apname" "online, verified, secure; relayed read $ms ms, bridge table: $bridge$([ "$monitor" = True ] && echo ', monitored')"
				else
					result FAIL "  AP $apname" "relayed read failed (bridge table: ${bridge:-none}): ${out:0:120}"
				fi
			done <<<"$aps"
			ubus "$host" session destroy >/dev/null
		fi
		${SSH[$name]} "root@$host" "uci -q delete rpcd.$user && uci commit rpcd" </dev/null 2>/dev/null
		SID=''

		# --- The VPN service.
		if [ -n "$(R "$name" 'uci -q get network.vpnclient')" ]; then
			local vpn
			vpn=$(R "$name" 'echo "$(( $(date +%s) - $(wg show vpnclient latest-handshakes 2>/dev/null | awk "{print \$2}" | sort -n | tail -1) ))"
				uci -q get network.vpnclient.disabled; echo
				uci -q get network.netui_vpnclient_peer.allowed_ips | grep -c "::/0"
				uci -q get network.netui_vpnclient_all >/dev/null && echo all || echo some
				ip -6 rule 2>/dev/null | grep -c "unreachable"')
			local age disabled v6 mode unreach
			age=$(sed -n 1p <<<"$vpn"); disabled=$(sed -n 2p <<<"$vpn"); v6=$(sed -n 3p <<<"$vpn"); mode=$(sed -n 4p <<<"$vpn"); unreach=$(sed -n 5p <<<"$vpn")
			if [ "$disabled" = 1 ]; then
				result INFO "VPN service" "switched off"
			else
				if [ "${age:-999999}" -lt 180 ]; then result PASS "VPN handshake" "${age} s ago"; else result FAIL "VPN handshake" "${age} s ago"; fi
				if [ "$mode" = all ] && [ "$v6" = 0 ]; then
					if [ "${unreach:-0}" -ge 2 ]; then result PASS "VPN: IPv6 refused (IPv4-only tunnel)"; else result FAIL "VPN: IPv6 refused (IPv4-only tunnel)" "no unreachable rules: goes around the VPN"; fi
				fi
				if [ -n "$probe" ]; then
					local pname via skip a b
					IFS=, read -r pname via skip <<<"$probe"
					a=$(R "$pname" "wget -qO- -T 10 '$via'" | tr -d '[:space:]')
					b=$(R "$pname" "wget -qO- -T 10 '$skip'" | tr -d '[:space:]')
					if [ -n "$a" ] && [ -n "$b" ] && [ "$a" != "$b" ]; then
						result PASS "VPN: from $pname" "through it $a, skipped $b"
					else
						result FAIL "VPN: from $pname" "through it '${a}', skipped '${b}' (should both answer, differently)"
					fi
				fi
			fi
		fi
	fi

	# --- An add-on that cannot fit: refused before anything installs.
	if [ -n "$room" ]; then
		local need=1536
		if [ -z "$flash" ] || [ "$flash" -ge $need ]; then
			result SKIP "room: $room" "${flash:-?} KiB free: it might fit, not trying"
		else
			local out
			out=$(R "$name" "n=\$( (apk list -I 2>/dev/null || opkg list-installed) | wc -l); ubus call netui.packages install '{\"addon\":\"$room\"}' >/dev/null
				for i in \$(seq 1 240); do [ -f /var/run/netui-packages/exit ] && break; sleep 1; done
				echo \"exit \$(cat /var/run/netui-packages/exit 2>/dev/null)\"; grep -m1 'Not enough space' /var/run/netui-packages/log
				echo \"same packages \$([ \$( (apk list -I 2>/dev/null || opkg list-installed) | wc -l) = \$n ] && echo yes || echo no)\"")
			if grep -q '^exit 3' <<<"$out" && grep -q 'same packages yes' <<<"$out"; then
				result PASS "room: $room refused" "$(grep 'Not enough space' <<<"$out")"
			else
				result FAIL "room: $room" "$(tr '\n' ' ' <<<"$out")"
			fi
		fi
	fi

	# --- Load.
	if [ $STRESS = 1 ] && [ $stress = 1 ]; then
		echo "--- stress.sh on $name"
		local out
		[ -n "$from" ] || from=$(ip route get "$host" 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") print $(i + 1)}' | head -1)
		out=$(scripts/stress.sh --installed --ssh "${SSH[$name]}" --scp "${SSH[$name]} --scp -O" ${from:+--from $from} "$host" </dev/null 2>&1)
		local st=$?
		sed -n '/^=== /,$p' <<<"$out" | grep -E '^(PASS|FAIL|INFO|SKIP) ' | sed 's/^/  /'
		# Stopped before any result: show why.
		[ $st = 0 ] || grep -qE '^(PASS|FAIL) ' <<<"$out" || tail -5 <<<"$out" | sed 's/^/  | /'
		[ $st = 0 ] && result PASS "stress.sh" || result FAIL "stress.sh" "exit $st"
	fi
}

while IFS='|' read -r name role host ssh key opts <&3; do
	[ -z "$name" ] || [ "${name:0:1}" = '#' ] && continue
	[ -z "$ONLY" ] || [[ ",$ONLY," == *",$name,"* ]] || continue
	check_router "$name" "$role" "$host" "$key" "$opts"
done 3<"$CONFIG"

echo
[ $fails = 0 ] && echo "bench check passed" || echo "bench check: $fails failed"
[ $fails = 0 ]
