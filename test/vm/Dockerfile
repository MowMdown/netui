# The OpenWrt VM tests' host: QEMU for the router, a bridge for its LAN, a
# WireGuard server and a small web server standing in for the internet, and
# Node for the scenario tests (scripts/test-vm.sh builds and runs this).
FROM node:22-bookworm-slim
RUN apt-get update \
	&& apt-get install -y --no-install-recommends qemu-system-x86 qemu-utils iproute2 wireguard-tools \
		curl openssh-client python3 ca-certificates iputils-ping procps dnsmasq-base \
	&& rm -rf /var/lib/apt/lists/*
