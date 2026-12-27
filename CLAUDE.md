# Tram simulation Munich

Ride a Munich tram line through a 3D city in the browser. Three.js client in `web/`, Python data pipeline in
`tools/`. See `README.md` for setup, deployment and file overview.

## Working rules

- **Commit automatically after each change**, without asking. Run the checks below first. Do not push unless asked.
- **Keep this file up to date**: record every significant change here (features, architecture, data, decisions).
- All text in the user interface is **German**. Code, comments and documentation are English.
- The server only serves static files. Never add anything that needs a running program there.
- Do not commit `raw/`, `web/public/data/` or `web/dist/` (large, generated).

## Checks

    cd web && npm test && npm run build

The tests also check the built data: timing, slopes, chunk files, and that nothing blocks the tram. They skip those
parts if no data was built. After changes to rendering, also look at screenshots in Chrome.

## Decisions and things to know

- Coordinates: UTM32 (EPSG:25832) minus an origin; x east, y north, z height. three.js uses (x, z, -y).
- The chunk format is defined twice: `write_chunk()` in `tools/build_data.py` and `web/src/format.ts`. Change both,
  and rebuild the data.
- Chunks are gzip files unpacked in the page, so the web server needs no configuration.
- The tram's position is a pure function of time (`web/src/ride.ts`), planned from the timetable.
- The track comes from the OSM route relation, checked against the MVG shape, smoothed with a spline. Line 29 has no
  relation: it uses the MVG shape, and where that leaves the mapped rails, the track of another line (`repair()`).
- Bridges and underpasses (`Bridges` in `tools/build_data.py`). DGM1 has no bridges and LoD2 models them as solid
  blocks (function code 53001).
  - Tram on the bridge: own deck between the abutments, LoD2 block removed. OSM sometimes tags only a tunnel for what
    passes below; then the LoD2 footprint is used.
  - Bridge above the tram: no own deck, LoD2 block thinned to a slab, ground below levelled.
  - Road tagged as a tunnel below the tram, while DGM1 shows an open trench: the tram gets a deck (`passages`).
  - DGM1 can leave cones of earth on roads below a bridge; roads there are levelled too.
  - Ends of decks and strips are searched on the terrain (`_axis`): decks take the higher even ground, dug-out strips the lower.
  - Stairs and shafts beside the track leave holes below the rails; `_fill_holes()` closes them.
  - No parapet where another deck runs alongside.
  - Tram in an underpass (`tunnel=yes`): DGM1 shows the embankment on top, so it is dug out and gets a lid.
  - Other buildings across the track are opened up to a clear height.
  - A solid bridge without lower corners near the track would keep blocking it: `thin()` builds a slab from its roof.
- Chunk positions are int16 at 1/64 m, so nothing may reach more than 512 m out of its chunk; huge roofs are cut up.
- Parsed LoD2 tiles are cached as `raw/lod2/*.pickle`; raise `PARSER` when changing `parse_tile()`.
- Lines are built together, so shared chunks exist once; the default of `--route` is all 13 day lines, 4 night lines (`NIGHT_LINES`) and
  93 bus lines (`BUS_LINES`). Keep buses last: tests and `#line=` count the rides.
- In the build, ask `dwithin()` of a prepared geometry instead of comparing `distance()`: up to 50 times faster on city-wide lines.
  A build must give the same files each time; compare checksums after changes for speed. It takes about 15 minutes without downloads.
- `npm run build` copies the data into `dist/`: after a data build run it again before looking at the preview.
- The build writes to `web/public/data.new` and swaps at the end. Check its exit code, not only its output.
- The terrain is processed tile by tile and OSM is queried in strips, to keep memory and queries small.
- The tram is a Munich P 3.16 with p 3.17 trailer (`web/src/ptype.ts`), modelled in code from published dimensions and
  photos. No photo, logo or coat of arms is copied; keep it that way. The body is a surface in (u, y), u running round the
  outline, with real window openings. Avoid three's `ShapeGeometry` on it: it drops points along curved parts.
