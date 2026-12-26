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
# Opens README.md from the explorer, writes in it and saves.
eval "$(xdotool getwindowgeometry --shell "$window")"
xdotool mousemove $((X + 134)) $((Y + 134)) click 1; sleep 5
xdotool mousemove $((X + 600)) $((Y + 200)) click 1; sleep 1
xdotool key ctrl+Home; xdotool type 'edited '; sleep 1; import -window root out/editing.png
xdotool key ctrl+s; sleep 2
grep -q '^edited # Hello' work/project/README.md && echo 'PASS edits and saves a file' || { cat work/project/README.md; exit 1; }

# Two documents, for the pictures: this system's web view isn't the one of Windows.
eval "$(xdotool getwindowgeometry --shell "$window")"
xdotool mousemove $((X + 134)) $((Y + 156)) click 1; sleep 8; import -window root out/word.png
xdotool mousemove $((X + 134)) $((Y + 178)) click 1; sleep 8; import -window root out/powerpoint.png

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
