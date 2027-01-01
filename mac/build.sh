#!/bin/bash
# Builds dist-mac/Lamp Studio.app on a Mac with Xcode (or its command line tools) installed:
#   npm run mac:build
# Steps: web app (expo export) -> hub bundle -> Node binary (pinned in mac/node-version, verified
# against nodejs.org's SHASUMS256.txt, cached in mac/.cache) -> icon -> swiftc -> bundle ->
# ad-hoc codesign -> dist-mac/Lamp Studio.zip. Nothing here needs an Apple account; an ad-hoc
# signed app runs on this Mac for good. `mac/install.sh` then copies it to /Applications.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME='Lamp Studio'
OUT=dist-mac
BUNDLE="$OUT/$APP_NAME.app"
CONTENTS="$BUNDLE/Contents"
NODE_VERSION="$(tr -d '[:space:]' < mac/node-version)"
VERSION="$(node -p "require('./package.json').version")"
BUILD="$(date +%Y%m%d%H%M)"
SKIP_WEB="${SKIP_WEB:-0}"   # SKIP_WEB=1 reuses dist-web/ and hub/dist/ from an earlier run

say() { printf '\n==> %s\n' "$*"; }

[ "$(uname -s)" = Darwin ] || { echo 'mac/build.sh runs on a Mac.' >&2; exit 1; }
command -v swiftc >/dev/null || { echo 'swiftc is missing: install Xcode or `xcode-select --install`.' >&2; exit 1; }
case "$(uname -m)" in
  arm64) NODE_ARCH=arm64 ;;
  x86_64) NODE_ARCH=x64 ;;
  *) echo "unsupported Mac architecture $(uname -m)" >&2; exit 1 ;;
esac

if [ ! -d node_modules ]; then
  say 'Installing dependencies'
  npm ci
fi

if [ "$SKIP_WEB" != 1 ] || [ ! -f dist-web/index.html ] || [ ! -f hub/dist/lamp-hub.mjs ]; then
  say 'Building the web app'
  npm run web:build
  say 'Building the hub'
  npm run hub:build
fi
[ -f dist-web/index.html ] || { echo 'dist-web/index.html is missing after the web build.' >&2; exit 1; }
[ -f hub/dist/lamp-hub.mjs ] || { echo 'hub/dist/lamp-hub.mjs is missing after the hub build.' >&2; exit 1; }

say "Node $NODE_VERSION ($NODE_ARCH)"
CACHE=mac/.cache
mkdir -p "$CACHE"
TARBALL="node-$NODE_VERSION-darwin-$NODE_ARCH.tar.gz"
NODE_BIN="$CACHE/node-$NODE_VERSION-$NODE_ARCH"
if [ ! -x "$NODE_BIN" ]; then
  curl -fsSL --retry 3 -o "$CACHE/$TARBALL" "https://nodejs.org/dist/$NODE_VERSION/$TARBALL"
  curl -fsSL --retry 3 -o "$CACHE/SHASUMS256-$NODE_VERSION.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  (cd "$CACHE" && grep " $TARBALL\$" "SHASUMS256-$NODE_VERSION.txt" | shasum -a 256 -c -)
  tar -xzf "$CACHE/$TARBALL" -C "$CACHE" "node-$NODE_VERSION-darwin-$NODE_ARCH/bin/node"
  mv "$CACHE/node-$NODE_VERSION-darwin-$NODE_ARCH/bin/node" "$NODE_BIN"
  rm -rf "$CACHE/node-$NODE_VERSION-darwin-$NODE_ARCH" "$CACHE/$TARBALL"
fi
"$NODE_BIN" --version >/dev/null

say 'Assembling the bundle'
rm -rf "$OUT"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources"
sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$BUILD/" mac/Info.plist > "$CONTENTS/Info.plist"
plutil -lint "$CONTENTS/Info.plist" >/dev/null
printf 'APPL????' > "$CONTENTS/PkgInfo"
cp "$NODE_BIN" "$CONTENTS/Resources/node"
chmod +x "$CONTENTS/Resources/node"
cp hub/dist/lamp-hub.mjs "$CONTENTS/Resources/lamp-hub.mjs"
cp -R dist-web "$CONTENTS/Resources/web"
cp mac/smooth-wifi.sh "$CONTENTS/Resources/smooth-wifi.sh"
chmod +x "$CONTENTS/Resources/smooth-wifi.sh"

say 'Icon'
ICONSET="$OUT/AppIcon.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" assets/icon.png --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" assets/icon.png --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$CONTENTS/Resources/AppIcon.icns"
rm -rf "$ICONSET"

say 'Compiling (swiftc)'
swiftc -O -swift-version 5 \
  -target "$(uname -m)-apple-macos14.0" \
  mac/Sources/main.swift \
  -framework AppKit -framework WebKit \
  -o "$CONTENTS/MacOS/$APP_NAME"

say 'Signing (ad-hoc, runs on this Mac for good)'
codesign --force --deep --sign - --identifier com.llmxmll.lampstudio.mac "$BUNDLE"
codesign --verify --deep --strict "$BUNDLE"

say 'Zip'
(cd "$OUT" && ditto -c -k --keepParent "$APP_NAME.app" "$APP_NAME.zip")
du -sh "$BUNDLE" "$OUT/$APP_NAME.zip"
say "Done: $BUNDLE  (install: bash mac/install.sh)"
