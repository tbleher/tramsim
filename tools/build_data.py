#!/usr/bin/env python3
"""Turn open data into small static files the browser can stream.

    .venv/bin/python tools/build_data.py                     # all lines
    .venv/bin/python tools/build_data.py --route 19
    .venv/bin/python tools/build_data.py --route "19:Karlsplatz:Max-Weber-Platz"

--route LINE:FROM:TO may be repeated. FROM/TO are matched against the start of
the stop names in the timetable; both directions are built. Without FROM and
TO ("--route 19") the whole line is built.

Downloads are cached in raw/. Output goes to web/public/data/:
    index.json              lines, chunk list, coordinate origin
    line_<n>_<dir>.json     track path, stops, traffic lights
    times_<n>_<dir>.json    all departures of a week and a public holiday
    c_<cx>_<cy>.bin         one 250 m square (gzip), format: docs/data-format.md

Coordinates: metres in ETRS89/UTM32 minus the origin, x = east, y = north,
z = height. The client maps them to three.js as (x, z, -y).
"""
import argparse, array, collections, hashlib, json, math, random, shutil
import concurrent.futures as cf

import numpy as np
import shapely
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

from tramdata.config import BAYERN, BUS_LINES, CHUNK, CITY, DAY_LINES, GRID, MINI, NIGHT_LINES, OUT, Q, RAW, REGIONAL_LINES, SOLO, TRACK_STEP, log
from tramdata.geometry import gauss, polygons
from tramdata.downloads import download, overpass
from tramdata.timetable import load_gtfs, timetable
from tramdata.track import curved_tracks, make_path
from tramdata.loops import add_loops
from tramdata.terrain import Terrain
from tramdata.housenumbers import by_chunk as plates_by_chunk, hang, house_numbers
from tramdata.osm import KINDS, load_osm
from tramdata.lanes import BUS_FRONT, MINI_FRONT, SOLO_FRONT, bus_lane, road_marks, widened
from tramdata.bridges import Bridges
from tramdata.buildings import CELL, Store, cells, read_buildings, tile_bridges
from tramdata.streetsigns import crossings, nearby, street_signs
from tramdata.shops import GLYPHS, SHOP_REACH, shop_signs, shops
from tramdata.barriers import barriers, by_chunk, load_barriers, sections
from tramdata.landmarks import landmarks, load_landmarks
from tramdata.colours import load_colours, palette
from tramdata.storeys import load_storeys, records
from tramdata.entrances import MOVING, STAIRS, around, entrances, fill, load_entrances
from tramdata.furniture import crossing_marks, furniture, lamps_beside, load_furniture, pieces, section
from tramdata.signals import TRAM_FRONT, car_lights, signal_nodes, tram_signals
from tramdata.chunks import flat_mesh, ground_layers, rel, write_chunk


