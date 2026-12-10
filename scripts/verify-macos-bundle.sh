#!/usr/bin/env bash
# Verify a built NextGestures.app / .dmg: signature, hardened runtime, Gatekeeper, notarization ticket.
# Usage: scripts/verify-macos-bundle.sh [path/to/NextGestures.app | path/to.dmg]
set -uo pipefail

target="${1:-$(ls -d target/*/release/bundle/macos/*.app target/release/bundle/macos/*.app 2>/dev/null | head -n1)}"
[ -n "$target" ] && [ -e "$target" ] || { echo "no bundle found; pass a .app or .dmg path" >&2; exit 2; }

fail=0
step() { printf '\n== %s\n' "$1"; }
run() { "$@" || fail=1; }

app="$target"
if [[ "$target" == *.dmg ]]; then
  step "dmg signature"
  run codesign --verify --strict --verbose=2 "$target"
  mnt="$(mktemp -d)"
  hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$target" >/dev/null || exit 2
  trap 'hdiutil detach "$mnt" >/dev/null 2>&1' EXIT
  app="$(ls -d "$mnt"/*.app | head -n1)"
fi

step "app signature (deep, strict)"
run codesign --verify --deep --strict --verbose=2 "$app"

step "signing details (look for Authority=Developer ID Application, flags=runtime, TeamIdentifier)"
codesign -dvv "$app" 2>&1 | grep -E 'Identifier|Authority|TeamIdentifier|flags|Runtime' || true

step "entitlements"
codesign -d --entitlements - "$app" 2>&1 | tail -n +2

step "architectures"
lipo -archs "$app/Contents/MacOS/"* 2>&1 || true

step "Gatekeeper assessment"
run spctl --assess --type execute --verbose=4 "$app"

# Tauri notarizes and staples the .app; the dmg wrapper itself is not stapled, which is fine
# because Gatekeeper checks the app inside it.
step "notarization ticket (stapled to the app)"
run xcrun stapler validate "$app"
if [[ "$target" == *.dmg ]]; then
  step "dmg ticket (informational)"
  xcrun stapler validate "$target" || echo "dmg not stapled (ok: the app inside is)"
fi

[ "$fail" -eq 0 ] && echo $'\nALL CHECKS PASSED' || echo $'\nSOME CHECKS FAILED (expected for unsigned/un-notarized builds)'
exit "$fail"
