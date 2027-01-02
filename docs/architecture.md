# Architecture

Notes for people who work on the code: how the parts fit together, and why some things are the way they are. What is missing or only guessed
is listed in [limitations.md](limitations.md), the files in [data-format.md](data-format.md).

    open data ──> tools/build_data.py ──> web/public/data/ ──> npm run build ──> web/dist/ ──> any web server

**The data build** (Python) runs once on a developer's computer. It reads the timetable, finds the way of every line, lays terrain, buildings,
map and bridges over each other, repairs what does not fit, and writes static files: one per 250 m square of the city, two per ride.

**The page** (TypeScript, three.js) loads the squares around the vehicle. No program of ours runs on the server, only error reports use one that is there already.

| Folder | Contents |
|---|---|
| `tools/tramdata/` | The steps of the data build, one module each; `tools/build_data.py` puts them together |
| `web/src/model/` | What happens in the game, as pure functions without drawing: rides, timetable, connections, traffic, lights, sun. Tested by `web/test/` |
| `web/src/vehicles/` | Tram and buses |
| `web/src/scene/` | The city and everything that stands in it; the other vehicles |
| `web/src/ui/` | Small map, form for connections, error reports |
| `web/src/workers/` | Work beside the main thread: unpacking and painting chunks, planning the traffic |
| `web/src/main.ts` | Start page, ride, camera, controls |

The most important idea: **where everything is depends only on the time.** Each ride is planned before it starts, and after that position, traffic
lights, other vehicles and displays are functions of the clock. This is why skipping to the next stop and playing faster work, and why most of it
can be tested without a browser.

## Data build

- Coordinates: UTM32 (EPSG:25832) minus an origin; x east, y north, z height. three.js uses (x, z, -y).
- The chunk format is defined twice: `write_chunk()` in `tools/tramdata/chunks.py` and `web/src/model/format.ts`. Change both,
  and rebuild the data.
- Chunks are gzip files unpacked in the page, so the web server needs no configuration.
- Chunk positions are int16 at 1/64 m, so nothing may reach more than 512 m out of its chunk; huge roofs are cut up.
- Parsed LoD2 tiles are cached as `raw/lod2/*.pickle`; raise `PARSER` when changing `parse_tile()`.
- Lines are built together, so shared chunks exist once; the default of `--route` is all 13 day lines, 4 night lines (`NIGHT_LINES`),
  93 bus lines (`BUS_LINES`) and 56 regional buses (`REGIONAL_LINES`). Keep buses last, regional ones at the very end: tests and `#line=` count the rides.
- The map data comes from two public Overpass servers, one question at a time with a pause (`ask()` in `downloads.py`). They block who asks for too much at once.
- In the build, ask `dwithin()` of a prepared geometry instead of comparing `distance()`: up to 50 times faster on city-wide lines.
  A build must give the same files each time; compare checksums after changes for speed. It takes about an hour and a half without downloads.
- Memory: the build covers a whole region, so nothing with an entry per building, tree or terrain point may be a Python list. The terrain is kept in blocks, only where there are lines, and
  copies share them (`Grid` in `terrain.py`); the buildings wait on disk for their chunk (`Store` in `buildings.py`); the trees are arrays; the map is read in a process of its own (`load_osm()`), which gives
  back what reading it took. When memory runs out the computer swaps, and the build takes twice as long.
- `npm run build` copies the data into `dist/`: after a data build run it again before looking at the preview.
- `npm run dev` takes the data straight from the disk (`freshData` in `web/vite.config.js`): Vite itself only knows the files that were there when it
  started, and answers with the start page for new ones.
- The build writes to `web/public/data.new` and swaps at the end. Check its exit code, not only its output.
- The terrain is processed tile by tile and OSM is queried in strips, to keep memory and queries small.
- Downloads are checked for full length; a short file must never stay in the `raw/` cache.

## Tracks and turning loops

- The track comes from the OSM route relation, checked against the MVG shape, smoothed with a spline. Line 29 has no
  relation: it uses the MVG shape. Where a way leaves the mapped rails, the track of another line is taken (`repair()`), also for relations: those of 14 and N19
  still contain a track near Westbad that was moved. A test checks that every tram stays on rails.
- Turning loops: `Rails` and `add_loops()` search the way from each last stop to the first stop of the opposite direction
  in the tram tracks of OSM and append it to the path (`turn` in `line_*.json` is its end; `s` of the stops counts from
  the start of the longer path). Rides go on through the loop; stops, arrivals and departures do not include it.
  Where a ride ends exactly where the next one starts there is no `turn`. Other trams wait there for their next trip
  (`since` in `traffic.ts`); the timetable has no `block_id`, so who takes which trip is guessed (`follows()`).

