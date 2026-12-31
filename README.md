# Mit Bus und Tram durch München

Ride Munich's trams and buses through a 3D model of the city, in the browser. The city is made entirely from open data: surveyed buildings and terrain,
OpenStreetMap, and the timetables of MVG and MVV.

**[Play it: spiele.fam-bleher.de/tram](https://spiele.fam-bleher.de/tram/)** (in German)

![A blue tram on its way through the city](docs/images/tram.jpg)

| In the driver's cab | A bus at dusk |
|---|---|
| ![View from the driver's cab, with the next stops and a small map](docs/images/cab.jpg) | ![An articulated bus turns at dusk](docs/images/bus.jpg) |

- All 13 day tram lines, 4 night trams, 93 city bus lines and 56 regional ones around Munich, with the departures of a typical week
- Connections from stop to stop, with changes
- Other trams and buses on their way by the timetable, departure displays, traffic lights
- Sun, shadows and lamps by time of day and season
- Numbers on the houses, street lamps, shelters, benches, bicycle stands, hedges, fences and marked crossings where OpenStreetMap has them
- Sound of trams and buses, from recordings of real rides and sounds made in the browser
- Windows by the number of storeys, entrances of the underground, memorials with boards, and fountains
- Views from the cab, from a seat and from outside

What is real, what is guessed and what is missing is explained [for players](https://spiele.fam-bleher.de/tram/ueber.html) (in German) and
[in detail](docs/limitations.md). This is a private project without any connection to MVG, MVV or the other sources of data.

## Run it on your computer

You need Python 3.10 or newer, Node.js 22.18 or newer, and a browser with WebGL 2. The city data is not in this repository, you build it from the sources. Begin with
a short piece of one line:

    git clone https://github.com/tbleher/tramsim.git && cd tramsim
    python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
    .venv/bin/python tools/build_data.py --route 19:Karlsplatz:Max-Weber-Platz
    cd web && npm install && npm run dev

Then open the address that is shown, usually http://localhost:5173/.

`tools/build_data.py` without `--route` builds everything. That downloads about 5 GB, takes up to 11 GB of disk space in `raw/`, and about 20 minutes more for the
calculation. The result is about 200 MB.

The announcements are made separately, once the data is built: see the top of `tools/make_voice.py`. Without them the game runs, but nobody speaks.

`--route LINE` builds a whole line, and can be repeated: `--route 19 --route 100`. `--route LINE:FROM:TO` builds a piece of a tram line; names of stops are
matched from their beginning. Each run replaces the result of the one before, so name every line you want. Downloads are kept in `raw/`.

## Work with the code

    cd web
    npm run dev            # the page, reloads after every change
    npm test               # motion, timetable, traffic, and the built data
    npm run build          # checks the types and writes web/dist/
    npm run screenshot -- --line 19 --stop Karlsplatz --before 50

| Folder | Contents |
|---|---|
| `tools/build_data.py`, `tools/tramdata/` | Data build, one module per step |
| `tools/make_voice.py` | Recordings of the announcements |
| `tools/make_sounds.py` | Loops for the sound of the vehicles, cut from recordings (the results are in git) |
| `web/src/model/` | Rides, timetable, connections, traffic, lights, sun: pure functions, tested |
| `web/src/vehicles/` | Tram and buses, modelled in code |
| `web/src/scene/` | City, sky, signs, displays, the other vehicles |
| `web/src/ui/`, `web/src/main.ts` | Start page, controls, small and large map |
| `web/src/workers/` | Unpacking and painting the city, planning the traffic |
| `web/test/` | Tests |
| `docs/` | Documentation |

Where everything is depends only on the time. Rides, lights and the other vehicles are planned in advance and then follow the clock, so one can skip ahead, and test without
a browser.

- [docs/architecture.md](docs/architecture.md): how it works, and why it is made this way
- [docs/data-format.md](docs/data-format.md): the files of the city data
- [docs/limitations.md](docs/limitations.md): what is missing, simplified or guessed
- [docs/live-mode.md](docs/live-mode.md): what is known about live data
- [CHANGELOG.md](CHANGELOG.md), [CONTRIBUTING.md](CONTRIBUTING.md)

`CLAUDE.md` holds the instructions for Claude Code, with which this project is written.

An address can start a ride directly: `#line=0&t=120&view=seat`, with the number of the ride in `index.json`, seconds, and `cab`, `seat` or `outside`.
`&date=2027-06-21&light=21.5` sets the season and the light.

## Put it on a server

    cd web && npm run build

Copy `web/dist/` to any folder of a web server. It contains the city data, works in subfolders, and needs no program and no special settings on the server. Opening
`index.html` straight from the disk does not work.

`tools/deploy_web.sh` uploads over ssh so that a broken connection does no harm to the running version. Its target stands in `tools/deploy.env`, see
`tools/deploy.env.example`.

## Licence

The code is under the [MIT License](LICENSE). This does not cover the font of the signs, `web/src/scene/signfont.json` (SIL OFL 1.1), nor the city data and the pictures
made from it (`docs/images/`, `web/public/bilder/`), which keep the licences below.

## Data sources and licences

The repository contains no city data; the build downloads it from the publishers. Checked there on 2026-12-25:

| Data | Licence | Where it is stated |
|---|---|---|
| Buildings (LoD2), terrain (DGM1): Bayerische Vermessungsverwaltung | CC BY 4.0 | [product list](https://geodaten.bayern.de/opengeodata/json/opengeodata_datensaetze.json) (`produkt_lizenz`), [FAQ](https://www.geodaten.bayern.de/odd/m/3/html/faq.html) |
| Timetable: MVG | CC BY 4.0 | [Open Data München](https://opendata.muenchen.de/dataset/mvg-fahrplandaten-solldaten) |
| Timetable of the regional buses: Münchner Verkehrs- und Tarifverbund GmbH (MVV) | CC BY 4.0 | [MVV open data](https://www.mvv-muenchen.de/fahrplanauskunft/fuer-entwickler/opendata/index.html) (2026-12-28) |
| Map: OpenStreetMap contributors | ODbL 1.0 | [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) |
| Voice of the announcements: "Thorsten" by Thorsten Müller, spoken with Piper | CC0 1.0 | [Thorsten-Voice](https://github.com/thorstenMueller/Thorsten-Voice), [model card](https://huggingface.co/rhasspy/piper-voices/blob/main/de/de_DE/thorsten/medium/MODEL_CARD) |
| Sounds of the rides: [breiti](https://freesound.org/people/breiti/sounds/584385/), [krakenkraft](https://freesound.org/people/krakenkraft/sounds/562128/), [SKrafft](https://freesound.org/people/SKrafft/sounds/508428/) | CC0 1.0 | the pages of the recordings on Freesound |
| three.js | MIT | `web/public/lizenzen.html` |
| Noto Sans (sign letters) | SIL OFL 1.1 | [`signfont.LICENSE.txt`](web/src/scene/signfont.LICENSE.txt) |

Pictures in this file: © OpenStreetMap contributors; Bayerische Vermessungsverwaltung – www.geodaten.bayern.de (data changed); timetable MVG (data changed).

If you publish the game yourself, keep the credits visible: the footer of the page and `web/public/lizenzen.html`. ODbL is share-alike: what is derived from
OpenStreetMap in the city data stays under ODbL. Anybody who uses a published version may ask for that data or for the way it was made; `tools/` is the answer to that.
