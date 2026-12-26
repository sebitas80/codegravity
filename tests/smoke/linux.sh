#!/bin/bash
# Opens the installed app on a virtual screen, uses its window's buttons and checks its settings.
set -e
if [ -z "$INSIDE" ]; then INSIDE=1 exec dbus-run-session -- xvfb-run -a -s '-screen 0 1500x1000x24' bash "$0"; fi
source "$(dirname "$0")/prepare.sh"
echo -n test | gnome-keyring-daemon --unlock --components=secrets >/dev/null
openbox & sleep 1

CodeGravity > out/app.log 2>&1 & app=$!
window=$(timeout 60 xdotool search --sync --onlyvisible --name '^CodeGravity$' | head -1)
sleep 10
import -window root out/open.png
size() { xdotool getwindowgeometry --shell "$window" | grep -E 'WIDTH|HEIGHT' | tr '\n' ' '; }
eval "$(xdotool getwindowgeometry --shell "$window")"; before=$(size)
press() { xdotool mousemove $((X + WIDTH - $1)) $((Y + 16)) click 1; sleep 3; }
press 69; after=$(size); import -window root out/maximized.png
echo "size: $before -> $after"; [ "$before" != "$after" ]
eval "$(xdotool getwindowgeometry --shell "$window")"
kill -0 $app
press 23
if kill -0 $app 2>/dev/null; then echo 'FAIL the X does not close it'; import -window root out/not-closed.png; exit 1; fi
echo 'PASS maximizes and closes with its buttons'
node check.mjs work/cfg
