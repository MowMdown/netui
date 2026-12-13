# netui: the WiFi repeater as WAN2 (wireless.wanb_sta), shared by the
# standby script (/etc/hotplug.d/iface/30-netui-standby) and the repeater's
# hotplug scripts (/etc/hotplug.d/{iface,net}/31-netui-repeater). Sourced.
#
# A repeater shares its radio with that radio's access points. While its
# client is disconnected or scanning, hostapd keeps every access point on the
# radio off, so a repeater whose network is gone takes the radio's WiFi with
# it. Parking it fixes that: wpa_supplicant's phy_set_state stop removes the
# client (its config stays), and hostapd's apsta_state up starts the access
# points again on their own channel. Nothing is committed: a WiFi reload or
# a reboot brings the repeater back.
#
# Nothing runs in the background but one-shot checks after an event (the
# client created, its link lost, it connected, mwan3 found WAN2 offline), and the search while it is
# parked because its network is gone (until it is back).
#
#   $STATE  parked: the radio's phy. Standby parks it while WAN1 works.
#   $LOST   parked because its network was not found (holds the frequency
#           it was last on): the search scans for it (on a separate
#           interface, so the access points stay up) and wakes it once it is
#           back.
#   $SCAN   ask the search to scan now (WAN1 went down).
#   $DEAD   when check_dead last restarted the radio (uptime, s).

dev=$(uci -q get wireless.wanb_sta.ifname)
dev=${dev:-wanb-sta}
LOCK=/var/lock/netui-standby
STATE=/var/run/netui-standby
LOST=/var/run/netui-repeater-lost
SCAN=/var/run/netui-repeater-scan
SEARCH=/var/run/netui-repeater-search.pid
DEAD=/var/run/netui-repeater-dead

# WAN2 set up as a WiFi repeater (multi-WAN): otherwise none of this runs.
configured() {
	[ "$(uci -q get mwan3.wanb)" = interface ] &&
		[ "$(uci -q get network.wanb)" = interface ] &&
		[ "$(uci -q get wireless.wanb_sta.network)" = wanb ] &&
		[ "$(uci -q get wireless.wanb_sta.mode)" = sta ] &&
		[ "$(uci -q get wireless.wanb_sta.disabled)" != 1 ] &&
		[ -n "$(uci -q get wireless.wanb_sta.ssid)" ]
}

# On standby with WAN1 working: the repeater stays idle.
standby_parks() {
	[ "$(uci -q get wireless.wanb_sta.netui_standby)" = 1 ] &&
		[ "$(uci -q get mwan3.wanb.enabled)" = 1 ] && wan1_online
}

now() { cut -d. -f1 /proc/uptime; }

# An apply with rollback is waiting for its confirm (rpcd keeps the snapshot
# until then): parking or restarting a radio now could cut off the browser
# that has to confirm. Wait for it, at most 3 minutes.
wait_for_confirm() {
	i=0
	while [ $i -lt 36 ] && [ -n "$(ls -A /var/run/rpcd/snapshot-files 2>/dev/null)" ]; do
		sleep 5
		i=$((i + 1))
	done
}

wan1_online() {
	mwan3 interfaces 2>/dev/null | grep -q '^ *interface wan is online'
}

sta_connected() {
	iw dev "$dev" link 2>/dev/null | grep -q '^Connected'
}

# Call with the lock held. $1: what to log.
park() {
	[ -e "/sys/class/net/$dev" ] || return 0
	phy=$(cat "/sys/class/net/$dev/phy80211/name" 2>/dev/null)
	[ -n "$phy" ] || return 0
	logger -t netui "$1"
	echo "$phy" >"$STATE"
	# The access points' channel: the repeater's, which they followed, or,
	# with the repeater already scanning (its network gone), hostapd's.
	freq=$(iw dev "$dev" info 2>/dev/null | sed -n 's/^[[:space:]]*channel [0-9]* (\([0-9]*\) MHz).*/\1/p')
	[ -n "$freq" ] || freq=$(ap_freq "$phy")
	# Broadcasting: a channel switch is announced (CSA), so clients follow.
	# Off the air (hostapd stops them while the repeater scans): restarted.
	csa=true
	ap_broken "$phy" && csa=false
	ubus call wpa_supplicant phy_set_state "{\"phy\":\"$phy\",\"stop\":true}"
	# On a DFS channel the radio cannot scan while its access points
	# broadcast (radar detection), so the search could never find the
	# network again: move them to a channel without radar detection.
	to=$(no_radar_freq "$phy" "$freq")
	if [ -n "$to" ]; then
		logger -t netui "moving the access points off DFS channel ($freq MHz) to $to MHz, where the radio can scan"
	elif [ $csa = false ] && [ -n "$freq" ]; then
		to=$freq
	fi
	ap_up "$phy" "$to" $csa
	# Still off the air (seen on a Flint 2 resuming on its old channel):
	# start them again, on that channel, once.
	sleep 5
	if ap_broken "$phy"; then
		logger -t netui "the access points did not come back after parking the WiFi repeater: starting them again"
		ap_up "$phy" "${to:-$freq}" false
	fi
}