def rail_pieces(tram, surface, ox, oy):
    """The rails of each chunk, with heights every few metres, split where they cross into another chunk."""
    rails = collections.defaultdict(list)
    for l, _ in tram:
        n = max(1, math.ceil(l.length / TRACK_STEP))
        ds = np.linspace(0, l.length, n + 1)
        pts = [(p.x - ox, p.y - oy, surface(p.x, p.y)) for p in (l.interpolate(d) for d in ds)]
        last = None
        for a, b in zip(pts, pts[1:]):
            key = (int((a[0] + b[0]) / 2 // CHUNK), int((a[1] + b[1]) / 2 // CHUNK))
            if key != last:
                rails[key].append([a])
            rails[key][-1].append(b)
            last = key
    return rails


def plant(osm, buses, bridges, terrain, area, ox, oy, holes):
    """The trees of each chunk: mapped ones, rows, and woods filled at random; none on rails, lanes, decks or water.

    Also returns the places of all of them."""
    rnd = random.Random(1)
    spots = array.array("d")             # x, y, height, x, ...: millions of trees, which would fill gigabytes as lists
    for x, y, h in osm["trees"]:
        try:
            h = float(h.replace("m", ""))
        except (AttributeError, ValueError):
            h = rnd.uniform(8, 15)
        spots.extend((x, y, min(35, max(3, h))))
    for l in osm["rows"]:
        for d in np.arange(0, l.length, 9):
            spots.extend((*l.interpolate(d).coords[0], rnd.uniform(9, 14)))
    for k, g in osm["areas"]:
        if k == "wood":
            g = g.intersection(box(*area))
            if g.is_empty:
                continue
            a, b, c, d = g.bounds
            inside = prep(g)
            for _ in range(int((c - a) * (d - b) / 70)):
                x, y = rnd.uniform(a, c), rnd.uniform(b, d)
                if inside.contains(Point(x, y)):
                    spots.extend((x, y, rnd.uniform(9, 19)))
    keepout = unary_union([l.buffer(2.6) for l, _ in osm["tram"]] + [widened([p["xy"] for p in buses], 2.6)] + [d[0] for d in bridges.decks] + [h.buffer(1) for h in holes]
                          + [g for k, g in osm["areas"] if k == "water"])
    shapely.prepare(keepout)
    pts = np.array(spots).reshape(-1, 3)
    pts = pts[~shapely.contains_xy(keepout, pts[:, 0], pts[:, 1])]
    a = np.column_stack([pts[:, 0] - ox, pts[:, 1] - oy, terrain.h(pts[:, 0], pts[:, 1]), pts[:, 2]])
    a = a[np.isfinite(a[:, 2])]
    home = (a[:, :2] // CHUNK).astype(int)
    order = np.lexsort((home[:, 1], home[:, 0]))             # keeps the order within a chunk
    cuts = np.flatnonzero(np.diff(home[order], axis=0).any(1)) + 1
    trees = {tuple(home[run[0]].tolist()): a[run] for run in np.split(order, cuts)} if len(a) else {}
    log(f"{len(pts)} trees")
    return trees, pts[:, :2]


def deck_sections(bridges, terrain, cx, cy, ox, oy, base):
    """Bridge decks in a chunk, cut into small pieces so they can follow their height profile."""
    sec, ux, uy = {}, ox + cx * CHUNK, oy + cy * CHUNK
    frame = box(ux, uy, ux + CHUNK, uy + CHUNK)
    dv, di, edges, n = [], [], [], 0
    for i, (poly, _) in enumerate(bridges.decks):
        if not poly.intersects(frame):
            continue
        for p in polygons(poly.intersection(frame)):
            a, b_, c, d = p.bounds
            for gx in np.arange(a, c, 5):
                for gy in np.arange(b_, d, 5):
                    for q in polygons(p.intersection(box(gx, gy, gx + 5, gy + 5))):
                        v, t = flat_mesh(q)
                        if len(t):
                            dv += [(x - ox, y - oy, bridges.height(i, x, y)) for x, y in v]
                            di.append(t + n); n += len(v)
        for p in polygons(poly):
            ring = shapely.geometry.polygon.orient(p).exterior.segmentize(4)
            for a, b_ in zip(ring.coords, ring.coords[1:]):
                mx, my = (a[0] + b_[0]) / 2, (a[1] + b_[1]) / 2
                if ux <= mx < ux + CHUNK and uy <= my < uy + CHUNK:
                    ln = math.dist(a, b_) or 1
                    side = mx + (b_[1] - a[1]) / ln * 3, my - (b_[0] - a[0]) / ln * 3
                    # open side: gets a parapet, unless another deck runs alongside
                    if bridges.height(i, mx, my) - float(terrain.h(*side)) > 1.2 and not bridges.deck_near(i, *side):
                        edges += [(x - ox, y - oy, bridges.height(i, x, y)) for x, y in (a, b_)]
    if dv:
        sec["dpos"], sec["didx"] = rel(dv, cx, cy, base), np.concatenate(di).astype("<u4").ravel()
    if edges:
        sec["dedge"] = rel(edges, cx, cy, base)
    return sec


def write_line(folder, ride, signals, lamps, heights, ox, oy):
    """Write path and timetable of a ride; returns its entry for index.json."""
    line, d, trip, p = ride
    local = lambda q: [round(q[0] - ox, 2), round(q[1] - oy, 2), round(q[2], 2), *q[3:]]
    z = gauss(heights(p), 2.0)
    first = p["stops"][0]["dep"]
    name = f"line_{line}_{d}.json"
    info = {"line": line, "color": trip["color"], "headsign": trip["headsign"], "file": name,
            "from": p["stops"][0]["name"], "to": p["stops"][-1]["name"], "minutes": round((p["stops"][-1]["arr"] - first) / 60),
            **({"bus": True} if p.get("bus") else {}), **({"regional": True} if line in REGIONAL_LINES else {}), **({"solo": True} if line in SOLO else {"mini": True} if line in MINI else {}),
            "stops": [s["name"] for s in p["stops"]],
            "at": [[round(float(x - ox)), round(float(y - oy))] for x, y in (p["xy"][round(q / TRACK_STEP)] for q in p["s"][:len(p["stops"])])]}
    body = {**{k: v for k, v in info.items() if k != "at"}, "step": TRACK_STEP,
            "path": [round(float(v), 2) for (x, y), h in zip(p["xy"], z) for v in (x - ox, y - oy, h)],
            "stops": [{"name": s["name"], "s": round(q, 1), "arr": s["arr"], "dep": s["dep"]} for s, q in zip(p["stops"], p["s"])],
            **({"turn": round(p["turn"], 1)} if p.get("turn") else {}), **({"fast": p["fast"]} if p.get("fast") else {}),
            "lights": [{**l, "at": local(l["at"]), "cars": [local(c) for c in l["cars"]]} for l in signals],
            "lamps": lamps_beside(lamps, np.column_stack([p["xy"] - (ox, oy), z]))}
    plan = f"times_{line}_{d}.json"
    info["times"] = plan
    info["cells"] = cells(body["path"])
    first = trip["stops"].index(p["stops"][0])
    (folder / plan).write_text(json.dumps(timetable(trip, first, len(p["stops"])), separators=(",", ":")))
    (folder / name).write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")))
    return info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--route", action="append", help="LINE or LINE:FROM:TO, repeatable (default: all lines)")
    ap.add_argument("--radius", type=float, default=650, help="how far beside the track the city is built, in m")
    args = ap.parse_args()
    routes = [r.split(":") for r in (args.route or [*DAY_LINES, *NIGHT_LINES, *BUS_LINES, *REGIONAL_LINES])]
    if any(len(r) not in (1, 3) for r in routes):
        ap.error("--route must look like 19 or 19:Karlsplatz:Max-Weber-Platz")

    on_road = {*BUS_LINES, *REGIONAL_LINES}

    log("timetable")
    gtfs = load_gtfs({r[0] for r in routes})
    relations = overpass(f'[out:json][timeout:60];relation({CITY})["route"="tram"];out geom;', "routes")
    paths, ways = [], {}
    wanted = [(line, d) for line, d in sorted(gtfs) if line in on_road]
    with cf.ProcessPoolExecutor(4) as ex:                    # finding the lanes takes long, and each line stands alone
        for key, way in zip(wanted, ex.map(bus_lane, [(gtfs[k], *k) for k in wanted])):
            ways[key] = way
    for r in routes:
        for (line, d), trip in sorted(gtfs.items()):
            if line == r[0]:
                log(f"line {line} direction {d} to {trip['headsign']}")
                if line in on_road:
                    if r[1:]:
                        ap.error("bus lines are only built in full")
                    paths.append((line, d, trip, ways[line, d]))
                    continue
                own = [x for x in relations if x["tags"].get("ref") == line]
                paths.append((line, d, trip, make_path(trip, own, *(r[1:] or (None, None)), relations)))

    paths.sort(key=lambda p: len(p[1]))                       # variants last: tests and #line= count the rides
    add_loops([p for p in paths if not p[3].get("bus")])
    buses = [p for *_, p in paths if p.get("bus")]
    lanes = unary_union([LineString(p["xy"]).simplify(.02) for p in buses])          # empty without buses

    corridor = unary_union([LineString(p["xy"]).buffer(args.radius) for *_, p in paths])
    x0, y0, x1, y1 = corridor.bounds
    # origin on the chunk grid, near the middle, so that coordinates stay small
    ox, oy = round((x0 + x1) / 2 / 1000) * 1000, round((y0 + y1) / 2 / 1000) * 1000
    near = prep(corridor)
    chunks = [(cx, cy) for cx in range(math.floor((x0 - ox) / CHUNK), math.ceil((x1 - ox) / CHUNK))
              for cy in range(math.floor((y0 - oy) / CHUNK), math.ceil((y1 - oy) / CHUNK))
              if near.intersects(box(ox + cx * CHUNK, oy + cy * CHUNK, ox + (cx + 1) * CHUNK, oy + (cy + 1) * CHUNK))]
    ax = [ox + min(c[0] for c in chunks) * CHUNK, oy + min(c[1] for c in chunks) * CHUNK,
          ox + (max(c[0] for c in chunks) + 1) * CHUNK, oy + (max(c[1] for c in chunks) + 1) * CHUNK]
    area = (ax[0] - 50, ax[1] - 50, ax[2] + 50, ax[3] + 50)
    log(f"{len(chunks)} chunks, {len(chunks) * CHUNK ** 2 / 1e6:.1f} km2")

    terrain = Terrain(area, [(ox + cx * CHUNK, oy + cy * CHUNK) for cx, cy in chunks])
    log("terrain ready")
    with cf.ProcessPoolExecutor(1) as ex:                    # in a process of its own, which gives back the gigabyte that it needs for reading
        osm = ex.submit(load_osm, area, corridor.buffer(CHUNK * 1.5), [l for p in buses for l in p["tunnels"]]).result()
    osm["tram"] = curved_tracks(osm["tram"])
    ways = unary_union([LineString(p["xy"]).simplify(.3) for *_, p in paths])
    shapely.prepare(ways)
    free = list(getattr(ways, "geoms", [ways])) + [l for l, _ in osm["tram"]]
    ways_down, holes = entrances(load_entrances(area), ways, pieces(free), [(l, w) for k, w, l in osm["lines"] if k == "road"])
    fill(terrain, ways_down, GRID)
    tiles = sorted({(int((ox + (cx + d) * CHUNK) // 2000 * 2), int((oy + (cy + e) * CHUNK) // 2000 * 2))
                    for cx, cy in chunks for d in (0, 1) for e in (0, 1)})
    with cf.ThreadPoolExecutor(2) as ex:
        files = list(ex.map(lambda t: download(f"{BAYERN}/lod2/citygml/{t[0]}_{t[1]}.gml", RAW / f"lod2/{t[0]}_{t[1]}.gml"), tiles))
    log(f"reading {len(files)} building tiles")
    with cf.ProcessPoolExecutor(4) as ex:
        structures = [x for part in ex.map(tile_bridges, files) for x in part]
    bridges = Bridges(osm, structures, terrain, buses)
    log(f"map ready: {len(osm['lines'])} ways, {len(osm['areas'])} areas, {len(bridges.decks)} decks, {len(bridges.floors)} levelled strips")

    def surface(x, y):
        d = bridges.at(x, y)
        return float(terrain.h(x, y)) if d is None else d

    def heights(p):
        """Of the ground along a path; buses also use the bridges of roads."""
        if not p.get("bus"):
            return np.array([surface(x, y) for x, y in p["xy"]])
        return bridges.drive(p)[0]

    # buildings
    buildings, wanted = Store(), set(chunks)
    decks = unary_union([d[0] for d in bridges.decks])
    tracks = unary_union([l.buffer(1) for l, _ in osm["tram"]] + [widened([p["xy"] for p in buses], 1)])
    rail_points = np.array([(x, y, surface(x, y)) for l, _ in osm["tram"] for x, y in l.segmentize(3).coords]
                           + [(x, y, z) for p in buses for (x, y), z in zip(p["xy"], heights(p))])
    rail_points = rail_points[np.isfinite(rail_points[:, 2])]
    coloured = load_colours(area)
    colours, numbers = palette(coloured)
    outlines = np.array([c[0] for c in coloured], object)
    found = STRtree(outlines)

    counted = load_storeys(area)
    plans = np.array([c[0] for c in counted], object)
    drawn, counts, total = STRtree(plans), [c[1] for c in counted], np.zeros(4, int)

    def near_tile(f, tree, shapes, values):
        """The outlines on one tile of buildings, with their colours or storeys."""
        x, y = (int(k) * 1000 for k in f.stem.split("_"))
        i = np.sort(tree.query(box(x - 100, y - 100, x + 2100, y + 2100)))
        return shapes[i], [values[k] for k in i]
    with cf.ProcessPoolExecutor(4) as ex:
        for part, n in ex.map(read_buildings, [(f, wanted, ox, oy, decks, tracks, rail_points, near_tile(f, found, outlines, numbers), near_tile(f, drawn, plans, counts)) for f in files]):
            total[3] += n
            for k, v in part.items():
                buildings.add(k, v)
                total[:3] += np.sum([(1, (a[a[:, 1] == 0, 3] > 0).any(), (a[a[:, 1] > 0, 3] > 0).any()) for _, _, a, _ in v], axis=0, dtype=int)
    del coloured, outlines, found, counted, plans, drawn
    log(f"{total[0]} buildings, {total[1]} with a known colour of the walls, {total[2]} of the roof; {len(colours)} colours; {total[3]} with a known number of storeys")

    # ground colours, shifted to local coordinates and sorted into paint order
    shift = lambda g: shapely.transform(g, lambda c: c - (ox, oy))
    shapes = [(KINDS.index(k), k, 0, shift(g)) for k, g in osm["areas"]] + [(KINDS.index(k), k, w, shift(l)) for k, w, l in osm["lines"]]
    for l, t in osm["tram"]:
        k = "grasstrack" if t.get("surface") in ("grass", "ground") or t.get("tram:track") == "grass" else "track"
        shapes.append((KINDS.index(k), k, 2.7, shift(l)))
    shapely.prepare(lanes)
    signals = signal_nodes()
    cars = car_lights([n for n in signals if n[2].get("highway") == "traffic_signals"], osm["drive"])
    if buses:
        shapes += [(KINDS.index(k), k, w, shift(l)) for k, w, l in road_marks(osm, [p["xy"] for p in buses], cars)]
    elements, zebras = load_furniture(area)
    marks, n = crossing_marks(zebras, osm["drive"], ways)
    shapes += [(KINDS.index(k), k, w, shift(l)) for k, w, l in marks]
    standing = furniture(elements, osm, ways, free)
    marks_ = landmarks(load_landmarks(area), ways, free, holes, {" ", *json.loads(GLYPHS.read_text())["glyphs"]})
    bodies = [Point(m[1:3]).buffer(max(m[4], m[5]) / 2 + .2) for m in marks_]
    log(f"{len(marks_)} memorials, works of art and fountains, {sum(bool(m[7]) for m in marks_)} with a board")
    holes += bodies                        # neither furniture nor trees nor fences in them
    pit = STRtree(holes)
    standing = [t for t in standing if not len(pit.query(Point(t[1:3]), predicate="dwithin", distance=.5))] + ways_down
    log(f"entrances of the underground: {sum(t[0] in (STAIRS, MOVING) for t in ways_down)} stairs, {len(ways_down)} with lifts and signs")
    log(f"{len(standing)} lamps, shelters, benches and so on near the lines; crossings marked: {dict(n)}")

    fences, whose, looks = barriers(load_barriers(area), osm, ways, free)
    outside = np.array([not len(pit.query(LineString([f[:2], f[2:4]]), predicate="dwithin", distance=.5)) for f in fences], bool)        # the openings have walls of their own
    fences, whose = fences[outside], whose[outside]
    log(f"{len(fences)} pieces of {len(set(whose.tolist()))} hedges, fences and walls")
    tree = STRtree([s[3] for s in shapes])

    rails = rail_pieces(osm["tram"], surface, ox, oy)
    trees, stems = plant(osm, buses, bridges, terrain, area, ox, oy, holes)

    # traffic lights and street name signs
    found = crossings(osm["named"], ways)
    nodes = [n for n in signals if ways.dwithin(Point(n[:2]), 60)]        # much faster than the distance: only looks nearby
    places = [p for p in shops() if ways.dwithin(Point(p[0]), SHOP_REACH + 45)]
    spots = [t[1:3] for t in standing] + [m[1:3] for m in marks_] + ((fences[:, :2] + fences[:, 2:]) / 2).tolist()
    with cf.ProcessPoolExecutor(4) as ex:
        walls, houses, taken = (sum(x, []) for x in zip(*ex.map(nearby, [(f, [c for c, _ in found] + [n[:2] for n in nodes], 45, [p[0] for p in places], 25, spots) for f in files])))
    log(f"{len(walls)} buildings near crossings")
    taken = set(taken)                     # the city model has these roofs already
    things = collections.defaultdict(list)
    for i, (kind, x, y, *rest) in enumerate(standing):
        key, z = (int((x - ox) // CHUNK), int((y - oy) // CHUNK)), around(surface, x, y, *rest) if kind in (STAIRS, MOVING) else surface(x, y)
        if i not in taken and key in wanted and math.isfinite(z):
            things[key].append((kind, x - ox, y - oy, z, *rest))
    lamps = [t for ts in things.values() for t in ts]
    stones, first = collections.defaultdict(list), len(standing) + len(marks_)
    for i, (kind, x, y, *rest) in enumerate(marks_, len(standing)):
        key, z = (int((x - ox) // CHUNK), int((y - oy) // CHUNK)), surface(x, y)
        if i not in taken and key in wanted and math.isfinite(z):
            stones[key].append((x - ox - key[0] * CHUNK, y - oy - key[1] * CHUNK, z, kind, *rest))
    outside = np.array([i not in taken for i in range(first, len(spots))], bool)
    fences = by_chunk(fences[outside], whose[outside], looks, surface, ox, oy)
    log(f"{len(lamps)} lamps and so on kept, {len(taken)} things and pieces of fences stand in buildings")
    covered, wall_tree = unary_union([bridges.decks[i][0] for i in bridges.lids]), STRtree(walls)
    rails_all = unary_union([l for l, _ in osm["tram"]])
    shapely.prepare(rails_all)
    everything = unary_union([rails_all, lanes])
    shapely.prepare(everything)
    lights = [tram_signals(p["xy"], p["s"] + [p["turn"]] * bool(p.get("turn")), nodes, cars, everything if p.get("bus") else rails_all,
                           wall_tree, surface, covered, (MINI_FRONT if l in MINI else SOLO_FRONT if l in SOLO else BUS_FRONT) if p.get("bus") else TRAM_FRONT) for l, _, _, p in paths]
    log(f"traffic lights: {sum(map(len, lights))} for trams, {sum(len(l['cars']) for r in lights for l in r)} for cars, counted per ride")
    posts = np.array([q[:2] for r in lights for l in r for q in (l["at"], *l["cars"])]).reshape(-1, 2)
    signs = collections.defaultdict(list)
    for x, y, plates in street_signs(osm, found, walls, np.concatenate([stems, posts]), [d[0] for d in bridges.decks], lanes):
        cx, cy = int((x - ox) // CHUNK), int((y - oy) // CHUNK)
        signs[cx, cy].append((x - ox - cx * CHUNK, y - oy - cy * CHUNK, surface(x, y), plates))
    log(f"{sum(map(len, signs.values()))} street name signs at {len(found)} crossings")
    boards, n = collections.defaultdict(list), 0
    for x, y, z, *rest in shop_signs(places, houses, osm["named"], ways, surface):
        cx, cy = int((x - ox) // CHUNK), int((y - oy) // CHUNK)
        if (cx, cy) in wanted and math.isfinite(z) and not lanes.dwithin(Point(x, y), 2.5):
            boards[cx, cy].append((x - ox - cx * CHUNK, y - oy - cy * CHUNK, z, *rest))
            n += 1
    log(f"{n} shop names of {len(places)} places near the lines, at most {max(map(len, boards.values()), default=0)} in a chunk")

    plates, n = house_numbers(files, osm["named"], ways)
    log(f"{len(plates)} numbers on houses, of {n} addresses near the lines")
    plates = plates_by_chunk(plates, ox, oy)

    # write
    new = OUT.with_name("data.new")        # swapped in at the end, so a failed run changes nothing
    shutil.rmtree(new, ignore_errors=True)
    new.mkdir(parents=True)
    del osm, walls, houses
    listing, total, tris = [], 0, 0
    for cx, cy in chunks:
        ux, uy = ox + cx * CHUNK, oy + cy * CHUNK
        grid = terrain.block(ux, uy)
        base = math.floor(grid.min()) - 1
        cm = np.round((grid - base) * 100).astype(np.int32)
        delta = np.diff(cm, axis=1, prepend=0)
        delta[1:, 0] = np.diff(cm[:, 0])
        sec = {"terrain": delta.astype("<i2")}

        if b := buildings.get((cx, cy)):
            off = np.cumsum([0] + [len(v) for v, *_ in b])
            idx = np.concatenate([t + o for (_, t, *_), o in zip(b, off)])
            sec["bpos"] = rel(np.concatenate([v for v, *_ in b]), cx, cy, base)
            sec["bidx"] = idx.astype("<u4").ravel()
            sec["battr"] = np.concatenate([a for _, _, a, _ in b])
            sec["bfloor"] = records(b, base, Q)
            tris += len(idx)

        runs = rails.get((cx, cy), [])
        if runs:
            sec["rail"] = rel([p for r in runs for p in r], cx, cy, base)
        if (a := trees.get((cx, cy))) is not None:
            sec["trees"] = np.column_stack([rel(a[:, :3], cx, cy, base), np.round(a[:, 3] * Q).astype("<i2")]).astype("<i2")
        if t := things.get((cx, cy)):
            sec["things"] = section(t, cx, cy, base)
        if t := fences.get((cx, cy)):
            sec["barriers"], barred = sections(t, cx, cy, base)

        sec.update(deck_sections(bridges, terrain, cx, cy, ox, oy, base))
        head = {"base": base, "runs": [len(r) for r in runs], "ground": ground_layers(shapes, tree, cx, cy, ox, oy)}
        if "barriers" in sec:
            head["barriers"] = barred
        if s := signs.get((cx, cy)):
            head["signs"] = [[round(x, 2), round(y, 2), round(z - base, 2), plates] for x, y, z, plates in s]
        if s := boards.get((cx, cy)):
            head["shops"] = [[round(x, 2), round(y, 2), round(z - base, 2), a, round(w, 2), name, kind] for x, y, z, a, w, name, kind in s]
        if (s := plates.get((cx, cy))) and (s := hang(s, cm, base, GRID)):
            head["numbers"] = s
        if s := stones.get((cx, cy)):
            head["landmarks"] = [[round(x, 2), round(y, 2), round(z - base, 2), kind, round(to), *(round(v, 2) for v in size_), *said] for x, y, z, kind, to, *size_, title, more, text in s for said in [(title, more, text)]]
        size = write_chunk(new / f"c_{cx}_{cy}.bin", head, sec)
        listing.append([cx, cy, size])
        total += size

    lines = [write_line(new, ride, crossing, lamps, heights, ox, oy) for ride, crossing in zip(paths, lights)]
    version = hashlib.sha1(b"".join(f.read_bytes() for f in sorted(new.glob("*")))).hexdigest()[:10]
    (new / "index.json").write_text(json.dumps({"version": version, "origin": [ox, oy], "chunk": CHUNK, "cell": CELL, "grid": GRID, "q": Q, "kinds": KINDS, "colours": colours,
                                                "lines": lines, "chunks": listing}, ensure_ascii=False, separators=(",", ":")))
    shutil.rmtree(OUT, ignore_errors=True)
    new.rename(OUT)
    log(f"wrote {len(listing)} chunks, {total / 1e6:.2f} MB, {tris} building triangles; largest chunk {max(c[2] for c in listing) / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