- Driver (`web/src/driver.ts`): modelled in code, six invented people, dark blue uniform without any emblem; not animated.
  Hidden in our own tram in the cab view, where the camera is in the driver's place. Distant simple trams have none.
- Street name signs (`street_signs()`, `web/src/streetsigns.ts`): names and crossings are from OSM, the positions are
  guessed: a free corner next to the kerbs, for crossings within 60 m of a line. They sit in the chunk header (`signs`);
  the client draws each chunk's names on one texture and keeps it only within about 200 m.
- Shop names (`shops()`, `nearby()`, `shop_signs()`; drawn by `web/src/shopsigns.ts`): from OSM, as boards on the
  nearest free facade of the LoD2 buildings within 70 m of a line, in the chunk header (`shops`). Offices, surgeries and
  shops below ground are left out. They are always shown, on the user's wish.
  Letters come from `signfont.json`; names with others are left out (add them in `tools/make_font.py`).
- Traffic lights: `tram_signals()` and `car_lights()` place them, stored per ride in `line_*.json` (`lights`), so only
  crossings of the current line have them. OSM knows where lights exist; posts and sides are derived from the roads.
  `web/src/lights.ts` computes their state purely from the ride time: they follow the tram, which never waits at one.
  Pedestrian lights are left out on purpose. `web/src/lightposts.ts` draws them.
- Departures: `times_*.json` per ride holds all trips for Monday to Sunday and "Feiertag" (`timetable()`; read by
  `web/src/timetable.ts`), loaded when the line is chosen. Each line uses its own typical week (`typical_days()`): the
  regular week with most trips along the built route, because building sites change the timetable. Only trips over
  the built route are offered, whole or in part (`on_route()`): a profile in `times_*.json` has the stop where it begins (`first`)
  and its length says where it ends; diversions are left out. Trips that leave the route near its end and go on (55 to Putzbrunn,
  16 to St. Emmeram) have their real destination in `beyond` and vanish where they leave it. Everywhere except in `Ride` and `main.ts`
  after boarding, stops are counted along the whole route; `withTrip()` cuts the stops down to those of the trip. If at least 20 trips a day between the same ends leave
  out some stops, they are a ride of their own, a variant (`line_50_0b.json`): line 50 skips Feringastraße Ost and its detour on
  Sundays and holidays. Variants come last in `index.json`; the start page shows one card per direction for all of them (`rideCard()`). Times after midnight belong to the day
  before and count beyond 24 h. MVG files trips of the small hours under the new day (all of N17 to N27, some of line 29);
  `load_gtfs()` moves them to the evening before. The page changes the day at 4:30 (`DAWN`), between the last night trams
  and the first day trams. These overlap, so other trams and displays use `tripsAround()`: the day, the night before and
  the next morning. The list of departures names the night ("Nacht auf Samstag"). The holiday rules exist twice: `holidays()` in Python and `isHoliday()` in the client.
  The times in `line_*.json` (the trip nearest noon) are only used with `#line=`.
- Light: `web/src/daylight.ts` (pure: position of the sun, palette by its height, share of lit windows) and
  `web/src/atmosphere.ts` (sky, fog, sun, lamps). The season is that of today or the one chosen, whatever the weekday.
  - Sun with shadows and lamps are never on together, to spare the graphics card; the switch is at sunset.
  - The sun is three's `SunLight` add-on: two shadow maps that follow the view, up to 600 m (`SHADOWS`), fading out there.
    Costs about 6 % of the frame rate compared with one map of 130 m around the tram, whose edge was visible on walls.
  - Measure frame rates with one page at a time, alternating versions: other programs on the computer change them a lot.
  - Windows are drawn by the wall shader (`withWindows`) in a fixed grid, only at night; the data has no windows.
  - Street lamps are invented: one every 32 m above the track; only the 8 nearest are real lights.
  - The saloon light is part of the tram's shader (`lit()` in `ptype.ts`), not a light source.
  - Seasons (`web/src/seasons.ts`, pure): a fixed date for the sun, looks of the trees, colours of the green ground. Choice
    "Jahreszeit" on the start page; not remembered. Changing it drops the loaded chunks, which come back from the cache.
    Bare trees have no more triangles than leafy ones; `thickened()` widens distant branches against flicker.
    Frame times in the woods of line 25: summer as before (27 ms), winter faster (about 23 ms).
  - `#line=10&t=600&date=2027-06-21&light=21.5` shows a ride in another season and at a fixed time of day.
