# The fork's program files, kept over a firmware upgrade like netui's own
# (lib/upgrade/netui.sh); left out of backups the same way. The rc.d link keeps
# the AdGuard redirect enabled: the new image does not have its init script.

netui_fork_upgrade_files() {
	[ -z "$CONF_BACKUP" ] && [ "$CONF_BACKUP_LIST" != 1 ] || return 0
	find /usr/share/rpcd/acl.d/netui-fork.json /usr/share/rpcd/ucode/netui-adguard \
		/usr/libexec/netui/ /etc/init.d/netui-adguard \
		/etc/rc.d/S95netui-adguard /etc/apk/keys/mowmdown-netui.pem \
		/lib/upgrade/netui-fork.sh \
		\( -type f -o -type l \) 2>/dev/null >>"$1"
	return 0
}

sysupgrade_init_conffiles="$sysupgrade_init_conffiles netui_fork_upgrade_files"