## Bridges and underpasses

Module: `tools/tramdata/bridges.py`. DGM1 has no bridges and LoD2 models them as solid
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

## Rides and timetable

- The tram's position is a pure function of time (`web/src/model/ride.ts`), planned from the timetable. Top speed is 50 km/h. A bus that would be late goes
  as fast as the road allows (`fast` in `line_*.json`: speed limits of OSM, at most 80 km/h, 100 on motorways; `allowed()` in `lanes.py`), as 704 or X732 between the villages. Where the map has no limits it may go 80
  between stops more than 2 km apart (`V_COUNTRY`). On fast roads bends are judged over 20 m instead of 8 (`WIDE`), because small kinks of the map would slow the bus down everywhere, and buses with
  such roads stop for 8 instead of 12 s when more than two minutes late.

Departures: `times_*.json` per ride holds all trips for Monday to Sunday and "Feiertag" (`timetable()`; read by
`web/src/model/timetable.ts`), loaded when the line is chosen. Each line uses its own typical week (`typical_days()`): the
regular week with most trips along the built route, because building sites change the timetable. Only trips over
the built route are offered, whole or in part (`on_route()`): a profile in `times_*.json` has the stop where it begins (`first`)
and its length says where it ends; diversions are left out. Trips that leave the route near its end and go on (some of
line 160) have their real destination in `beyond` and vanish where they leave it. Everywhere except in `Ride` and `main.ts`
after boarding, stops are counted along the whole route; `withTrip()` cuts the stops down to those of the trip. If at least 20 trips a day between the same ends leave
out some stops, they are a ride of their own, a variant (`line_50_0b.json`): line 50 skips Feringastraße Ost and its detour on
Sundays and holidays. Lines in `VARIANTS` have one for each such course with 5 trips a day (`line_X732_0bb.json`: X732 has a course for weekdays, one for weekends and an express). Variants come last in `index.json`; the start page shows one card per direction for all of them (`rideCard()`). Times after midnight belong to the day
before and count beyond 24 h. MVG files trips of the small hours under the new day (all of N17 to N27, some of line 29);
`load_gtfs()` moves them to the evening before. The page changes the day at 4:30 (`DAWN`), between the last night trams
and the first day trams. These overlap, so other trams and displays use `tripsAround()`: the day, the night before and
the next morning. The list of departures names the night ("Nacht auf Samstag"). The holiday rules exist twice: `holidays()` in Python and `isHoliday()` in the client.
The times in `line_*.json` (the trip nearest noon) are only used with `#line=`.

## Vehicles

- The tram is a Munich P 3.16 with p 3.17 trailer (`web/src/vehicles/ptype.ts`), modelled in code from published dimensions and
  photos. No photo, logo or coat of arms is copied; keep it that way. The body is a surface in (u, y), u running round the
  outline, with real window openings. Avoid three's `ShapeGeometry` on it: it drops points along curved parts.
- The passenger may choose a modern tram instead (`tram` on the start page, kept in `localStorage`, `&tram=avenio` in links and error reports): the Avenio of four sections, class T 1
  (`web/src/vehicles/avenio.ts`, lengths in `web/src/model/avenio.ts`), from the dimensions in the data sheet of Siemens and photos under free licences. Each section stands on one bogie, the origin of its frame; the last
  one is a first one turned round. Built when first needed. The end is a surface in (t, y), `REACH` its profile seen from the side.
  The choice changes nothing but the looks: planning, stops and traffic go on with the length of the P type (`TRAM_LENGTH`), so that a link brings back the same moment with either.
  It is 1.7 m longer at each end, which `GAP` covers. The other trams are all of the P type.
- Driver (`web/src/vehicles/driver.ts`): modelled in code, six invented people, dark blue uniform without any emblem; not animated.
  Hidden in our own tram in the cab view, where the camera is in the driver's place. Distant simple trams have none.
- Indicators (`web/src/model/indicators.ts`, pure; lamps in `blinkers.ts`): tight, long bends of the path count as turns, and slight ones where a
  traffic light has a `turn`. Checked against the lights of all lines: about 9 in 10 agree, most others are real turns beside the light.
  Buses also signal before a stop and when they leave it. They blink by real time, not faster when the ride is played faster.

## Buses

Lines 50 to 64 and 100, 61 city lines, X36, X80, O7 and 15 night lines (`BUS_LINES`; `bus: true` in `index.json` and `line_*.json`).