- Other trams: `planTraffic()` in `web/src/traffic.ts` plans them before the ride in a worker (`traffic-worker.ts`, loads
  each line once, only those near the ride, about 2.3 MB compressed; plans in 1 to 2 s). They follow the timetable; a tram that would touch ours
  or another one runs up to 150 s earlier or later for the whole ride, or is left out if nothing fits. Nobody reacts
  during the ride, so positions stay a pure function of time and skipping works. Our own tram is never changed.
  - `web/src/others.ts` draws them: full model within 110 m, instanced boxes up to 650 m. All `Tram`s share geometry.
  - Lights of our ride also go with other trams on the same crossing in our direction or against it (`passes`), not
    with trams crossing our way.
- Published at `https://spiele.fam-bleher.de/tram/` by `tools/deploy_web.sh` (tests, build, rsync over ssh): **only when
  the user says so**. It touches only that folder. The tile on the landing page is in
  `~/coding/godot/landing` (own repository, uploaded by its `deploy.sh`); its picture needs the credits in the footer there. `tools/htaccess` sets caching and compresses JSON there.
  - Old and new chunks do not fit together (their names count from `origin`, which moves with new lines). So each version of the data goes
    into its own folder `data-<hash>`, built into the page by `VITE_DATA`; `index.html` is replaced last, after a comparison of
    all contents, and switches everything at once. The new folder starts as a copy of the one before, made on the server, so only changes are sent. The version before is kept for pages that are open. Broken connections are tried again.
    `TARGET=/some/folder tools/deploy_web.sh` tries it out on this computer.
  - `cells` in `index.json` are the 500 m squares each line runs through; `linesNear()` picks by them the lines to load. The plan must stay
    the same as with all lines (there is a test), only their numbers have to be put back (`renumber()`).
- Resolution (`web/src/sharpness.ts`): 60 to 100 % of the full width, by the mean frame time. It ignores the first seconds
  after boarding and skipping, when loading makes every computer slow, and tries more pixels again when there is room;
  failed tries become rarer. `tramsim.hold(1)` in the console fixes it for measurements, `hold(0)` releases it.
- Turning loops: `Rails` and `add_loops()` search the way from each last stop to the first stop of the opposite direction
  in the tram tracks of OSM and append it to the path (`turn` in `line_*.json` is its end; `s` of the stops counts from
  the start of the longer path). Rides go on through the loop; stops, arrivals and departures do not include it.
  Where a ride ends exactly where the next one starts there is no `turn`. Other trams wait there for their next trip
  (`since` in `traffic.ts`); the timetable has no `block_id`, so who takes which trip is guessed (`follows()`).
