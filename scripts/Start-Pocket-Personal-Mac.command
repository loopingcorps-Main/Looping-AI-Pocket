#!/bin/bash
set -eu
umask 077
unset NODE_OPTIONS NODE_PATH NODE_V8_COVERAGE NODE_COMPILE_CACHE SSLKEYLOGFILE CHROME_LOG_FILE CHROME_USER_DATA_DIR
ROOT="$(cd -- "$(dirname -- "$0")" && pwd -P)"
case "${1:-}" in ''|--workspace) ;; *) echo 'Unknown display option.'; exit 1 ;; esac
if [ "$(uname -s)" != Darwin ]; then echo 'This launcher requires macOS.'; exit 1; fi
case "$(uname -m)" in
  arm64) ARCH=arm64; NODE_ARCHIVE_SHA=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14; NODE_SHA=83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37 ;;
  x86_64) ARCH=x64; NODE_ARCHIVE_SHA=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272; NODE_SHA=2e7ddcf69ddc3c213d7bf1e9d01cfa979e8b2d55473968f74c3f2f8d7de987b1 ;;
  *) echo 'Unsupported Mac architecture.'; exit 1 ;;
esac
RUNTIME="$ROOT/runtime"
ARCHIVES="$RUNTIME/mac-archives"
IMAGE="$RUNTIME/mac-runtime-$ARCH.sparseimage"
MOUNT="$RUNTIME/mac-mount-$ARCH"
BOOTSTRAP="$RUNTIME/browser-full/bootstrap.cjs"
if [ ! -f "$ROOT/pocket.manifest.json" ] || [ ! -f "$BOOTSTRAP" ]; then echo 'Portable workspace or browser bootstrap missing.'; exit 1; fi
if [ ! -x '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' ] && [ ! -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ]; then echo 'Pocket requires an existing Microsoft Edge or Google Chrome browser on this Mac.'; exit 1; fi
for ITEM in "$RUNTIME" "$ARCHIVES" "$IMAGE" "$MOUNT" "$ROOT/temp" "$ROOT/temp/browser-full" "$RUNTIME/browser-full" "$BOOTSTRAP"; do
  if [ -L "$ITEM" ]; then echo 'Linked portable paths are not permitted.'; exit 1; fi
done
mkdir -p "$MOUNT" "$ROOT/temp/browser-full"
export TMPDIR="$ROOT/temp/browser-full" TEMP="$ROOT/temp/browser-full" TMP="$ROOT/temp/browser-full"
if [ "$(df -P "$MOUNT" | tail -1 | awk '{print $1}')" != "$(df -P "$ROOT" | tail -1 | awk '{print $1}')" ]; then echo 'Mac runtime is already mounted. Close Pocket and detach its image normally.'; exit 1; fi
sha_matches(){ [ "$(/usr/bin/shasum -a 256 "$1" | awk '{print $1}')" = "$2" ]; }
MOUNTED=0
cleanup(){ if [ "$MOUNTED" = 1 ]; then /usr/bin/hdiutil detach "$MOUNT" || echo 'Close Pocket processes before manually ejecting the runtime image.'; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [ ! -f "$IMAGE" ]; then
  NODE_ARCHIVE="$ARCHIVES/node-v24.24.0-darwin-$ARCH.tar.gz"
  OLLAMA_ARCHIVE="$ARCHIVES/ollama-darwin-0.40.24.tgz"
  echo 'Preparing the verified Mac runtime image on this USB (first run only)…'
  sha_matches "$NODE_ARCHIVE" "$NODE_ARCHIVE_SHA" || { echo 'Node archive verification failed'; exit 1; }
  sha_matches "$OLLAMA_ARCHIVE" c80e7b0e96d5ba001f5c3a46c4d9eab36274c8a108c1523d093f68d0550a8eb1 || { echo 'Ollama archive verification failed'; exit 1; }
  PARTIAL="$RUNTIME/mac-runtime-$ARCH-preparation-$$.sparseimage"
  /usr/bin/hdiutil create -size 2g -fs APFS -volname "PocketRuntime-$ARCH" -type SPARSE "$PARTIAL"
  /usr/bin/hdiutil attach -nobrowse -noautoopen -mountpoint "$MOUNT" "$PARTIAL"
  MOUNTED=1
  mkdir -p "$MOUNT/node" "$MOUNT/ollama"
  COPYFILE_DISABLE=1 /usr/bin/tar -xzf "$NODE_ARCHIVE" -C "$MOUNT/node" --strip-components 1 "node-v24.24.0-darwin-$ARCH/bin/node" "node-v24.24.0-darwin-$ARCH/LICENSE" "node-v24.24.0-darwin-$ARCH/README.md"
  COPYFILE_DISABLE=1 /usr/bin/tar -xzf "$OLLAMA_ARCHIVE" -C "$MOUNT/ollama"
  sha_matches "$MOUNT/node/bin/node" "$NODE_SHA" || { echo 'Extracted Node verification failed'; exit 1; }
  /usr/bin/hdiutil detach "$MOUNT"
  MOUNTED=0
  mv "$PARTIAL" "$IMAGE"
fi
/usr/bin/hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$MOUNT" "$IMAGE"
MOUNTED=1
sha_matches "$MOUNT/node/bin/node" "$NODE_SHA" || { echo 'Portable Node verification failed'; exit 1; }
echo 'Starting Pocket Personal browser mode from this USB…'
"$MOUNT/node/bin/node" "$BOOTSTRAP" "$ROOT" --owner-approved-personal-test --workspace