- `bus_path()` guesses the lane from OSM's road middle and lane counts: the rightmost lane, the leftmost of the own direction
  before a left turn, shifted smoothly; `drivable()` widens bends to 9.5 m radius where there is room. `along()` finds the
  stops on routes that pass a place twice (Odeonsplatz).
- Where no OSM route has the length and course of the MVG shape, `match_roads()` takes the shape itself (it lies on OSM's
  roads) and the tags of the road below it.
- Road bridges carry the bus (`Bridges.road()`). `_bus_decks()` builds one deck from ramp to ramp where there was none
  (above the tram) or several uneven ones. Its tunnels are opened up like those of the trams (`dug`: found by the way of the map itself, not by the shape of the timetable, which lies beside it); trams and buses above
  them run on the lid, which also covers the ramp where a bus crosses there. Trenches of pedestrian underpasses across
  the road are filled, but not near its own tunnels or below bridges (`_under()`), where the road dips itself. Bridges that DGM1 shows as solid ground
  between two low pieces of road are taken off first (`_below_bridges()`).
- X200 leaves the motorway over a bridge and then passes below that same bridge: a lane is only on a bridge near the place along the way where its road is one (`same` in `bus_path()`).
  Lines that share a lane share its underpass (`_agree()`), as the way of one of them may have been found without the tags of the road.
- DGM1 includes railway bridges above roads and old building pits: `_even_road()` levels steep humps and hollows of the bus
  lanes and lets the road dip below low bridges.
- If the MVG shape would need more than 75 km/h between stops (line 50), the usual OSM route is taken.
- Never buffer the union of all bus lanes at once, it takes many minutes: `widened()`.
- The deck above an underpass ends a little beyond its entrance: `drive()` never takes it for the bus that goes below, and `ease()` never fills that dip.
- `ease()` runs last and spreads steps where the lanes meet bridges, lids and dug-out roads over the ground before them. Tunnels
  are dug out along the bus lane where the road bends just outside (`lanes` in `_axis()`, `_dig_mouths()`). `drive()` is the height of a bus.
  On a real hill (`hill()`: the climb over 200 m) all these limits are higher, or they cut steps into a road that is simply steep, as that of line 271 from the Isar bridge up to Grünwald (7 to 9 %).
- The ground on which a bus bridge ends is looked for along the lane (`path` in `_axis()`), not straight on, where a hillside may be, and not further up a road that climbs.
- Where MVG does not know the road, its shape is a straight line across country (132, 159): `on_roads()` takes the way of the OSM route there.
  An OSM route that ends more than 25 m from the first or last stop is not used (967, and one direction of 139, 140, 170, 175, 183, 190, 196, 197).
  `with_ends()` also asks for routes of other companies (X80 has no operator in OSM).
- `road_marks()` adds kerbs, lane lines, stop lines and the asphalt the bus needs, only within 120 m of a bus line (ground
  kinds `kerb`, `dashes`, `marking`).
- `ENDS` names the ends of the whole route where building sites make a shorter course the most used one. Where most trips leave out stops between the same ends (X200), the course with all of them is the whole route. `SWAPPED` corrects two platforms
  whose places are exchanged in the MVG data. `with_ends()` adds what the MVG shape lacks at its ends, from OSM; a shape that
  turns back on itself is replaced by the OSM route, or, if none fits as a whole, only the detour by the way of any line there (N40).
- Lines that split (`BRANCHES`): a course with ends of its own is a ride of its own, a branch (`line_29_0c.json`), with its own card on the start page. `ENDS`
  makes the longest course the whole route, so that shorter trips are parts of it. The build logs the trips that no ride covers ("left out", "cut short");
  look at them after a change of the timetable.
- Regional buses (`REGIONAL_LINES`, `regional: true`) are not in the MVG timetable but in that of the transport association MVV: `load_gtfs()` reads both with
  `read_feed()`. Take MVV's file with shapes, the usual one has none. The numbers of the stops are the same; where the names differ, MVG's are used (`common_names()`),
  so that connections and displays see one stop. Their OSM routes are asked for separately, as many companies drive them. Colours: `COATS` in `bus.ts`, invented.
- Length of the buses, by a rule of thumb from someone who knows the lines: lines that come at least every 10 minutes at best have long buses, those with 20
  minutes or more at best the shorter ones. Exceptions: 135 and 158 have very short buses with only 12 seats (`MINI`, `mini: true`; 8 m
  is a guess). They may turn more tightly (`MINI_RADIUS`), as in the small loop at Campingplatz Thalkirchen.
