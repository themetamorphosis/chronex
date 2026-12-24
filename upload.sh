#!/usr/bin/env bash
# For the owner of the project: adds the newest EUR/USD days to your prices and uploads them as the ready-made files.
#   ./upload.sh                  get the new days from Dukascopy, then upload what changed
#   ./upload.sh --no-download    only upload what you have
set -eu
cd "$(dirname "$(readlink -f "$0")")"

# The tests change these. Normally none of them is set.
data=${CHRONEX_DATA:-data}
app=target/release/chronex
release=eurusd-ready
share=$data/share

if [ "${1:-}" != --no-download ]; then
    "$app" download EUR_USD --data "$data" --pause 2 || {
        echo "Nothing was uploaded. Dukascopy may be refusing you: try again in a few hours. Finished days are kept."
        exit 1
    }
fi
"$app" share --data "$data"

# Only what is new since the last upload that worked.
newer=()
[ -f "$share/.uploaded" ] && newer=(-newer "$share/.uploaded")
mapfile -t files < <(find "$share" -name 'EUR_USD_*.csv.gz' "${newer[@]}" | sort)
if [ ${#files[@]} = 0 ]; then
    echo "Nothing new to upload."
    exit 0
fi
started=$(mktemp)
trap 'rm -f "$started"' EXIT
gh release upload "$release" "${files[@]}" --clobber
# The list last: until then, the app notices that a file doesn't fit to it.
gh release upload "$release" "$share/EUR_USD_years.txt" --clobber
mv "$started" "$share/.uploaded"
echo "Uploaded ${#files[@]} files. Everyone gets the new days with Price data, Ready-made file, Download."
