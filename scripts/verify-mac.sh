#!/bin/bash
# Validate what a user downloads, including the stapled ticket when offline.
set -euo pipefail
archive=${1:?Pass a macOS release ZIP}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ditto -x -k "$archive" "$work"
app="$work/Opensky.app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = app.opensky.desktop
test -n "$(/usr/libexec/PlistBuddy -c 'Print :NSMicrophoneUsageDescription' "$app/Contents/Info.plist")"
for target in "$app" "$app/Contents/Frameworks/Opensky Helper.app" "$app/Contents/Frameworks/Opensky Helper (Renderer).app"; do
  codesign --display --entitlements - --xml "$target" > "$work/entitlements.plist"
  test "$(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.device.audio-input' "$work/entitlements.plist")" = true || {
    echo "Missing microphone entitlement in $target" >&2
    exit 1
  }
done
codesign --verify --deep --strict --verbose=1 "$app"
for server in whisper/whisper-server llama/llama-server; do
  codesign --verify --strict "$app/Contents/Resources/$server"
  grep -F '(runtime)' <<< "$(codesign --display --verbose=4 "$app/Contents/Resources/$server" 2>&1)"
done
test -s "$app/Contents/Resources/whisper/ggml-base-q5_1.bin"
signature=$(codesign --display --verbose=4 "$app" 2>&1)
grep -F 'Authority=Developer ID Application:' <<< "$signature"
grep -F '(runtime)' <<< "$signature"
xcrun stapler validate "$app"
spctl --assess --type execute --verbose=2 "$app"
shasum -a 256 "$archive"