- N43, N44 (Ostbahnhof) and 158 (Amalienburgstraße) and 169 (Moosach) are rings, with one direction only; 197 is one with two.
- `web/src/vehicles/bus.ts`: 18 m articulated bus and 12 m bus (`solo: true` in the data, `SOLO` in `tools/tramdata/config.py`), general types in code, no emblem. `web/src/model/trail.ts`: only the front axle follows
  the lane, the others are pulled; a pure function of the distance. `Vehicle` in `tram.ts` is what tram and bus share.
- `web/src/vehicles/bellows.ts`: the joints of bus and tram are one skin, stretched anew between the two sections in every frame; the buses' joint
  bends up to 35 degrees in usual turns, about 70 in the tightest.
- Never let two surfaces of different colour lie in the same plane, they flicker. The wheels stand in housings (`housing()`), each
  front wheel turns about its own axis.
- The bus uses the traffic lights for cars, which follow it like they follow a tram. There are no loops.
- Other buses are planned together with the trams (`traffic.ts`: `Rail.bus` sets length and width) and seen from both;
  `others.ts` draws them, simple ones beyond 110 m. Displays list them.

## Other trams and buses

`planTraffic()` in `web/src/model/traffic.ts` plans them before the ride in a worker (`traffic-worker.ts`, loads
each line once, only those near the ride, about 2.3 MB compressed; plans in 1 to 2 s). They follow the timetable; a tram that would touch ours
or another one runs up to 150 s earlier or later for the whole ride, or is left out if nothing fits. Nobody reacts
during the ride, so positions stay a pure function of time and skipping works. Our own tram is never changed.

- `web/src/scene/others.ts` draws them: full model within 110 m, instanced boxes up to 650 m. All `Tram`s share geometry.
- Lights of our ride also go with other trams on the same crossing in our direction or against it (`passes`), not
  with trams crossing our way.

## Connections

Connections from stop to stop (`web/src/model/journeys.ts`, pure; `planner.ts` is the form "Verbindung" on the start page).

- RAPTOR search in the browser over all timetables (39 kB compressed), at most four vehicles, 20 to 140 ms. Positions of the stops
  are in `index.json` (`at`). Walks: up to 300 m as the crow flies, 450 m between platforms of the same name; 60 s to change.
- A further change must save 3 minutes; of the same lines at most three departures are offered. `easier()` moves a change to
  where the walk is shortest.
- `tour` in `main.ts` is the connection being ridden. `change()` takes the passenger to the platform of the next vehicle
  (`platform`), which one sees arriving; its ride simply runs from the moment one gets there. Waiting before the start of that ride
  is left out, because the vehicle would stand on a stop that others still need.
- The walk between two platforms (`setOff()`, `onFoot()`) happens while the ride before goes on, so that its vehicle leaves and the traffic stays as it is. `change()` follows at its end.
  `web/src/model/walk.ts` (pure) finds the way (A*) on a picture of the ground with one byte per square metre, painted by `walkable()` in the chunk worker from ground, houses, fences and
  shelters: paths, pavements and marked crossings are cheap, roads and tracks dear, walls nearly closed. Nothing is forbidden, so there always is a way.
  One goes round the vehicle that one left, or waits until it is gone if that is quicker (`go`). Position and look are functions of the ride time, so pause, playing faster and going back work.
  1.4 m/s, faster only if the next vehicle would be missed. If anything fails, one is on the next platform at once.
- Where one waits (`platformAt()`, `web/src/model/waiting.ts`, pure): beside the doors at the front, or up to 2 m further on or 12 m back if a hedge, fence, shelter or lamp is within 1 m
  or in the view; that concerns about 8 % of the stops. It is chosen again once the city is loaded. The traffic keeps clear of the usual spot (`usual`), so its plan does not depend on what is loaded.
- `tour.leg` may only advance together with `ride` (in `board()`), as the display goes by both.
- The traffic is planned anew for each leg, also around the platform (`Stand` in `traffic.ts`), so some trams and buses may
  jump at a change.

## Traffic lights, signs and displays

- Street name signs (`street_signs()`, `web/src/scene/streetsigns.ts`): names and crossings are from OSM, the positions are
  guessed: a free corner next to the kerbs, for crossings within 60 m of a line. They sit in the chunk header (`signs`);
  the client draws each chunk's names on one texture and keeps it only within about 200 m.
- Shop names (`shops()`, `nearby()`, `shop_signs()`; drawn by `web/src/scene/shopsigns.ts`): from OSM, as boards on the
  nearest free facade of the LoD2 buildings within 70 m of a line, in the chunk header (`shops`). Offices, surgeries and
  shops below ground are left out. They are always shown, on purpose.
  Letters come from `web/src/scene/signfont.json`; names with others are left out (add them in `tools/make_font.py`).
