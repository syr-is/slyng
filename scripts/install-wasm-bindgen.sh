#!/bin/sh
# Alpine image builds only: put the musl wasm-bindgen on PATH.
#
# wasm-pack downloads a wasm-bindgen matching the crate version, but on ARM
# (Apple Silicon) it picks the glibc build, which needs a newer glibc than
# libc6-compat emulates. wasm-pack uses the one on PATH instead when its
# version matches, so resolve the version first and fetch that exact release.
set -eu

cd "$(dirname "$0")/../packages/rust"
[ -f Cargo.lock ] || cargo generate-lockfile

version=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"$/\1/p;}' Cargo.lock)
[ -n "$version" ] || { echo "wasm-bindgen not found in Cargo.lock" >&2; exit 1; }

name="wasm-bindgen-$version-$(uname -m)-unknown-linux-musl"
wget -qO /tmp/wasm-bindgen.tar.gz \
    "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$name.tar.gz"
tar -xzf /tmp/wasm-bindgen.tar.gz -C /tmp
mv "/tmp/$name/wasm-bindgen" /usr/local/bin/
rm -rf /tmp/wasm-bindgen.tar.gz "/tmp/$name"

wasm-bindgen --version
