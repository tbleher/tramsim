# Munich by tram

Pick a tram line, or a connection from one stop to another, take a seat, and ride through a 3D Munich in the browser. Built from open data:
LoD2 buildings, the DGM1 terrain model, OpenStreetMap, and the MVG timetable.

The result is a folder of static files. The web server runs no program of ours.

## Run it

    python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
    .venv/bin/python tools/build_data.py        # all 13 day and 4 night lines and 93 bus lines; downloads about 5 GB the first time
    cd web && npm install && npm run dev

`npm test` checks the motion and the built data.

## Put it on a server

    cd web && npm run build

Copy `web/dist/` to any folder that nginx or Apache serves. It includes the city data and works from a
subfolder. No special headers are needed: the chunk files are already compressed and the page unpacks them.
`tools/deploy_web.sh` does this for our own server, with settings for Apache from `tools/htaccess`.
Opening `index.html` straight from disk does not work; it has to come from a web server.

## More of the network

`--route LINE:FROM:TO` can be repeated, and `--route LINE` builds a whole line:

    .venv/bin/python tools/build_data.py --route 19 --route 17:Sendlinger:Max-Weber-Platz

Stop names are matched from their start. Each successful run replaces the previous output, so name every
line you want. Parsed building tiles are cached, so later runs take about ten minutes for all lines.

What is missing or simplified is listed in [LIMITATIONS.md](LIMITATIONS.md).

## How it works

`tools/build_data.py` cuts the city into 250 m squares. Each file holds the terrain grid, buildings, rails, trees,
bridge decks, and the ground as vector shapes. The page fetches the squares around the tram and along the next 900 m
of track, paints the ground in a worker (sharper when close), and drops what is far behind.

| File | Purpose |
|---|---|
| `tools/build_data.py` | Downloads and converts all source data |
| `tools/make_font.py` | Converts a font for the 3D stop names |
| `web/src/ride.ts` | Position and speed at any time, from the timetable |
| `web/src/world.ts`, `worker.ts`, `format.ts` | Streaming and decoding |
| `web/src/ptype.ts`, `tram.ts` | Model of the P 3.16 tram with trailer, and its movement along the track |
| `web/src/indicators.ts`, `blinkers.ts` | When vehicles use their indicators, and the lamps |
| `web/src/bellows.ts` | Flexible joints of buses and trams |
| `web/src/linegroups.ts` | Groups of lines on the start page, search by number |
| `web/src/minimap.ts` | The small map in the corner |
| `web/src/bus.ts`, `trail.ts` | Models of the articulated, the short and the very small bus, and how its rear follows the front |
| `web/src/geo.ts` | Real-world position, for the Street View link |
| `web/src/timetable.ts` | Departures for each kind of day, Munich time, public holidays |
| `web/src/daylight.ts`, `atmosphere.ts` | Position of the sun; sky, shadows, windows and lamps by time of day |
| `web/src/seasons.ts` | What the season changes: date for the sun, trees, grass |
| `web/src/traffic.ts`, `traffic-worker.ts`, `others.ts` | The other trams: planning, and drawing them |
| `web/src/driver.ts` | The driver |
| `web/src/shopsigns.ts` | Names of shops and public buildings on the facades |
| `web/src/journeys.ts`, `planner.ts` | Connections with changes from stop to stop, and their form on the start page |
| `web/src/departures.ts`, `displays.ts` | Departure displays at the stops |
| `web/src/sharpness.ts` | Fewer pixels on slow computers |
| `web/src/lights.ts`, `lightposts.ts` | Traffic lights: when they change, and how they look |
| `web/src/streetsigns.ts` | Street name signs |
| `web/src/signs.ts`, `letters.ts`, `main.ts` | Stop signs, 3D letters, page |

Links can start a ride directly: `#line=0&t=120&view=seat` (views: `cab`, `seat`, `outside`).

## Licence

The code is under the MIT License, see `LICENSE`. This does not cover the sign font `web/src/signfont.json` (SIL OFL 1.1)
or the city data, which keep the licences below.

## Data sources and licences

Checked on 2026-12-25 at the publishers:

| Data | Licence | Where it is stated |
|---|---|---|
| Buildings (LoD2), terrain (DGM1): Bayerische Vermessungsverwaltung | CC BY 4.0 | [product list](https://geodaten.bayern.de/opengeodata/json/opengeodata_datensaetze.json) (`produkt_lizenz`), [FAQ](https://www.geodaten.bayern.de/odd/m/3/html/faq.html) |
| Timetable: MVG | CC BY 4.0 | [Open Data München](https://opendata.muenchen.de/dataset/mvg-fahrplandaten-solldaten) |
| Map: OpenStreetMap contributors | ODbL 1.0 | [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) |
| three.js | MIT | `web/node_modules/three/LICENSE` |
| Noto Sans (sign letters) | SIL OFL 1.1 | font file |

Publishing, also commercially, is allowed if the credits stay visible: the footer of the page (on phones one line that opens it) and
`web/public/lizenzen.html`. ODbL is share-alike: the data derived from OpenStreetMap in the chunk files stays under ODbL,
and anyone who uses the published page may ask for that data or for the method used to make it. Publishing this repository,
or at least `tools/`, answers that.