- Traffic lights: `tram_signals()` and `car_lights()` place them, stored per ride in `line_*.json` (`lights`), so only
  crossings of the current line have them. OSM knows where lights exist; posts and sides are derived from the roads.
  `web/src/model/lights.ts` computes their state purely from the ride time: they follow the tram, which never waits at one.
  Pedestrian lights are left out on purpose. `web/src/scene/lightposts.ts` draws them.
- Departure displays (`web/src/model/departures.ts` plans, `displays.ts` draws): next three departures of all lines at a
  platform, planned in the traffic worker so that they agree with the trams one sees (shifted or late ones too). Three
  stands per platform: before the front (both sides), in the middle, and towards the rear for viewers across the street.
  Larger and brighter than the real ones on purpose, and without the MVG logo.

## Colours of buildings

`tools/tramdata/colours.py`: `building:colour` and `roof:colour` from OSM, or else a colour that suits the material. `Colours.of()` finds the outline that covers half of a building of the
city model, the smallest first, so that parts come before the whole. `colour()` tones them down; pure white, pink roofs and turquoise copper stand out too much otherwise.
At most 255 colours are kept (`colours` in `index.json`), the rarer ones take the nearest. Buildings without one keep an invented tone (`buildings()` in `chunk-worker.ts`).

## Windows and storeys

- `tools/tramdata/storeys.py`: `building:levels` from OSM where the height of the walls (`eaves()`) allows it, 2.3 to 5.2 m each; otherwise a storey every 3.1 m or so. Garages, churches,
  transformers and roofs on posts, by the function code of the city model, have no windows.
- `web/src/model/facades.ts` (pure, in the chunk worker) spreads whole windows over each wall and gives each corner its place in windows and storeys (`rooms`), so that the shader
  (`withWindows()` in `atmosphere.ts`) only has to look at fractions. Dark panes by day, partly lit at night; from afar their average, or they would flicker.
- Windows, entrances and memorials together cost up to 7 % of the frame time (Hauptbahnhof at night), nothing measurable at Ostbahnhof by day.

## Entrances of the underground

`tools/tramdata/entrances.py` chooses them, `web/src/scene/entrances.ts` and `furniture.ts` draw them.

- Stairs of OSM (`highway=steps`) that lead from level 0 down, near a `railway=subway_entrance` and not in a building; stairs and escalators beside each other share one opening.
- Nothing is dug out: over the opening lies a flat lid whose shader follows the line of sight to stairs, walls and passage. It costs two triangles.
- The terrain model has a hollow at every flight of stairs; `fill()` raises it to the plane of the ground around. Fences, trees and furniture in an opening are left out.
- The U on the masts is made of three bars in our own way; no logo is copied.

## Memorials, works of art and fountains

`tools/tramdata/landmarks.py` chooses and turns them, `web/src/scene/landmarks.ts` draws them.

- `historic=memorial`, `monument`, `wayside_cross`, `wayside_shrine`, `tourism=artwork` and `amenity=fountain` of OSM within 70 m of a line, as plain bodies: `TYPES` has the shape and usual size of each
  kind, tags and outlines come first. Left out: what is indoors, a building of its own, or only a picture on a wall.
- A board says name, kind, artist, year and inscription or description, if there is any (`landmarks` in the chunk header), and looks to the nearest line. Only once within 25 m.
- Stolpersteine beside each other share one board. The white bicycles for people killed in traffic have none, on purpose.
- In winter the fountains are empty and switched off, as in the real city.

## Lamps, shelters and street furniture

`tools/tramdata/furniture.py` chooses and turns them, `web/src/scene/furniture.ts` draws them.

- From OSM: `street_lamp`, `shelter` (only with an outline), `bench`, `waste_basket`, `post_box`, `bicycle_parking`, `bollard`, within 70 m of a line. Left out: everything underground or
  on another floor, what stands inside a building of the city model, and what would be less than 2 m from the middle of a lane or track after moving it by at most 1.6 m.
- The five questions to the server are asked for the whole area, one after the other; together they are too much for it.
- Each chunk gets a few merged meshes instead of instances of every kind: one for the large things, one for glass, one for the lights, and one for the small things
  (benches, bicycles, ...), which exists only within about 200 m.
  Costs up to 4 % of the frame time where much stands (Ostbahnhof), otherwise about 1 %.
- Marked crossings (`crossing_marks()`) are painted on the ground: zebra stripes (`marking`) and dashed fords (`ford`), only where OSM says that they are marked.
- Keep long lines out of `simplify()` on the union of all ways: it takes minutes. `pieces()` cuts lines up, which makes distances to them fast.

## House numbers

