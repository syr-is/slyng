#!/bin/sh
# Builds the program and both modules, and puts them where the scripts look.
set -e
cd "$(dirname "$0")/.."
export CARGO_HOME="$PWD/.tools/cargo" CARGO_BUILD_JOBS=4
[ -d .tools/venv ] || python3 -m venv .tools/venv
cargo build --release
ext=so
[ "$(uname)" = Darwin ] && ext=dylib
cp "target/release/libslyng_bot_media_node.$ext" slyng-bot-media.node
cp "target/release/libslyng_bot_media_python.$ext" slyng_bot_media.abi3.so
ls -l slyng-bot-media.node slyng_bot_media.abi3.so target/release/trial