- Buses: lines 50 to 64 and 100, 61 city lines, X36, X80, O7 and 15 night lines (`BUS_LINES`; `bus: true` in `index.json` and `line_*.json`).
  - `bus_path()` guesses the lane from OSM's road middle and lane counts: the rightmost lane, the leftmost of the own direction
    before a left turn, shifted smoothly; `drivable()` widens bends to 9.5 m radius where there is room. `along()` finds the
    stops on routes that pass a place twice (Odeonsplatz).
  - Where no OSM route has the length and course of the MVG shape, `match_roads()` takes the shape itself (it lies on OSM's
    roads) and the tags of the road below it.
  - Road bridges carry the bus (`Bridges.road()`). `_bus_decks()` builds one deck from ramp to ramp where there was none
    (above the tram) or several uneven ones. Its tunnels are opened up like those of the trams (`dug`); trams and buses above
    them run on the lid, which also covers the ramp where a bus crosses there. Trenches of pedestrian underpasses across
    the road are filled.
  - DGM1 includes railway bridges above roads and old building pits: `_even_road()` levels steep humps and hollows of the bus
    lanes and lets the road dip below low bridges.
  - If the MVG shape would need more than 75 km/h between stops (line 50), the usual OSM route is taken.
  - Never buffer the union of all bus lanes at once, it takes many minutes: `widened()`.
  - `ease()` runs last and spreads steps where the lanes meet bridges, lids and dug-out roads over the ground before them. Tunnels
    are dug out along the bus lane where the road bends just outside (`lanes` in `_axis()`, `_dig_mouths()`). `drive()` is the height of a bus.
  - Where MVG does not know the road, its shape is a straight line across country (132, 159): `on_roads()` takes the way of the OSM route there.
    `with_ends()` also asks for routes of other companies (X80 has no operator in OSM).
  - `road_marks()` adds kerbs, lane lines, stop lines and the asphalt the bus needs, only within 120 m of a bus line (ground
    kinds `kerb`, `dashes`, `marking`).
  - `ENDS` names the ends of the whole route where building sites make a shorter course the most used one. `SWAPPED` corrects two platforms
    whose places are exchanged in the MVG data. `with_ends()` adds what the MVG shape lacks at its ends, from OSM; a shape that
    turns back on itself is replaced by the OSM route, or, if none fits as a whole, only the detour by the way of any line there (N40).
  - Length of the buses, told by the user (2026-12-27): lines that come at least every 10 minutes at best have long buses, those with 20
    minutes or more at best the shorter ones. Exceptions: 135 and 158 have very short buses with only 12 seats (`MINI`, `mini: true`; 8 m
    is a guess). They may turn more tightly (`MINI_RADIUS`), as in the small loop at Campingplatz Thalkirchen.
  - N43, N44 (Ostbahnhof) and 158 (Amalienburgstraße) and 169 (Moosach) are rings, with one direction only; 197 is one with two.
  - `web/src/bus.ts`: 18 m articulated bus and 12 m bus (`solo: true` in the data, `SOLO` in `build_data.py`), general types in code, no emblem. `web/src/trail.ts`: only the front axle follows
    the lane, the others are pulled; a pure function of the distance. `Vehicle` in `tram.ts` is what tram and bus share.
  - `web/src/bellows.ts`: the joints of bus and tram are one skin, stretched anew between the two sections in every frame; the buses' joint
    bends up to 35 degrees in usual turns, about 70 in the tightest.
  - Never let two surfaces of different colour lie in the same plane, they flicker. The wheels stand in housings (`housing()`), each
    front wheel turns about its own axis.
  - The bus uses the traffic lights for cars, which follow it like they follow a tram. There are no loops.
  - Other buses are planned together with the trams (`traffic.ts`: `Rail.bus` sets length and width) and seen from both;
    `others.ts` draws them, simple ones beyond 110 m. Displays list them.
- Indicators (`web/src/indicators.ts`, pure; lamps in `blinkers.ts`): tight, long bends of the path count as turns, and slight ones where a
  traffic light has a `turn`. Checked against the lights of all lines: about 9 in 10 agree, most others are real turns beside the light.
  Buses also signal before a stop and when they leave it. They blink by real time, not faster when the ride is played faster.
