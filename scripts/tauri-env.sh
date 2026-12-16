#!/usr/bin/env bash
# Optional helper for building/running Tauri in environments without the system
# WebKitGTK/GTK development packages (or without root to install them).
#
# Normal desktops should simply install the Tauri 2 Linux prerequisites:
#   libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
#   libssl-dev libayatana-appindicator3-dev librsvg2-dev
# and run `npm run dev` / `npm run build` directly.
#
# For a local unprivileged sysroot (extracted .deb packages), source this file:
#   CCCT_SYSROOT=/path/to/sysroot . scripts/tauri-env.sh
#   npm run build
#
# Optional:
#   CCCT_CARGO_HOME=/path/to/cargo-home   export CARGO_HOME for cached crates
#   CCCT_TAURI_SHIM=/path/to/libshim.so   LD_PRELOAD helper redirecting WebKit
#                                         helper processes into the sysroot when
#                                         running the app locally (never needed
#                                         on a normal desktop install)

_ccct_sysroot="${CCCT_SYSROOT:-${TMPDIR:-/tmp}/tauri-sysroot}"
_ccct_triplet_dir="$_ccct_sysroot/usr/lib/x86_64-linux-gnu"

if [ -d "$_ccct_triplet_dir" ]; then
  export PKG_CONFIG_LIBDIR="$_ccct_triplet_dir/pkgconfig:$_ccct_sysroot/usr/share/pkgconfig:/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/share/pkgconfig"
  export LIBRARY_PATH="$_ccct_triplet_dir${LIBRARY_PATH:+:$LIBRARY_PATH}"
  export LD_LIBRARY_PATH="$_ccct_triplet_dir${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export C_INCLUDE_PATH="$_ccct_sysroot/usr/include:$_ccct_sysroot/usr/include/x86_64-linux-gnu${C_INCLUDE_PATH:+:$C_INCLUDE_PATH}"
  export CPLUS_INCLUDE_PATH="$_ccct_sysroot/usr/include:$_ccct_sysroot/usr/include/x86_64-linux-gnu${CPLUS_INCLUDE_PATH:+:$CPLUS_INCLUDE_PATH}"
fi

if [ -n "${CCCT_CARGO_HOME:-}" ]; then
  export CARGO_HOME="$CCCT_CARGO_HOME"
fi

if [ -n "${CCCT_TAURI_SHIM:-}" ]; then
  export LD_PRELOAD="$CCCT_TAURI_SHIM${LD_PRELOAD:+:$LD_PRELOAD}"
  export WEBKIT_DISABLE_COMPOSITING_MODE=1
fi

unset _ccct_sysroot _ccct_triplet_dir
