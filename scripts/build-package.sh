#!/usr/bin/env bash
# Build the netui OpenWrt package in the official SDK container. Same steps
# locally and in CI (.github/workflows/release.yml).
#
#   npm run build
#   scripts/build-package.sh x86-64-openwrt-25.12 0.6.1  # -> out/…/netui-0.6.1-r1.apk
#   scripts/build-package.sh x86-64-openwrt-24.10 0.6.1  # -> out/…/netui_0.6.1-r1_all.ipk
#
# netui is PKGARCH:=all, so one SDK per package format covers every target.
# The SDK release only decides the format: 25.x builds .apk, 24.10 builds .ipk.
#
# With NETUI_APK_SIGN_KEY (a PEM private key, from a CI secret), .apk files are
# signed with it and checked against openwrt/fork/files/etc/apk/keys/, the public
# key netui installs: routers that have it install updates without
# --allow-untrusted. The SDK signs only its package index, so this is done
# with its apk (the router's apk cannot sign). Without it: unsigned, as before.
set -euo pipefail

sdk="${1:?usage: build-package.sh <sdk-image-tag> [version]}"
version="${2:-0.6.1}"
root="$(cd "$(dirname "$0")/.." && pwd)"

if [[ ! -f "$root/dist/index.html" ]]; then
  echo "build-package.sh: dist/ is missing. Run 'npm run build' first." >&2
  exit 1
fi

out="$root/out/$sdk"
rm -rf "$out"
mkdir -p "$out"
# The SDK runs as its own user (uid 1000); let it write here whatever our uid is.
chmod a+rwx "$out"

# The images default to mirror-03, which is slow from GitHub's runners (~10 min
# vs seconds). setup.sh still checks the GPG-signed sha256sums whatever the host.
docker run --rm \
  -v "$root:/src:ro" \
  -v "$out:/out" \
  -e NETUI_VERSION="$version" \
  -e NETUI_APK_SIGN_KEY \
  -e UPSTREAM_URL="${UPSTREAM_URL:-https://downloads.openwrt.org}" \
  "ghcr.io/openwrt/sdk:$sdk" \
  bash -euo pipefail -c '
    ./setup.sh 2>&1 | grep -E "^(https?:|sdk-|gpg: (Good|BAD))|OK$|FAILED" || true
    [ -f rules.mk ] || { echo "SDK setup failed" >&2; exit 1; }
    ln -s /src/openwrt package/netui
    make defconfig >/dev/null
    make package/netui/compile NETUI_DIST=/src/dist NETUI_VERSION="$NETUI_VERSION" V=s >/tmp/build.log 2>&1 \
      || { grep -iE "error|No such|missing|cannot" /tmp/build.log | tail -n 25; exit 1; }
    find bin -name "netui*.apk" -o -name "netui*.ipk" | xargs -r cp -t /out
    if [ -n "${NETUI_APK_SIGN_KEY:-}" ] && ls /out/*.apk >/dev/null 2>&1; then
      key=$(mktemp); chmod 600 "$key"
      printf "%s\n" "$NETUI_APK_SIGN_KEY" > "$key"
      # One file per call: given several, adbsign signed only the first.
      for f in /out/*.apk; do
        ./staging_dir/host/bin/apk adbsign --allow-untrusted --reset-signatures --sign-key "$key" "$f"
      done
      rm -f "$key"
      # apk verify exits 0 on an untrusted signature: read what it says.
      for f in /out/*.apk; do
        r=$(./staging_dir/host/bin/apk verify --keys-dir /src/openwrt/fork/files/etc/apk/keys "$f" 2>&1)
        echo "$r"
        [ "$r" = "$f: OK" ] || { echo "Signing $f failed" >&2; exit 1; }
      done
    fi
  '

ls -l "$out"