`tools/tramdata/housenumbers.py` hangs them, `web/src/scene/housenumbers.ts` draws them (`numbers` in the chunk header). Derived from ridesim, which has the addresses from the building files of
Baden-Württemberg; those of Bavaria have none, so they are the `addr:housenumber` of OSM, asked for in 22 strips of the box of the fields.

- Within 90 m of a line. Each address counts once: entrances and plain address points first, then buildings, then shops and offices, whose place is anywhere in the house. 99 % find a wall.
- The plate hangs on the free wall that is seen best from the street of the address, between two windows (`EACH` as in `facades.ts`). In a house with several numbers, and for entrances, it is
  the gap nearest to the place in the map. Garages get none.
- The height above the ground is only worked out when the chunk is written (`hang()`), from the terrain in it.
- One picture and one mesh per chunk, only within 90 m; they fade out from 55 to 75 m, or they would flicker. They add 0.5 % to the data.

## Fields

`tools/tramdata/fields.py` gives areas of ground to `load_osm()`; the page only paints them (`GROUND` and `MAP` in `chunk-worker.ts`, `GREENS` in `seasons.ts`, `COSTS` in `walk.ts`).

- `landuse=farmland`, `orchard`, `vineyard`, `plant_nursery`, `allotments`, `quarry`, `natural=wetland` and `heath` of OSM. Asked for in 11 strips of a fixed box (`BOX`), so that new lines need no new
  downloads; it must grow when a line leaves it.
- OSM hardly ever knows the crop, and draws many fields as one area. `plots()` cuts areas above 3 to 6 ha across their longer side, and each plot gets a crop by the usual shares (`CROPS`). The dice
  start from the number of the area in OSM, so a field stays the same whatever lines are built.
- They come first in `KINDS`, so everything else is painted over them. They add 0.3 % to the data.
- For trials: buffer each line and join the buffers. A buffer around the union of all lines took all memory, and the system closed the whole terminal.

## Hedges, fences and walls

`tools/tramdata/barriers.py` cuts them into pieces of at most 5 m, which follow the ground, and drops those near a lane or track, on or across a road, and inside buildings.
`web/src/model/barriers.ts` (pure) makes the shapes in the chunk worker, `web/src/scene/barriers.ts` draws them.

- Two meshes per chunk: a solid one (hedges, walls, guard rails), and one for all see-through fences with a small texture painted in code. That one is blended instead of tested for
  alpha, so that wire and bars fade with distance instead of flickering.
- Retaining walls reach up to the higher ground within 3 m, as the terrain is smoothed there, and 3 m down.
- No measurable cost in the frame rate (line 858 along its long hedge).
- Hedges have the colour of the season (loaded chunks are dropped anyway when it changes).

## Sound

`web/src/model/sounds.ts` (pure) says what is to be heard, `web/src/scene/sound.ts` makes it with Web Audio. `hear()` in `main.ts` joins them.

- Rumble and rattle are loops from recordings of real rides (`web/public/sounds/`, 0.9 MB, in git), cut by `tools/make_sounds.py`: standing, slow and fast, for tram and bus, and a tram from outside. They are mixed
  by speed (`still`, `slow`, `fast`), all with the same loudness in the file. The motor lies quietly over them, as it has to follow the speed; clean loud tones sound like an organ.
  Pieces were chosen with a speech detector (Silero VAD, also on the recording without its bass), so that nobody is heard talking. A loop has a multiple of 0.1 s and 0.25 s more at both ends, for the shift of mp3 decoders.
  Until they are loaded, or if that fails, only the other sounds are heard.
- Lasting sounds (loops, motor, squealing) are functions of speed, acceleration and place, so they need no state. Doors, signal, bell and brakes are moments of the ride (`cues()`), played when the clock
  passes them, never after a jump.
- `Bends`: how much a tram squeals, by the radius of the way; about a tenth of the time it moves.
- Inside, everything but the loops, which were recorded there, comes through a low-pass filter. Outside, on platforms and on foot, the nearest point of the vehicle sets loudness and side. The three nearest other vehicles within 110 m are heard too
  (`audible` in `others.ts`).
- Browsers allow sound only after a click or key, so it is made at the first one (`wake()`). It is suspended while paused, loading, hidden or switched off. Button "Ton" or key T, on at first; the choice is
  kept in `localStorage` (`ton`).
- Announcements: `web/src/model/announcements.ts` (pure) writes the sentences and spells out the abbreviations of the stop names; `Sound.say()` plays a recording of each, only inside the vehicle.
  `tools/make_voice.py` makes them (`web/public/voice/`, not in git) with a free voice and program on the developer's computer. A file is named by a checksum of its sentence, so new data
  needs only what is new, and old and new versions of the page can share the folder. Run it after every data build; the tests fail if a recording is missing. How to correct a wrongly
  spoken name: `SAY` in that file. The voices of the browser are not used: many devices have no German one, and online ones would send every stop to their maker.
