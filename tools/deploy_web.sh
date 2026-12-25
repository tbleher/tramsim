#!/bin/sh
# Tests and builds the page and uploads it to the games site, folder /tram/. Does not touch the landing page.
set -eu
HOST=spiele-fam-bleher@spiele.fam-bleher.de
ROOT=/srv/www/spiele.fam-bleher.de/tram
cd "$(dirname "$0")/../web"
test -s public/data/index.json || { echo "No city data: run tools/build_data.py first" >&2; exit 1; }
npm test
npm run build
cp ../tools/htaccess dist/.htaccess
# The page and the index of the data go last, so nobody gets a new page with old files.
# Only then, and only inside the game's own folder, old files are deleted.
rsync -rt --chmod=D755,F644 --exclude /index.html --exclude /data/index.json dist/ "$HOST:$ROOT/"
rsync -rt --chmod=F644 dist/data/index.json "$HOST:$ROOT/data/"
rsync -rt --chmod=F644 dist/index.html "$HOST:$ROOT/"
rsync -rt --delete --stats --chmod=D755,F644 dist/ "$HOST:$ROOT/"