- Connections from stop to stop (`web/src/journeys.ts`, pure; `planner.ts` is the form "Verbindung" on the start page).
  - RAPTOR search in the browser over all timetables (39 kB compressed), at most four vehicles, 20 to 140 ms. Positions of the stops
    are in `index.json` (`at`). Walks: up to 300 m as the crow flies, 450 m between platforms of the same name; 60 s to change.
  - A further change must save 3 minutes; of the same lines at most three departures are offered. `easier()` moves a change to
    where the walk is shortest.
  - `tour` in `main.ts` is the connection being ridden. `change()` takes the passenger to the platform of the next vehicle
    (`platform`), which one sees arriving; its ride simply runs from the moment one gets there. Waiting before the start of that ride
    is left out, because the vehicle would stand on a stop that others still need.
  - `tour.leg` may only advance together with `ride` (in `board()`), as the display goes by both.
  - The traffic is planned anew for each leg, also around the platform (`Stand` in `traffic.ts`), so some trams and buses may
    jump at a change.
- `web/public/ueber.html` explains the game to its users in plain German: what is real, guessed, invented or missing. Keep it true when
  something changes (number of lines, new guesses, what the browser stores). Its pictures in `web/public/bilder` are taken from the game.
- Start page: `lineButtons()` in `main.ts` shows one group of lines at a time (`web/src/linegroups.ts`: Tram, Metrobus with the express buses,
  Stadtbus, Nacht) or those that fit the number typed. The line chosen last is kept in `localStorage` (`linie`).
- Small map (`web/src/minimap.ts`), button "Karte" or key M, on at first; a choice is kept in `localStorage` (`karte`). North is up.
  - Surroundings: 900 m wide, pictures of the chunks painted by `worker.ts` (`map()`) from the ground shapes and the roof triangles
    already loaded, only while the map is on. A click switches to the whole route: no city there, only the lines from stop to stop.
  - On a connection it shows all legs and the walks (`showRoute()`). Drawn every 80 ms; no measurable cost in the frame rate.
- Departure displays (`web/src/departures.ts` plans, `displays.ts` draws): next three departures of all lines at a
  platform, planned in the traffic worker so that they agree with the trams one sees (shifted or late ones too). Three
  stands per platform: before the front (both sides), in the middle, and towards the rear for viewers across the street.
  Larger and brighter than the real ones on purpose, and without the MVG logo.
- The long test of the other trams (`web/test/others.ts`) is shared out among `others1.test.ts` to `others4.test.ts`, which run at the same time;
  all tests take under two minutes. In loops over many points call `assert` only with a finished answer: its message is built every time.
- Test files run with Node's type stripping: no parameter properties in modules that tests import.
- Downloads are checked for full length; a short file must never stay in the `raw/` cache.
- The code is MIT licensed (`LICENSE`); `web/src/signfont.json` (SIL OFL) and the city data are not covered by it.
- Licences, checked 2026-12-25: LoD2, DGM1 and the MVG feed are CC BY 4.0, OpenStreetMap is ODbL (share-alike). The
  footer wording "(Daten verändert)" and the links are required (on phones behind a line with the names of the sources, one tap away); keep them, and `web/public/lizenzen.html`, up to date
  when adding a data source or library. Details in `README.md`.

## Status and history

- 2026-12-25: Prototype: line 19, Karlsplatz to Max-Weber-Platz, with streaming, three views and 3D stop signs.
- 2026-12-25: UI in German, choice of boarding stop, full line 19 (Pasing to St.-Veit-Straße, both directions,
  431 chunks, 17.5 MB). Added the test that nothing blocks the tram.
- 2026-12-25: Licences checked, credits completed, licence page added. Code put under the MIT License.
- 2026-12-25: Tram remodelled as the Munich P type with trailer, cab and interior.
- 2026-12-25: Street View button: a plain link with position and viewing direction, no API key, pauses the ride.
- 2026-12-25: Lines 16, 17 and 18 added (8 rides, 931 chunks, 36.4 MB). Timetable step reads `stop_times.txt` in two
  passes (70 MB of memory instead of 6 GB). All 13 day lines are estimated at about 64 MB.