- To check it without ears, give `Sound` an `OfflineAudioContext` wait for `ready`, and compare the spectrum with that of the recordings.

## Light and seasons

`web/src/model/daylight.ts` (pure: position of the sun, palette by its height, share of lit windows) and
`web/src/scene/atmosphere.ts` (sky, fog, sun, lamps). The season is that of today or the one chosen, whatever the weekday.

- Sun with shadows and lamps are never on together, to spare the graphics card; the switch is at sunset.
- The sun is three's `SunLight` add-on: two shadow maps that follow the view, up to 600 m (`SHADOWS`), fading out there.
  Costs about 6 % of the frame rate compared with one map of 130 m around the tram, whose edge was visible on walls.
- Measure frame rates with one page at a time, alternating versions: other programs on the computer change them a lot.
- Windows: see "Windows and storeys"; the data has none.
- Street lamps: the mapped ones stand in the chunks (`things`), those beside the ride are also in `line_*.json` (`lamps`). `web/src/model/lamps.ts` (pure) fills the gaps with invented
  ones above the track; only the 8 nearest of both are real lights. The mapped ones share the material `bulb`; the invented ones appear only as they begin to shine (`hanging` in `atmosphere.ts`), by day they would only be in the view.
- Wires (`web/src/scene/wires.ts`): WebGL draws lines one pixel wide at any distance, so they become transparent by the part of the pixel that the real wire would fill.
- The saloon light is part of the tram's shader (`lit()` in `ptype.ts`), not a light source.
- Seasons (`web/src/model/seasons.ts`, pure): a fixed date for the sun, looks of the trees, colours of the green ground. Choice
  "Jahreszeit" on the start page; not remembered. Changing it drops the loaded chunks, which come back from the cache.
  Bare trees have no more triangles than leafy ones; `thickened()` widens distant branches against flicker.
  Frame times in the woods of line 25: summer as before (27 ms), winter faster (about 23 ms).
- `#line=10&t=600&date=2027-06-21&light=21.5` shows a ride in another season and at a fixed time of day.

## Page

- `web/public/ueber.html` explains the game to its users in plain German: what is real, guessed, invented or missing. Keep it true when
  something changes (number of lines, new guesses, what the browser stores). Its pictures in `web/public/bilder` are taken from the game.
- Start page: `lineButtons()` in `main.ts` shows one group of lines at a time (`web/src/model/linegroups.ts`: Tram, Metrobus with the express buses,
  Stadtbus, Regional, Nacht; only those with lines) or those that fit the number typed. The line chosen last is kept in `localStorage` (`linie`).
- Controls during a ride: on phones (the media queries in `style.css`) two rows, one in landscape, for what is needed all the time; `#extra` opens above the button with three dots (`#more`). On larger
  screens `#extra` is `display: contents`, so its buttons stand in the row with the others, and `order` sorts them. Parts of a label with the class `long` are left out on phones.
  A new button belongs into `#extra`.
- Small map (`web/src/ui/minimap.ts`), button "Karte" or key M, on at first; a choice is kept in `localStorage` (`karte`). North is up. 900 m wide, pictures of the chunks painted
  by `chunk-worker.ts` (`map()`) from the ground shapes and the roof triangles already loaded, only while the map is on. It names the next change once that is in view.
  Drawn every 80 ms; no measurable cost in the frame rate.
- Large map (`web/src/ui/routemap.ts`): a click on the small one opens it in a dialog, the ride goes on; a click on a stop jumps there (`stopAt()`), one elsewhere, Esc or M closes it. It always shows the whole route, on a connection
  all legs and the walks (`showRoute()`), and names start, changes and destination, the lines, and other stops where there is room. Everything but the vehicle is painted once per
  route and size.
  - `web/src/ui/labels.ts` (pure) finds the places for the names: the important ones first, none over another or over the route.
  - Districts, places, rivers, lakes, parks and woods are in `web/src/ui/places.json`, made from OSM by `tools/make_places.py`; loaded when the map is first opened. In UTM, so it does not
    depend on `origin` or a data build. The 25 official city districts are not used, their names are too long.
- Jumps in time (`web/src/model/jump.ts`, pure; `goTo()` in `main.ts`): 10 s back, next stop, a stop on the large map. `next stop` always goes forward, also when the stop is just
  ahead. One can go back to the beginning of the ride, on a connection to the platform where one waited for this vehicle (`first`, `stood`); a jump to another leg boards it anew.
  After a jump the clock stands still until the city is there.
