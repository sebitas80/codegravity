#!/bin/bash
# Opens the app of the disk image and checks its settings.
set -e
source "$(dirname "$0")/prepare.sh"
hdiutil attach ../../app/*.dmg -nobrowse -mountpoint work/disk
cp -R work/disk/CodeGravity.app work/ && hdiutil detach work/disk
lipo -archs work/CodeGravity.app/Contents/MacOS/CodeGravity
codesign --verify --deep --strict work/CodeGravity.app && echo 'PASS its signature is whole'

work/CodeGravity.app/Contents/MacOS/CodeGravity > out/app.log 2>&1 & app=$!
sleep 20
screencapture -x out/open.png || true
kill -0 $app && echo 'PASS it stays open'
kill $app
node check.mjs work/cfg
