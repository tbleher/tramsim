#!/bin/sh
# Tests and builds the page and uploads it to a web server over ssh. HOST and ROOT, the folder there, come from
# tools/deploy.env (see deploy.env.example). Only that folder is touched.
#
# Every version of the city data has a folder of its own, data-<version>, and only index.html says which one is used
# (through the script it names). index.html goes last, when all the rest has arrived and is checked. So until then
# everybody plays the old version, however often the connection breaks. Run it again to go on with a broken upload.
#
# TARGET=/some/folder uploads to a folder on this computer instead, without tests, for trying it out.
set -eu
cd "$(dirname "$0")"
if [ -z "${TARGET:-}" ]; then
	[ -f deploy.env ] || { echo "Copy tools/deploy.env.example to tools/deploy.env and fill it in" >&2; exit 1; }
	. ./deploy.env
	: "${HOST:?missing in tools/deploy.env}" "${ROOT:?missing in tools/deploy.env}"
fi
TRIES=${TRIES:-30} PAUSE=${PAUSE:-20}
export RSYNC_RSH="ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=3"
if [ -n "${TARGET:-}" ]; then ROOT=$TARGET DEST=$TARGET; on_server() { sh -c "$1"; }
else DEST=$HOST:$ROOT; on_server() { $RSYNC_RSH "$HOST" "$1"; }; fi

again() {       # a command that may fail because of the connection
	n=1
	until "$@"; do
		[ $n -lt $TRIES ] || { echo "Gave up after $n tries. The old version is still online; run this again later." >&2; exit 1; }
		n=$((n + 1)); echo "$(date +%T) connection broken, try $n of $TRIES"; sleep $PAUSE
	done
}

cd ../web
test -s public/data/index.json || { echo "No city data: run tools/build_data.py first" >&2; exit 1; }
test -d public/voice || { echo "No announcements: run tools/make_voice.py first" >&2; exit 1; }
[ -n "${TARGET:-}" ] || WHOLE=1 npm test          # also fails if lines are missing
DATA=data-$(sha1sum public/data/index.json | cut -c1-10)
VITE_DATA=$DATA/ npm run build
rm -r dist/data
cp -a public/data "dist/$DATA"          # keeps the dates
cp ../tools/htaccess dist/.htaccess

echo "Uploading $DATA"
again on_server "mkdir -p '$ROOT'"
# start from a copy of the newest data on the server: then only what is different has to be sent
again on_server "cd '$ROOT' && { [ -d '$DATA' ] || { old=\$(ls -dt data data-* 2>/dev/null | head -n 1); [ -z \"\$old\" ] || { rm -rf copying && cp -a \"\$old\" copying && mv copying '$DATA'; }; }; }"
send() {        # by content, not by date
	rsync -rtc --delete --stats --timeout=120 --chmod=D755,F644 "dist/$DATA/" "$DEST/$DATA/" | grep -E "files transferred|bytes sent" &&
	rsync -rtc --timeout=120 --chmod=D755,F644 --exclude /index.html --exclude "/$DATA" dist/ "$DEST/"
}
again send
# compare the contents of everything before anybody gets to see it
left=$(rsync -rcn --delete --timeout=120 --out-format=%n "dist/$DATA/" "$DEST/$DATA/" && rsync -rcn --timeout=120 --out-format=%n --exclude /index.html dist/ "$DEST/") ||
	{ echo "Could not compare the files, the old version stays online; run this again" >&2; exit 1; }
[ -z "$left" ] || { echo "Files on the server still differ, the old version stays online:" "$left" >&2; exit 1; }
again rsync -t --timeout=40 --chmod=F644 dist/index.html "$DEST/"
echo "$DATA is online"

# Pages that are still open go on with the version before, so that one is kept. Assets get a new date with every upload:
# old ones are no longer used.
again on_server "cd '$ROOT' && touch '$DATA' && ls -dt data data-* 2>/dev/null | tail -n +3 | xargs -r rm -r -- && find assets -type f -mtime +30 -delete"
