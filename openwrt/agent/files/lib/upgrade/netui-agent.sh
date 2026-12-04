# netui-agent is not in the OpenWrt feeds, so an image from attended
# sysupgrade does not have it: keep its program files over a firmware
# upgrade. sysupgrade sources this file and runs the hook when it gathers
# the files to keep. Backups (sysupgrade -b, LuCI's Backup) and their listing
# (-l) leave them out: they are not settings, and restoring an old backup
# would put back an older agent. Its own data, /etc/netui-agent (adoption,
# the settings from before it), is in keep.d/netui-agent, so backups have it.

netui_agent_upgrade_files() {
	[ -z "$CONF_BACKUP" ] && [ "$CONF_BACKUP_LIST" != 1 ] || return 0
	find /usr/share/rpcd/acl.d/netui-agent.json /usr/share/rpcd/ucode/netui-agent \
		/usr/share/rpcd/ucode/netui-firmware /usr/share/rpcd/ucode/netui-packages \
		/usr/share/ucode/netui/ /usr/sbin/netui-agent /usr/libexec/netui-agent/ \
		/lib/upgrade/keep.d/netui-agent /lib/upgrade/netui-agent.sh \
		\( -type f -o -type l \) 2>/dev/null >>"$1"
	return 0
}

sysupgrade_init_conffiles="$sysupgrade_init_conffiles netui_agent_upgrade_files"
