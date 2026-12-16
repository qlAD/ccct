#!/usr/bin/env bash
# Optional helper for compiling/running Tauri in environments without root or
# WebKitGTK/GTK development packages (using a local extracted .deb sysroot).
# Normal desktops only need the Tauri 2 prerequisites (libwebkit2gtk-4.1-dev, ...).
#
# Usage:
#   CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home . scripts/tauri-env.sh
#   npm run build
_sysroot="${CCCT_SYSROOT:-${TMPDIR:-/tmp}/tauri-sysroot}"
_triplet="$_sysroot/usr/lib/x86_64-linux-gnu"
if [ -d "$_triplet" ]; then
  export PKG_CONFIG_LIBDIR="$_triplet/pkgconfig:$_sysroot/usr/share/pkgconfig:/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/share/pkgconfig"
  export LIBRARY_PATH="$_triplet${LIBRARY_PATH:+:$LIBRARY_PATH}"
  export LD_LIBRARY_PATH="$_triplet${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export C_INCLUDE_PATH="$_sysroot/usr/include:$_sysroot/usr/include/x86_64-linux-gnu${C_INCLUDE_PATH:+:$C_INCLUDE_PATH}"
  export CPLUS_INCLUDE_PATH="$_sysroot/usr/include:$_sysroot/usr/include/x86_64-linux-gnu${CPLUS_INCLUDE_PATH:+:$CPLUS_INCLUDE_PATH}"
fi
if [ -n "${CCCT_CARGO_HOME:-}" ]; then export CARGO_HOME="$CCCT_CARGO_HOME"; fi
if [ -n "${CCCT_TAURI_SHIM:-}" ]; then
  export LD_PRELOAD="$CCCT_TAURI_SHIM${LD_PRELOAD:+:$LD_PRELOAD}"
  export WEBKIT_DISABLE_COMPOSITING_MODE=1
fi
unset _sysroot _triplet
