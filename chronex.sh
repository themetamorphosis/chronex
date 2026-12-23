#!/usr/bin/env bash
# Starts chronex and opens it in a window of its own. Closing the terminal window stops it.
#   ./chronex.sh           download the newest prices (once a day), start, open
#   ./chronex.sh install   put a chronex icon on the desktop and in the app menu
set -u
here=$(dirname "$(readlink -f "$0")")
cd "$here" || exit 1

# The tests change these. Normally none of them is set.
data=${CHRONEX_DATA:-data}
port=${CHRONEX_PORT:-8080}
browser=${CHRONEX_BROWSER:-}
app=target/release/chronex
url=http://127.0.0.1:$port

if [ "${1:-}" = install ]; then
    entry="[Desktop Entry]
Type=Application
Name=chronex
Comment=Manual backtesting of EUR/USD and XAU/USD
Exec=\"$here/chronex.sh\"
Icon=$here/chronex.svg
Terminal=true
Categories=Office;Finance;"
    menu=${XDG_DATA_HOME:-$HOME/.local/share}/applications
    desktop=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")
    for folder in "$menu" "$desktop"; do
        mkdir -p "$folder" && printf '%s\n' "$entry" >"$folder/chronex.desktop" && chmod +x "$folder/chronex.desktop" || exit 1
        echo "Made $folder/chronex.desktop"
    done
    # GNOME starts an icon on the desktop only if it is marked as trusted.
    gio set "$desktop/chronex.desktop" metadata::trusted true 2>/dev/null ||
        echo "If the desktop icon doesn't start: right-click it and choose Allow Launching."
    exit 0
fi

# Brave, Chrome, Chromium and Edge can show it without tabs and address bar. Others open a tab.
# A session of its own, so that closing the terminal doesn't close the browser.
open_app() {
    local program
    if [ -n "$browser" ]; then
        setsid "$browser" "$url" >/dev/null 2>&1 &
        return
    fi
    for program in brave-browser brave google-chrome google-chrome-stable chromium chromium-browser microsoft-edge; do
        if command -v "$program" >/dev/null; then
            setsid "$program" --app="$url" >/dev/null 2>&1 &
            return
        fi
    done
    setsid xdg-open "$url" >/dev/null 2>&1 &
}

# Keeps the window open, so that the message can be read.
wait_for_enter() {
    [ -t 0 ] && read -rp "Press Enter to close this window. "
}

running() {
    curl --silent --fail --noproxy '*' --max-time 2 "$url/api/symbols" 2>/dev/null | grep -q '^\['  # Empty without prices.
}

# Once a day, after it worked. The day is counted like the download counts it, in UTC.
downloaded=$data/.downloaded
# Those that have prices. The others weren't wanted.
pairs() {
    (cd "$data/history" 2>/dev/null && ls ./*_M1.csv.gz 2>/dev/null) | sed 's|^\./||; s|_M1\.csv\.gz$||'
}
due() {
    # Without any prices the app itself asks how much to fetch.
    [ -n "$(pairs)" ] && [ "$(cat "$downloaded" 2>/dev/null)" != "$(date -u +%F)" ]
}
download() {
    echo "Downloading the newest prices. To skip this, press Ctrl+C."
    local day stopped=
    day=$(date -u +%F)
    # Ctrl+C ends only the download.
    trap 'stopped=yes' INT
    if "$app" download $(pairs) --data "$data" ${CHRONEX_SOURCE:+--source "$CHRONEX_SOURCE" --retry-wait 0}; then
        echo "$day" >"$downloaded"
    else
        echo "The download didn't finish${stopped:+, because you stopped it}. It is tried again at the next start."
    fi
    trap - INT
}

if [ ! -x "$app" ] || [ ! -f web/dist/index.html ]; then
    echo "Building the app. This happens only the first time."
    make build || { wait_for_enter; exit 1; }
fi

if running; then
    if due; then
        download
        echo "chronex is already running and shows new prices after a restart: close its window and start it again."
        open_app
        wait_for_enter
    else
        open_app
    fi
    exit 0
fi

due && download

"$app" serve --data "$data" --port "$port" ${CHRONEX_SOURCE:+--source "$CHRONEX_SOURCE"} &
server=$!
trap 'kill $server 2>/dev/null' EXIT
trap 'exit 0' INT TERM HUP
until running; do
    if ! kill -0 "$server" 2>/dev/null; then
        echo "chronex didn't start."
        wait_for_enter
        exit 1
    fi
    sleep 0.2
done
open_app
echo "Close this window to stop chronex."
wait "$server" || { echo "chronex stopped with a problem."; wait_for_enter; exit 1; }