# hostapd's apsta_state up for phy $1: on frequency $2 if given (CSA if $3
# is true), else where they are.
ap_up() {
	if [ -n "$2" ]; then
		# 40 MHz pairs (36+40, ..., 149+153): the upper one's secondary is below.
		ch=$((($2 - 5000) / 5))
		[ $ch -ge 149 ] && ch=$((ch - 1))
		sec=1
		[ $((ch / 4 % 2)) = 0 ] && sec=-1
		[ "$2" -lt 5000 ] && sec=0
		ubus call hostapd apsta_state "{\"phy\":\"$1\",\"up\":true,\"frequency\":$2,\"sec_chan_offset\":$sec,\"csa\":$3}" && return 0
	fi
	ubus call hostapd apsta_state "{\"phy\":\"$1\",\"up\":true}"
}

# The frequency hostapd has for an access point on phy $1.
ap_freq() {
	for n in /sys/class/net/*; do
		d=${n##*/}
		[ "$d" != "$dev" ] && [ "$(cat "$n/phy80211/name" 2>/dev/null)" = "$1" ] || continue
		f=$(ubus call "hostapd.$d" get_status 2>/dev/null | jsonfilter -e @.freq 2>/dev/null)
		[ -n "$f" ] && [ "$f" != 0 ] && { echo "$f"; return 0; }
	done
}

# phy $1 on frequency $2 (MHz) needs radar detection: a frequency without it
# for the access points: the radio's own channel if set and free of radar,
# else the quietest one. Nothing when $2 needs none.
no_radar_freq() {
	chans=$(iw phy "$1" channels 2>/dev/null)
	radar() {
		printf '%s\n' "$chans" | awk -v f="$1 MHz" 'index($0, "* " f) { on = 1; next } on && /\* [0-9]+ MHz/ { exit } on && /Radar detection/ { found = 1 } END { exit !found }'
	}
	[ -n "$2" ] && radar "$2" || return 0
	radio=$(uci -q get wireless.wanb_sta.device)
	ch=$(uci -q get "wireless.$radio.channel")
	case "$ch" in
	'' | auto | *[!0-9]*) ;;
	*)
		f=$((5000 + ch * 5))
		radar "$f" || { echo "$f"; return 0; }
		;;
	esac
	quietest "$1" "$2"
}

# The 5 GHz frequency without radar detection on phy $1 that the fewest
# networks share, from the repeater's last scan (it has been scanning for
# its network). Networks are counted per 80 MHz block (36-48, 149-161), the
# width they overlap at; channels with a whole block only. Channel 36
# without scan results.
quietest() {
	{
		printf '%s\n' "$chans" | awk '
			/\* [0-9]+ MHz/ { if (f) print "C", f; f = 0; split($0, a, " "); for (i in a) if (a[i] ~ /^[0-9]+$/ && a[i] + 0 > 5000) f = a[i] + 0 }
			/disabled|Radar detection|No IR/ { f = 0 }
			END { if (f) print "C", f }'
		iw dev "$dev" scan dump 2>/dev/null | awk '/^[[:space:]]*freq: 5/ { print "B", int($2) }'
	} | awk '
		function block(f,  c) { c = (f - 5000) / 5; return c >= 149 ? "u" int((c - 149) / 16) : "l" int((c - 36) / 16) }
		# Only channels with a whole 80 MHz block (not 165 and up).
		$1 == "C" { c = ($2 - 5000) / 5; if (c <= 48 || (c >= 149 && c <= 161)) cand[++n] = $2 }
		$1 == "B" { busy[block($2)]++; seen++ }
		END {
			if (!n) exit
			best = cand[1]
			if (seen) for (i = 1; i <= n; i++) if (busy[block(cand[i])] + 0 < busy[block(best)] + 0) best = cand[i]
			print best
		}' | grep . || echo 5180
}

