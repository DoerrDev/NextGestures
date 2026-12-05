#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${DEVELOPER_DIR:-}" && -d /Applications/Xcode.app/Contents/Developer ]]; then
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi
export MACOSX_DEPLOYMENT_TARGET=12.0

npm run tauri build -- --debug --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
bundle="target/debug/bundle/macos/NextGestures.app"
executable="$PWD/$bundle/Contents/MacOS/next-gestures"
pkill -TERM -f "^$executable( |$)" || true

case "${1:-run}" in
  run) open -n "$bundle" ;;
  --verify)
    open -n "$bundle"
    for attempt in {1..15}; do
      if pgrep -f "^$executable( |$)" >/dev/null; then exit 0; fi
      sleep 1
    done
    printf '%s\n' "NextGestures did not start" >&2
    exit 1
    ;;
  --logs) exec "$executable" ;;
  --debug) exec lldb "$executable" ;;
  *) printf '%s\n' "Usage: $0 [run|--verify|--logs|--debug]" >&2; exit 2 ;;
esac
