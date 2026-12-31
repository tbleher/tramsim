# Files of the city data

`tools/build_data.py` writes them to `web/public/data/`. Everything is in metres; x is east, y north, z height above sea level, counted from
`origin` in `index.json` (UTM zone 32, EPSG:25832). three.js uses (x, z, -y).

| File | Contents | Read by |
|---|---|---|
| `index.json` | Lines, list of chunks, origin | `model/format.ts` (`Index`) |
| `line_<line>_<direction>.json` | One ride: path, stops, traffic lights | `model/ride.ts` (`LineData`) |
| `times_<line>_<direction>.json` | All departures of a week and a public holiday | `model/timetable.ts` (`Timetable`) |
| `c_<cx>_<cy>.bin` | One square of the city | `model/format.ts` (`parseChunk`) |

A direction such as `0b` is a variant: the same ends, but some stops are left out; `0bb` is a second one.

## index.json

| Field | Meaning |
|---|---|
| `version` | Hash of all files; appended to addresses, so browsers can keep files for good |
| `origin` | East and north of the zero point |
| `chunk`, `grid` | Edge of a chunk (250 m), spacing of the terrain grid (2.5 m) |
| `q` | Units per metre of the positions in chunks (64) |
| `kinds` | Kinds of ground, in the order in which they are painted; `wheat` to `orchard` are fields and the like |
| `cell` | Edge of the squares in `cells` (500 m) |
| `lines` | One entry per ride: `line`, `color`, `headsign`, `file`, `times`, `from`, `to`, `minutes`, `stops` (names), `at` (their places), `cells` (squares the way runs through); `bus`, `solo` or `mini` for shorter buses, `regional` for those of the MVV |
| `colours` | Colours of walls and roofs that the map knows, at most 255 |
| `chunks` | `[cx, cy, bytes]` |

## line_*.json

`path` is a list of x, y, z, x, y, z, ... with a point about every `step` metres. `stops` have `name`, `s` (metres along the path, for the middle of the
vehicle), `arr` and `dep` (seconds after midnight). `turn` is the end of the turning loop, if there is one. `fast` says where a bus may go faster than 50 km/h: from, to (m along the path), km/h. `lights` are the crossings with traffic lights:
where the vehicle would have to wait (`s`), where the crossing is clear (`end`), which way it goes (`turn`), and where the posts stand (`at`, `cars`).
`lamps` are the mapped street lamps that light the way: `s`, x, y and height of the light, one after the other, sorted by `s`.

## times_*.json

`days` has eight entries, Monday to Sunday and public holiday, each an index into `lists`. A list holds `[departure, profile]`; the departure is in seconds after
midnight, beyond 24 h for trips after midnight. A profile lists arrival and departure at each stop, in seconds after the first departure. `first` says at which stop of
the route a profile begins, `beyond` the destination if the vehicle goes on outside the built route.

## Chunks

A chunk is a gzip file:

    "TSC1" | length of the JSON, uint32 | JSON, padded with spaces to 4 bytes | sections, each padded to 4 bytes

All numbers are little-endian. `sections` in the JSON maps each name to `[offset, length]` in bytes, counted from the end of the JSON. Positions are int16 triples
(x, y, z) in units of 1/`q` m from the south-west corner of the chunk (`cx * chunk`, `cy * chunk`) and the height `base`.

| Section | Type | Contents |
|---|---|---|
| `terrain` | int16 | Heights of the grid in cm above `base`, as differences: along each row, and down the first column |
| `bpos`, `bidx`, `battr` | int16, uint32, uint8 | Buildings: corners, triangles, and four bytes per corner: colour (0 to 15), kind (0 wall, 1 and 2 sloping and flat roof), height above the foot in 1/8 m (at most 255), number of the known colour in `colours` of `index.json`, from 1 (0: not known) |
| `bfloor` | int16 | Four numbers per building, in the order of the corners in `bpos`: how many corners, height of the foot in 1/64 m, height of a storey in cm, number of storeys (0: no windows) |
| `rail` | int16 | Middle of the tracks; `runs` in the JSON gives the number of points of each piece |
| `trees` | int16 | x, y, z and height |
| `barriers` | int16 | Points of the hedges, fences and walls, on the ground; `barriers` in the JSON has four numbers for each of them: number of points, kind (`tools/tramdata/barriers.py`), height and thickness in cm |
| `things` | int16 | Lamps, shelters, benches and so on, seven numbers each: x, y, z, kind, direction in degrees from east, and two sizes in dm; see `furniture()` in `tools/tramdata/furniture.py`, and `entrances()` in `entrances.py` for the entrances of the underground |
| `dpos`, `didx` | int16, uint32 | Surfaces of bridges |
| `dedge` | int16 | Pairs of points between which a parapet stands |

More fields of the JSON:

| Field | Contents |
|---|---|
| `base` | Height that all others are counted from, m |
| `ground` | Shapes to paint: `[kind, width, points, ...]`, points as x, y, ... in decimetres from the **north-west** corner, y to the south. With a width it is a line, with 0 an area, whose further lists are holes |
| `signs` | Street name signs: `[x, y, z, [[name, direction], ...]]`, in metres from the corner of the chunk and `base`; directions in degrees from east |
| `shops` | Name boards: `[x, y, z, facing, width, name, kind]` |
| `numbers` | Numbers on the houses: `[x, y, z, facing, number]`, for the middle of the plate |
| `landmarks` | Memorials, works of art, fountains: `[x, y, z, kind, facing, length, width, height, title, second line, text]`, sizes in metres, see `tools/tramdata/landmarks.py` |

The format is written by `tools/tramdata/chunks.py` and read by `web/src/model/format.ts`. Change both together, and build the data again.