# An access point on phy $1 that hostapd calls ENABLED but that is off the
# air (no SSID in the kernel). Starting, or in a radar check, is not.
ap_broken() {
	for n in /sys/class/net/*; do
		d=${n##*/}
		[ "$d" != "$dev" ] && [ "$(cat "$n/phy80211/name" 2>/dev/null)" = "$1" ] || continue
		[ "$(ubus call "hostapd.$d" get_status 2>/dev/null | jsonfilter -e @.status 2>/dev/null)" = ENABLED ] || continue
		iw dev "$d" info 2>/dev/null | grep -qE '^[[:space:]]+ssid ' || return 0
	done
	return 1
}

# Call with the lock held. $1: what to log.
wake() {
	[ -s "$STATE" ] || return 0
	phy=$(cat "$STATE")
	rm -f "$STATE" "$LOST"
	logger -t netui "$1"
	# Once it connects, check_aps (hotplug ifup) repairs the access points.
	ubus call wpa_supplicant phy_set_state "{\"phy\":\"$phy\",\"stop\":false}"
}

# Is the repeater's network on the air? A scan (of frequency $2 only, if
# given: a fraction of a second) from a temporary interface on phy $1, which leaves the access points running (a short trip off their
# channel per scanned channel); an access point's own scan if the radio
# cannot have one more interface. A plain scan first: on DFS channels the
# radio only listens, and a scan by name missed a network there that a plain
# one found; then by name, for a hidden network. Unknown (exit 2) when
# neither could scan.
network_visible() {
	ssid=$(uci -q get wireless.wanb_sta.ssid)
	[ -n "$ssid" ] || return 2
	scan=nscan0
	out=
	mac=$(cat "/sys/class/ieee80211/$1/macaddress" 2>/dev/null)
	# Locally administered, unlike the radio's own addresses.
	[ -n "$mac" ] && mac=$(printf '%02x%s' $((0x${mac%%:*} | 2)) "${mac#??}" | sed 's/:\(..\)$/:fe/')
	if iw phy "$1" interface add "$scan" type managed ${mac:+addr "$mac"} 2>/dev/null; then
		if ip link set "$scan" up 2>/dev/null; then
			out=$(iw dev "$scan" scan ${2:+freq "$2"} 2>/dev/null)
			printf '%s\n' "$out" | grep -qxF "	SSID: $ssid" ||
				out="$out$(iw dev "$scan" scan ${2:+freq "$2"} ssid "$ssid" 2>/dev/null)"
		fi
		iw dev "$scan" del 2>/dev/null
	fi
	if [ -z "$out" ]; then
		for n in /sys/class/net/*; do
			d=${n##*/}
			[ "$(cat "$n/phy80211/name" 2>/dev/null)" = "$1" ] || continue
			out=$(iw dev "$d" scan ${2:+freq "$2"} ap-force 2>/dev/null) && [ -n "$out" ] && break
		done
	fi
	[ -n "$out" ] || return 2
	printf '%s\n' "$out" | grep -qxF "	SSID: $ssid"
}

# One-shot, in the background, after the client was created (boot, a WiFi
# reload, a wake) or lost its link: not connected within 30 s, its network is
# gone: park it, so the access points come back, and search for it.
check_lost() {
	i=0
	while [ $i -lt 30 ]; do
		sleep 5
		i=$((i + 5))
		# Gone (parked, reloading) or connected: nothing to do.
		[ -e "/sys/class/net/$dev" ] || return 0
		sta_connected && return 0
	done
	configured || return 0
	wait_for_confirm
	lock "$LOCK"
	if [ ! -s "$STATE" ] && [ -e "/sys/class/net/$dev" ] && ! sta_connected; then
		park "the WiFi repeater cannot find $(uci -q get wireless.wanb_sta.ssid): parked so the access points stay up; looking for it"
		# Where its network was: hostapd's, which the access points followed.
		[ -s "$STATE" ] && echo "${freq:-1}" >"$LOST"
	fi
	lock -u "$LOCK"
	[ -s "$LOST" ] && start_search
}