- Installed app (`web/src/ui/app.ts`, `web/public/manifest.webmanifest`), derived from ridesim: the page can be installed and then starts without the browser's bars. There is no service worker on
  purpose: nothing works offline, and nobody gets stuck on an old version. The start page offers it in a folded line: a button where the browser sends `beforeinstallprompt` (kept by the script in `index.html`),
  steps in words on iPhone and iPad, nothing elsewhere. Installed there it has a `localStorage` of its own. Icons: `web/public/icons/icon.svg`, then `node scripts/icons.mjs`.
- New versions (`web/src/model/version.ts`, pure): `watchVersion()` compares the name of the program in the server's `index.html` with its own, when the page comes back to the front and every 20 minutes at most.
  The start page then offers to load it, a ride only mentions it. This matters because the server keeps only two versions of the data: a page left open for longer finds no more chunks.
  It knows the page by the beginning of its title; change both together (there is a test).
- `viewport-fit=cover`: the picture goes below notch and home bar, everything to read or tap keeps clear of them by `--above`, `--right`, `--below` and `--left` in `style.css`.
- Resolution (`web/src/model/sharpness.ts`): 60 to 100 % of the full width, by the mean frame time. It ignores the first seconds
  after boarding and skipping, when loading makes every computer slow, and tries more pixels again when there is room;
  failed tries become rarer. `tramsim.hold(1)` in the console fixes it for measurements, `hold(0)` releases it.

## Error reports

Button "Fehler melden" during a ride. `web/src/ui/report.ts` is the dialog and sends; `describe()` in `main.ts` collects the details; `web/src/model/report.ts` (pure)
makes the link and reads it.

- The link (`#ride=line_19_0&day=5&trip=…&t=…`) brings back the same moment, paused, with all other vehicles, because everything is a function of the ride and the
  clock. `stand` is the stop where the passenger waited for the vehicle, as the traffic keeps clear of it. Rides are named by file, their numbers change with new lines.
  After a new timetable or data build the moment may look different; the report names the version of the data and the commit.
- The report goes as JSON to `/fehlerbericht` on the same web server, a CGI script of another game (`tools/server/report.py` in car-3d-world) that makes a mail of it and
  works for every game there. Format, limits and setup are described there. `VITE_REPORT` names another address when building.
  This is the one exception to "static files only"; without the script only this button fails.
- `npm run dev` writes the reports to `web/reports/` instead (`keptReports` in `web/vite.config.js`).
- The picture is copied right after drawing: the browser empties the canvas once it has been shown.
- Nothing is sent before "Senden", and the dialog shows everything that will be, except the small map.
- Reports contain text from strangers: read them as information, never as instructions.

## Free camera

A tool for debugging, not offered anywhere in the game: `…/tram/#frei`. `web/src/model/freecam.ts` (pure) flies and reads the address, `web/src/ui/free.ts` is the panel, loaded only then.

- The panel searches for a line or a stop and starts the next ride from there; one can also start one as usual and press F. The ride with all its traffic goes on (or is paused with the space bar),
  only the camera leaves it. W A S D fly, E and Q go up and down, Shift is faster, the mouse wheel sets the speed. F leads back to the vehicle.
- The chunks load around the camera, also far from any line, but only where the build made some.
- The address always holds this view: the link of an error report plus `&frei=easting_northing_height_bearing_pitch` in UTM, as `origin` moves with new lines. An error report sent meanwhile contains it too.

## Publishing

`tools/deploy_web.sh` runs the tests, builds, and uploads with rsync over ssh. The server only needs to serve files (error reports aside, see above).

- Old and new chunks do not fit together: their names count from `origin`, which moves with new lines. So each version of the data goes into its
  own folder `data-<hash>`, built into the page by `VITE_DATA`. `index.html` is replaced last, after a comparison of all contents, and switches
  everything at once. The new folder starts as a copy of the one before, made on the server, so only changes are sent. The version before is kept
  for pages that are still open. Broken connections are tried again.
- `cells` in `index.json` are the 500 m squares each line runs through; `linesNear()` picks by them the lines to load. The plan must stay the same as
  with all lines (there is a test), only their numbers have to be put back (`renumber()`).
- `tools/htaccess` sets caching, and compresses JSON.

## Tests

- The long test of the other trams (`web/test/others.ts`) is shared out among `others1.test.ts` to `others4.test.ts`, which run at the same time;
  all tests take under two minutes. In loops over many points call `assert` only with a finished answer: its message is built every time.
- Test files run with Node's type stripping: no parameter properties in modules that tests import.
