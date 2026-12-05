#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

bundle="target/debug/bundle/macos/NextGestures.app"
executable="$PWD/$bundle/Contents/MacOS/next-gestures"
case "${1:-}" in
  --reset-permissions)
    # 清掉旧签名留下的授权条目（开关显示已开启但实际无效）
    tccutil reset All com.nextgestures.app
    exit 0
    ;;
  --reveal)
    open -R "$bundle"
    exit 0
    ;;
  --recording-smoke)
    if [[ ! -x "$executable" ]]; then
      printf '%s\n' 'Build the debug app with ./script/build_and_run.sh --verify first.' >&2
      exit 1
    fi
    smoke_log="$(mktemp -t nextgestures-recording)"
    trap 'rm -f "$smoke_log"; open "$bundle"' EXIT
    pkill -TERM -f "^$executable( |$)" || true
    open -n -W --stderr "$smoke_log" "$bundle" --args --recording-smoke
    cat "$smoke_log"
    grep -qx 'recording smoke passed' "$smoke_log"
    exit 0
    ;;
esac

if [[ -z "${DEVELOPER_DIR:-}" && -d /Applications/Xcode.app/Contents/Developer ]]; then
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi
export MACOSX_DEPLOYMENT_TARGET=12.0

if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  identities="$(security find-identity -v -p codesigning | awk '/"Apple Development:/{print $2}')"
  if [[ -n "$identities" && "$identities" != *$'\n'* ]]; then
    export APPLE_SIGNING_IDENTITY="$identities"
  fi
fi

npm run tauri build -- --debug --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
if [[ -n "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  codesign --verify --strict "$bundle"
fi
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
  *) printf '%s\n' "Usage: $0 [run|--verify|--recording-smoke|--logs|--debug|--reset-permissions|--reveal]" >&2; exit 2 ;;
esac