# One-shot, in the background, after the client connected: its radio's
# access points follow it to its channel; one that went off the air instead
# (Flint 2, mt798x, 25.12.6) for 15 s gets its radio restarted. Starting or
# in a radar check is not off the air.
check_aps() {
	phy=$(cat "/sys/class/net/$dev/phy80211/name" 2>/dev/null)
	[ -n "$phy" ] || return 0
	broken=0
	i=0
	while [ $i -lt 30 ] && [ $broken -lt 15 ]; do
		sleep 3
		i=$((i + 3))
		sta_connected || return 0
		if ap_broken "$phy"; then broken=$((broken + 3)); else broken=0; fi
	done
	[ $broken -ge 15 ] || return 0
	radio=$(uci -q get wireless.wanb_sta.device)
	[ -n "$radio" ] || return 0
	wait_for_confirm
	logger -t netui "an access point on $radio went off the air after the WiFi repeater connected: restarting $radio"
	wifi up "$radio"
}

# One-shot, in the background, after mwan3 found WAN2 offline: a repeater
# still connected but passing nothing (seen when its network widened its
# channel under it: an eero, 80 to 160 MHz) stays so until that network
# drops it, minutes later. If its gateway does not answer either, its radio
# is restarted, which connects it again. If the gateway answers, only the
# network's internet is down: nothing to do. At most once every 10 minutes.
check_dead() {
	[ -s "$STATE" ] && return 0
	sta_connected || return 0
	gw=$(ip -4 route show dev "$dev" default 2>/dev/null | awk '{ print $3; exit }')
	[ -n "$gw" ] || return 0
	ping -c 3 -W 2 -I "$dev" "$gw" >/dev/null 2>&1 && return 0
	t=$(now)
	last=$(cat "$DEAD" 2>/dev/null)
	[ -n "$last" ] && [ $((t - last)) -lt 600 ] && return 0
	radio=$(uci -q get wireless.wanb_sta.device)
	[ -n "$radio" ] || return 0
	wait_for_confirm
	[ ! -s "$STATE" ] && sta_connected || return 0
	echo "$t" >"$DEAD"
	logger -t netui "the WiFi repeater is connected but its network does not answer: restarting $radio"
	wifi up "$radio"
}

# The search, unless one runs.
start_search() {
	pid=$(cat "$SEARCH" 2>/dev/null)
	[ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && return 0
	(search) </dev/null >/dev/null 2>&1 &
	echo $! >"$SEARCH"
}

# While parked as lost: its network on the channel it was last on every 30 s
# (a fraction of a second), on every channel (a few seconds) after 60 s,
# then 60 s longer each time up to every 5 minutes, in case it moved. Each
# scan takes the radio off its access points' channel for a moment (a blip
# for their clients, who stay connected), so not more often. None on standby
# while WAN1 works (it would stay idle); every channel at once when WAN1
# goes down. Found: it connects (on standby with WAN1 working, it stays
# idle). Ends then, or once the client is back (a WiFi reload) or the
# repeater is gone from the config.
search() {
	t=$(now)
	next=$((t + 60))
	next_quick=$((t + 30))
	gap=120
	while [ -s "$LOST" ]; do
		sleep 5
		if [ -e "/sys/class/net/$dev" ] || ! configured; then
			rm -f "$LOST" "$STATE"
			break
		fi
		t=$(now)
		if [ -e "$SCAN" ]; then
			rm -f "$SCAN"
			next=0
			gap=120
		elif standby_parks; then
			continue
		fi
		last=$(cat "$LOST")
		if [ "$t" -ge "$next" ]; then
			network_visible "$(cat "$STATE")"
			seen=$?
			next=$((t + gap))
			next_quick=$((t + 30))
			gap=$((gap + 60))
			[ $gap -le 300 ] || gap=300
		elif [ "$t" -ge "$next_quick" ] && [ "${last:-0}" -gt 1000 ]; then
			network_visible "$(cat "$STATE")" "$last"
			seen=$?
			next_quick=$((t + 30))
		else
			continue
		fi
		[ $seen = 0 ] || continue
		wait_for_confirm
		lock "$LOCK"
		if [ ! -s "$LOST" ]; then
			:
		elif standby_parks; then
			rm -f "$LOST"
			logger -t netui "the WiFi repeater's network is back: on standby while WAN1 works"
		else
			wake "the WiFi repeater's network is back: connecting"
		fi
		lock -u "$LOCK"
	done
	rm -f "$SEARCH"
}
