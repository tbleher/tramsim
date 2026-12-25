# Munich by tram

Pick a tram line, take a seat, and ride through a 3D Munich in the browser. Built from open data:
LoD2 buildings, the DGM1 terrain model, OpenStreetMap, and the MVG timetable.

The result is a folder of static files. The web server runs no program of ours.

## Run it

    python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
    .venv/bin/python tools/build_data.py        # full line 19; downloads about 1.8 GB the first time
    cd web && npm install && npm run dev

`npm test` checks the motion and the built data.

## Put it on a server

    cd web && npm run build

Copy `web/dist/` to any folder that nginx or Apache serves. It includes the city data and works from a
subfolder. No special headers are needed: the chunk files are already compressed and the page unpacks them.
Opening `index.html` straight from disk does not work; it has to come from a web server.

## More of the network

`--route LINE:FROM:TO` can be repeated, and `--route LINE` builds a whole line:

    .venv/bin/python tools/build_data.py --route 19 --route 17:Sendlinger:Max-Weber-Platz    # line 17: not tried yet

Stop names are matched from their start. Each successful run replaces the previous output, so name every
line you want. Parsed building tiles are cached, so later runs take one to two minutes.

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
| `web/src/tram.ts`, `signs.ts`, `main.ts` | Tram model, stop signs, page |

Links can start a ride directly: `#line=0&t=120&view=seat` (views: `cab`, `seat`, `outside`).

## Data sources

- Buildings and terrain: Bayerische Vermessungsverwaltung, www.geodaten.bayern.de
- Map: © OpenStreetMap contributors, ODbL
- Timetable: MVG (GTFS)
- Sign letters: Noto Sans, SIL Open Font License 1.1

**Before publishing:** confirm on the Bavarian OpenData portal that LoD2 and DGM1 are CC BY and not CC BY-ND (which
rules out sharing converted data), and check the terms of the MVG feed.
