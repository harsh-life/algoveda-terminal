#!/usr/bin/env bash
# Builds the phone's Linux as rootfs.tar.gz, for the kind of processor this machine has.
set -euo pipefail
# job logs need a sign-in to read; a failed build says why in a note on the run
docker build --progress=plain -f engine/Dockerfile -t algoveda-engine . > build.log 2>&1 || {
  echo "::error::$(grep -vE '^#[0-9]+ (sha256|extracting|DONE|CACHED)|^\s*$' build.log | tail -25 | cut -c1-200 | tr '\n' '~')"
  exit 1
}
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