- 2026-12-25: Start page: choose the line, then direction and stop. All 13 day lines built (12, 14, 16 to 21, 23, 25, 27
  to 29: 26 rides, 1571 chunks, 59.3 MB).
- 2026-12-25: Street name signs (687 posts, 1531 plates).
- 2026-12-25: Tram signals and car traffic lights.
- 2026-12-25: Choice of day (Monday to Sunday, Feiertag) and departure; the default is the next tram in Munich time.
- 2026-12-25: Light follows the time of day and season: dusk, night, lit windows, street lamps, headlight.
- 2026-12-25: Other trams run to the timetable.
- 2026-12-26: First published, without a link from the landing page.
- 2026-12-26: Drivers in uniform.
- 2026-12-26: Shadows reach as far as the view.
- 2026-12-26: The resolution recovers after slow moments.
- 2026-12-26: Departure displays at all platforms near the ridden line.
- 2026-12-26: Trams drive through the turning loops and wait there for their next trip.
- 2026-12-26: Names of shops, restaurants and public buildings on the facades, can be switched off.
- 2026-12-26: Night lines N17, N19, N20 and N27 (34 rides in all; no new chunks were needed, 59.8 MB).
- 2026-12-26: Seasons can be chosen: light, trees and grass.
- 2026-12-26: Shop names are always on; the button "Läden" is gone.
- 2026-12-26: Bus 100 as a local trial (36 rides in all), with lane markings along its route.
- 2026-12-26: Other buses on the road, and bus lines 50 to 64 (62 rides in all, 2976 chunks,
  103.2 MB).
- 2026-12-26: Connections from stop to stop with changes.
- 2026-12-26: Line 50 also runs on Sundays and holidays, on its shorter route (64 rides in all).
- 2026-12-26: Trips over a part of the route, about 900 more on a weekday.
- 2026-12-26: Buses, connections and trips over a part of the route published.
- 2026-12-27: Small map.
- 2026-12-27: 24 more bus lines: 16 city lines and 8 night lines, with a shorter bus on the less frequent ones (110 rides in all,
  3405 chunks, 117 MB).
- 2026-12-27: Small map and the 24 bus lines published.
- 2026-12-27: Bus lines 135 and 158 with a very small bus (113 rides in all, 3480 chunks, 120 MB; not published yet).
- 2026-12-27: 17 more bus lines: 134, 136, 140, 143, 154, 160 to 162, 165, 166, 169, 180, 182, 187, 197, X36 and N40 (146 rides in all,
  3894 chunks, 130 MB; not published yet).
- 2026-12-27: 16 more: 139, 141, 145, 149, 164, 170, 171, 173, 175, 181, 188, 189, 191, 199, N71 and N75 (180 rides in all, 4554 chunks,
  146 MB; not published yet). Planning the traffic and the build of lights and names are much faster.
- 2026-12-27: Lines 172 (Dachau), 174 and 176 (186 rides in all, 4839 chunks, 152 MB; not published yet).
- 2026-12-27: The last 17: 157, 159, 183, 185, 186, 190, 192 to 196, X80, O7, N74 and N79 to N81 (218 rides in all, 5671 chunks, 175 MB).
  All bus lines but the four E lines are built.
- 2026-12-27: Everything up to here published (93 bus lines).
- 2026-12-27: Uploads that cannot break the published game, and only the lines near the ride are loaded; published.
- 2026-12-27: Title "Mit Bus und Tram durch München"; on phones the credits take one line and open with a tap; small map on at first.
- 2026-12-27: Lines on the start page in groups, with a search by number; published together with the changes before.
- 2026-12-27: Tile on the landing page.
- 2026-12-27: Closed joints of bus and tram, wheel housings, no flickering floor, and indicators; published.
- 2026-12-27: Page about the game (`ueber.html`), published.

A live mode with current delays was examined but not built, see `LIVE_MODE.md`.

Known limitations are listed in `LIMITATIONS.md`: add new ones there, and remove those that are solved.
