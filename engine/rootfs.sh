#!/usr/bin/env bash
# Builds the phone's Linux as rootfs.tar.gz, for the kind of processor this machine has.
set -euo pipefail
docker build -f engine/Dockerfile -t algoveda-engine .
box=$(docker create algoveda-engine)
work=$(mktemp -d)
docker export "$box" | sudo tar -xf - -C "$work"
docker rm "$box" >/dev/null
# names are looked up through public servers: the phone's Linux has no resolver of its own
printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' | sudo tee "$work/etc/resolv.conf" >/dev/null
# an app may not make hard links, so each is packed as a file of its own
sudo tar --hard-dereference --exclude=./dev/* --exclude=./.dockerenv -czf rootfs.tar.gz -C "$work" .
sudo chown "$(id -u)" rootfs.tar.gz
echo "::notice::system of $(sudo du -sm "$work" | cut -f1) MB unpacked, $(du -m rootfs.tar.gz | cut -f1) MB to download"
