#!/bin/bash
# macOS uygulamasını üretir: dist/Rclone İndirici.app
# Electron'un resmi "elle dağıtım" yöntemi: Electron.app kopyalanır, kod Resources/app içine konur.
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules/electron/dist/Electron.app ] || npm install
APP="dist/Rclone İndirici.app"
rm -rf "$APP"
mkdir -p dist
cp -R node_modules/electron/dist/Electron.app "$APP"
RES="$APP/Contents/Resources"
rm -f "$RES/default_app.asar"
mkdir -p "$RES/app"
cp -R src package.json "$RES/app/"
[ -d vendor ] && cp -R vendor "$RES/vendor" || true
PL="$APP/Contents/Info.plist"
plutil -replace CFBundleName -string "Rclone İndirici" "$PL"
plutil -replace CFBundleDisplayName -string "Rclone İndirici" "$PL"
plutil -replace CFBundleIdentifier -string "com.imozcan.rclone-indirici" "$PL"
plutil -replace CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$PL"
plutil -remove ElectronAsarIntegrity "$PL" 2>/dev/null || true
[ -f build/icon.icns ] && cp build/icon.icns "$RES/electron.icns"
xattr -cr "$APP"
codesign --force --deep -s - "$APP"
echo "Hazır: $APP"
