#!/usr/bin/env bash
# Puts PRoot into the app as native libraries, from Termux's published packages, checked against their listed hashes.
#   engine/proot.sh x86_64|aarch64
set -euo pipefail
arch=$1
case $arch in x86_64) abi=x86_64 ;; aarch64) abi=arm64-v8a ;; esac
repo=https://packages.termux.dev/apt/termux-main
work=$(mktemp -d)
curl -sSf "$repo/dists/stable/main/binary-$arch/Packages" > "$work/Packages"
for name in proot libtalloc libandroid-shmem; do
  entry=$(awk -v RS= -v p="Package: $name" 'index($0, p "\n") == 1' "$work/Packages")
  curl -sSf -o "$work/$name.deb" "$repo/$(echo "$entry" | awk '/^Filename:/{print $2}')"
  echo "$(echo "$entry" | awk '/^SHA256:/{print $2}')  $work/$name.deb" | sha256sum -c -
  dpkg-deb -x "$work/$name.deb" "$work/all"
done
usr=$work/all/data/data/com.termux/files/usr
out=android/app/src/main/jniLibs/$abi
mkdir -p "$out"
cp "$usr/bin/proot" "$out/libproot.so"
cp "$usr/libexec/proot/loader" "$out/libproot-loader.so"
cp "$(readlink -f "$usr/lib/libtalloc.so.2")" "$out/libtalloc.so"
cp "$usr/lib/libandroid-shmem.so" "$out/libandroid-shmem.so"
