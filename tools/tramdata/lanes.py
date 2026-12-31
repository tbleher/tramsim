"""The lanes of the buses, and road markings beside them.

OSM draws a road as one line along its middle, with the number of lanes at best. From that the lane of a bus is guessed: the
rightmost one, the leftmost of its own direction before a left turn. Corners get the radius a bus can drive."""
import collections, contextlib, io, math, sys

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import substring, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

from .config import BUS_LINES, CITY, MINI, REGIONAL_LINES, TO_GEO, TO_UTM, TRACK_STEP, log
from .geometry import gauss
from .downloads import overpass
from .track import stitch
from .osm import road_width

BUS_FRONT = 9.0      # from the middle to the front of the bus (BUS_LENGTH / 2 in web/src/model/traffic.ts), m
SOLO_FRONT = 6.0
MINI_FRONT = 4.0
BUS_RADIUS = 9.5     # tightest bend, m
MINI_RADIUS = 6.5
LANE = 3.5           # widest lane, m; what is left of a wider road is taken for parked cars


def number(t, key):
    try:
        return int(t[key])
    except (KeyError, ValueError):
        return 0


def lanes_of(t):
    """(lanes in all, their width, those along the way, those against it)"""
    if "highway" not in t:                                   # a tram track that buses use too
        t = {"highway": "busway", "oneway": "yes"}
    w = road_width(t) or 3.5
    one = t.get("oneway") in ("yes", "-1") or t.get("junction") == "roundabout"
    if t.get("highway") in ("service", "busway") and not one:
        w = max(w, 6.5)
    n = number(t, "lanes") or (max(1, round(w / LANE)) if one else 2)
    if one:
        fore = 0 if t.get("oneway") == "-1" else n
    else:
        n = max(2, n)
        back = number(t, "lanes:backward")
        fore = min(n - 1, number(t, "lanes:forward") or (n - back if 0 < back < n else n // 2))
    return n, min(LANE, w / n), fore, n - fore


def allowed(t, forward):
    """Speed limit for a bus by the tags of a road, in km/h; 0 if the map does not know it."""
    text = t.get("maxspeed:forward" if forward else "maxspeed:backward") or t.get("maxspeed") or ""
    most = 100 if t.get("highway") == "motorway" or t.get("motorroad") == "yes" else 80
    if text in ("none", "DE:motorway", "DE:rural") or not text and (most == 100 or "DE:rural" in (t.get("source:maxspeed"), t.get("maxspeed:type"), t.get("zone:traffic"))):
        return most
    return min(most, int(text)) if text.isdigit() else 0


def fast_parts(top, at, length):
    """Where a bus may drive faster than in town: [[from, to, km/h]], in m along its path. top: limits at the places `at`."""
    top = top.copy()
    for run in np.split(np.flatnonzero(top == 0), np.flatnonzero(np.diff(np.flatnonzero(top == 0)) > 1) + 1):
        if len(run) and run[0] > 0 and run[-1] < len(top) - 1 and at[run[-1]] - at[run[0]] < 400:      # a short piece without a limit has that of its neighbours
            top[run] = min(top[run[0] - 1], top[run[-1] + 1])
    cuts = [0, *(np.flatnonzero(np.diff(top)) + 1).tolist(), len(top)]
    return [[round(float(at[a])), round(float(at[b])) if b < len(top) else round(length), int(top[a])] for a, b in zip(cuts, cuts[1:]) if top[a] > 50]


def bus_path(trip, line, variant=False):
    """Like make_path(), but in the lane of a bus. Also returns which points are on bridges, and the tunnels."""
    regional = line in REGIONAL_LINES                        # driven by many companies
    refs, whose = "|".join(REGIONAL_LINES if regional else BUS_LINES), '"network"~"Verkehrs- und Tarifverbund"' if regional else '"operator"~"Münchner Verkehrsgesellschaft"'
    elements = overpass(f'[out:json][timeout:90];relation({CITY})["route"="bus"]["ref"~"^({refs})$"][{whose}];'
                        'out geom;way(r);out tags;', "regional" if regional else "buses")
    tags = {e["id"]: e.get("tags", {}) for e in elements if e["type"] == "way"}
    routes = [l for r in elements if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None]
    shape, best = on_roads(with_ends(LineString(trip["shape"]), trip["stops"], routes, line), routes), (1e9, None)
    probe = [shape.interpolate(s) for s in np.arange(0, shape.length, 10)]
    for r in elements:
        if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None and l.project(probe[0]) < l.project(probe[-1]):
            off = [l.distance(p) for p in probe]
            ends = max(l.distance(Point(trip["stops"][i]["xy"])) for i in (0, -1))      # some routes begin a street too late
            if max(off) < 60 and ends < 25 and abs(l.length / shape.length - 1) < .03:         # neither detours nor loops missing
                best = min(best, (float(np.mean(off)), r), key=lambda t: t[0])
    # MVG's shape sometimes makes a detour that the running times know nothing of: then take the usual route past all stops
    at = [2.0 * i for i in along(np.array([shape.interpolate(v).coords[0] for v in np.arange(0, shape.length, 2)]), [p["xy"] for p in trip["stops"]], 5)]
    fast = [i for i, (a, b, p, q) in enumerate(zip(at, at[1:], trip["stops"], trip["stops"][1:])) if (b - a) / max(60, q["arr"] - p["dep"]) > 75 / 3.6]
    # nor does a bus turn on the spot and drive back the same way
    dense = np.array([shape.interpolate(v).coords[0] for v in np.arange(0, shape.length, 2)])
    back = np.hypot(*(dense[60:] - dense[:-60]).T).min(initial=9) < 3 and not variant
    if fast or back:
        for r in elements:
            if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None and l.length < shape.length:
                off = [l.distance(Point(p["xy"])) for p in trip["stops"]]
                if max(off) < 50 and l.project(Point(trip["stops"][0]["xy"])) < l.project(Point(trip["stops"][-1]["xy"])):
                    if variant:                         # OSM only knows the usual way: take no more of it than needed
                        i, j = max(0, fast[0] - 1), min(len(at) - 1, fast[-1] + 2)      # the stop there can lie on the detour
                        a, b = (l.project(Point(trip["stops"][k]["xy"])) for k in (i, j))
                        length, shape = shape.length, LineString([*substring(shape, 0, at[i]).coords, *substring(l, a, b).coords, *substring(shape, at[j], shape.length).coords])
                        log(f"  the MVG shape is too long from {trip['stops'][i]['name']} to {trip['stops'][j]['name']}: {length:.0f} m cut to {shape.length:.0f} m")
                        best = 1e9, None
                        break
                    best = min(best, (0.0, r), key=lambda t: t[0])
                    log(f"  the MVG shape makes a detour, using the OSM route of {l.length:.0f} instead of {shape.length:.0f} m")
        if best[0] > 1e8 and fast and not variant:       # OSM does not know the line either: take the way of another line there
            i, j = max(0, fast[0] - 1), min(len(at) - 1, fast[-1] + 2)
            ways = []
            for r in elements:
                if r["type"] == "relation" and (l := stitch(r)) is not None:
                    a, b = (l.project(Point(trip["stops"][k]["xy"])) for k in (i, j))
                    if a < b and all(substring(l, a, b).distance(Point(p["xy"])) < 30 for p in trip["stops"][i:j + 1]):
                        ways.append((b - a, r["tags"]["ref"], substring(l, a, b)))
            if ways:
                length, ref, piece = min(ways, key=lambda w: w[0])
                log(f"  the MVG shape makes a detour from {trip['stops'][i]['name']} to {trip['stops'][j]['name']}: {at[j] - at[i]:.0f} m, {length:.0f} m by the way of line {ref}")
                shape = LineString([*substring(shape, 0, at[i]).coords, *piece.coords, *substring(shape, at[j], shape.length).coords])
    legs = []                                                # (points, tags, along the way)
    if best[0] < 5:
        parts = [m for m in best[1]["members"] if m["type"] == "way" and not m["role"] and m.get("geometry")]
        ends = [[TO_UTM.transform(p["lon"], p["lat"]) for p in m["geometry"]] for m in parts]
        last = None
        for i, (m, pts) in enumerate(zip(parts, ends)):
            ahead = i + 1 < len(ends) and min(math.dist(pts[0], q) for q in (ends[i + 1][0], ends[i + 1][-1])) < 1
            forward = not (ahead if last is None else math.dist(pts[-1], last) < math.dist(pts[0], last))
            legs.append((pts if forward else pts[::-1], tags.get(m["ref"], {}), forward, pts))
            last = legs[-1][0][-1]
        log(f"  OSM roads follow the MVG shape, mean deviation {best[0]:.2f} m")
    else:
        legs = match_roads(shape, line)

    # middle of the road: points every metre with the direction there, and the choice of lanes
    mid, way, tunnels, top = [], [], [], []
    for pts, t, forward, road in legs:
        n, w, fore, back = lanes_of(t)
        mine, half = max(1, fore if forward else back), n * w / 2
        info = half - w / 2, half - mine * w + w / 2, t.get("bridge", "no") != "no"
        if t.get("tunnel") == "yes":
            tunnels.append(LineString(road))                 # as in the map, where load_osm() looks for it
        for a, b in zip(pts, pts[1:]):
            d, k = math.dist(a, b), max(1, round(math.dist(a, b)))
            for j in range(k if d > .01 else 0):
                f = (j + .5) / k
                mid.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (b[0] - a[0]) / d, (b[1] - a[1]) / d, d / k))
                way.append(info)
                top.append(allowed(t, forward))
    mid, way = np.array(mid), np.array(way, float)
    s, n = np.cumsum(mid[:, 4]) - mid[:, 4] / 2, len(mid)
    stops = trip["stops"]
    at = [s[i] for i in along(mid[:, :2], [p["xy"] for p in stops], 40)]

    # lane, as a distance to the right of the middle; time to change it is needed before left turns and behind stops
    want = way[:, 0].copy()
    angle = np.arctan2(mid[:, 3], mid[:, 2])
    bend = lambda i: (angle[min(n - 1, i + 14)] - angle[max(0, i - 14)] + math.pi) % (2 * math.pi) - math.pi
    turns = np.array([bend(i) for i in range(n)])
    for run in np.split(np.flatnonzero(turns > .9), np.flatnonzero(np.diff(np.flatnonzero(turns > .9)) > 1) + 1):
        if len(run):
            corner = run[len(run) // 2]
            a = max([s[corner] - 50] + [q + 22 for q in at if q < s[corner] + 5])
            before = (s >= a) & (s < s[corner])
            want[before] = way[before, 1]
    offset = gauss(want, 7)
    xy = mid[:, :2] + np.column_stack([mid[:, 3], -mid[:, 2]]) * offset[:, None]
    xy = drivable(xy, MINI_RADIUS if line in MINI else BUS_RADIUS)
    full = LineString(xy)
    k = int(full.length // TRACK_STEP)
    xy = np.array([full.interpolate(i * TRACK_STEP).coords[0] for i in range(k + 1)])
    line = LineString(xy)
    fine = np.array([line.interpolate(d).coords[0] for d in np.arange(0, line.length, .5)])
    pos = [float(i) / 2 for i in along(fine, [p["xy"] for p in stops], 80)]
    # the bus stands behind the start of its path and before the end of it with its whole length
    pos[0], pos[-1] = max(pos[0], 0.1), min(pos[-1], line.length - .1)
    if any(q - p < 20 for p, q in zip(pos, pos[1:])):
        sys.exit(f"stops of bus to {trip['headsign']} are not in order along the road: {[round(p) for p in pos]}")
    over = [Point(p[:2]) for p, i in zip(mid, way) if i[2]]
    decks = unary_union(over).buffer(45)
    shapely.prepare(decks)
    # not where it passes below its own bridge a little later, as at the motorway exit of X200: only near the same place along the way
    there = s[way[:, 2] > 0] * line.length / (s[-1] + mid[-1, 4] / 2)
    same = np.abs(np.subtract.outer(np.arange(len(xy)) * TRACK_STEP, there)).min(1) < 45 + 60 if over else np.zeros(len(xy), bool)
    if over and (n := (shapely.contains_xy(decks, xy[:, 0], xy[:, 1]) & ~same).sum()):
        log(f"  passes its own bridge once more for {n * TRACK_STEP:.0f} m, on the ground")
    off = [math.dist(line.interpolate(v).coords[0], p["xy"]) for v, p in zip(pos, stops)]
    log(f"  lane found, stops at most {max(off):.0f} m from it, tightest bend {1 / max(1e-6, curvature(xy, 2).max()):.1f} m")
    return {"xy": xy, "stops": stops, "s": pos, "turn": None, "bus": True, "on": same & (shapely.distance(unary_union(over), shapely.points(xy)) < 9) if over else same, "bridge": same & shapely.contains_xy(decks, xy[:, 0], xy[:, 1]),
            "fast": fast_parts(np.array(top), s * line.length / (s[-1] + mid[-1, 4] / 2), line.length),
            "below": shapely.distance(unary_union(tunnels), shapely.points(xy)) < 12 if tunnels else np.zeros(len(xy), bool), "tunnels": tunnels}


def bus_lane(args):
    """bus_path() for a worker process; its messages come out together."""
    trip, line, d = args
    text = io.StringIO()
    with contextlib.redirect_stdout(text):
        path = bus_path(trip, line, d.endswith("b"))
    print(f"line {line} direction {d} to {trip['headsign']}\n{text.getvalue()}", end="", flush=True)
    return path


def with_ends(shape, stops, routes, line):
    """MVG's shape sometimes stops short of the first or last stop: add what is missing from an OSM route of the line."""
    for i in (0, -1):
        end, stop = Point(shape.coords[i]), Point(stops[i]["xy"])
        if shape.distance(stop) < 100:
            continue
        find = lambda routes: [(b - a, l, a, b) for l in routes if l.distance(end) < 15 and l.distance(stop) < 30
                for a, b in [sorted((l.project(end), l.project(stop)))] if (l.project(stop) > l.project(end)) == (i == -1) and b - a < 1500]
        more = find(routes)
        if not more:                                         # routes of other companies (X80)
            y, x = TO_GEO.transform(*stops[i]["xy"])[::-1]
            more = find([l for r in overpass(f'[out:json][timeout:60];relation(around:60,{y:.5f},{x:.5f})["route"="bus"]["ref"="{line}"];out geom;', f"end{line}")
                         if (l := stitch(r)) is not None])
        if not more:
            log(f"  the MVG shape ends {end.distance(stop):.0f} m from {stops[i]['name']}, and OSM does not know the way")
            continue
        _, l, a, b = min(more, key=lambda m: m[0])
        extra = list(substring(l, a, b).coords)
        shape = LineString([*shape.coords, *extra[1:]] if i else [*extra[:-1], *shape.coords])
        log(f"  the MVG shape lacks {b - a:.0f} m at {stops[i]['name']}, taken from OSM")
    return shape


def on_roads(shape, routes):
    """Where MVG does not know the road, its shape is a straight line across country (132, 159): there take the way of the line in OSM."""
    p = np.array(shape.coords)
    for i in np.flatnonzero(np.hypot(*np.diff(p, axis=0).T) > 400)[::-1]:       # from the end, so that the numbers before stay right
        ways = []
        for l in routes:
            near = shapely.dwithin(l, shapely.points(p), 5)
            a, b = np.flatnonzero(near[:i + 1]), np.flatnonzero(near[i + 1:])
            if len(a) and len(b):
                a, b = a[-1], i + 1 + b[0]
                u, v = l.project(Point(p[a])), l.project(Point(p[b]))
                direct = LineString(p[a:b + 1]).length
                if direct < 1.02 * (v - u) and v - u < 2.5 * direct and max(l.distance(Point(q)) for q in p[a:b + 1]) < 60:
                    ways.append((v - u, a, b, l, u))
        if ways:
            length, a, b, l, u = min(ways, key=lambda w: w[0])
            log(f"  the MVG shape goes {math.dist(p[i], p[i + 1]):.0f} m across country, {length:.0f} m by the way of the line in OSM")
            p = np.concatenate([p[:a], np.array(substring(l, u, u + length).coords), p[b + 1:]])
    return LineString(p)


def match_roads(shape, line):
    """For routes that OSM does not know: the MVG shape itself, cut into pieces, each with the tags of the road below it."""
    p = [TO_GEO.transform(*c) for c in shape.simplify(5).coords]
    ways = []
    for i in range(0, len(p) - 1, 60):                       # long lists of points are too much for one query
        spots = ",".join(f"{y:.5f},{x:.5f}" for x, y in p[i:i + 61])
        ways += overpass(f'[out:json][timeout:60];way(around:12,{spots})["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|'
                         'unclassified|living_street|service|busway|pedestrian)(_link)?$"];out geom;', f"roads{line}")
    lines = [LineString([TO_UTM.transform(q["lon"], q["lat"]) for q in w["geometry"]]) for w in ways]
    tree, legs, found, last = STRtree(lines), [], 0, None
    at = np.append(np.arange(0, shape.length, 4), shape.length)
    xy = [shape.interpolate(v).coords[0] for v in at]
    for a, b in zip(xy, xy[1:]):
        if math.dist(a, b) < .01:
            continue
        m, u = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), np.subtract(b, a) / math.dist(a, b)
        best = None
        for i in tree.query(m, predicate="dwithin", distance=6):
            s = lines[i].project(m)
            v = np.subtract(lines[i].interpolate(s + 1).coords[0], lines[i].interpolate(max(0, s - 1)).coords[0])
            c = float(u @ v) / (np.hypot(*v) or 1)
            cost = lines[i].distance(m) + 6 * (1 - abs(c)) + (.5 if last is not None and i != last[0] else 0)
            if abs(c) > .7 and (best is None or cost < best[0]):
                best = cost, i, c > 0
        found += best is not None
        last = best[1:] if best else last or (0, True)
        if legs and legs[-1][3] == last:
            legs[-1][0].append(b)
        else:
            legs.append(([a, b], ways[last[0]]["tags"], last[1], last))
    log(f"  no OSM route: MVG shape matched to roads, {100 * found / (len(xy) - 1):.0f} % found")
    return [(pts, t, forward, lines[i].coords) for pts, t, forward, (i, _) in legs]


def along(line, points, gap):
    """For points in the order of a line that may pass a place twice: index of the nearest place on the line for each.

    Two of them are at least `gap` points apart."""
    d = np.array([np.hypot(*(line - p).T) for p in points])
    cost, back = d[0] ** 2, []
    for row in d[1:]:
        low = np.minimum.accumulate(cost)
        first = np.where(cost == low, np.arange(len(cost)), 0)
        back.append(np.concatenate([np.zeros(gap, int), np.maximum.accumulate(first)[:-gap]]))
        cost = np.concatenate([np.full(gap, 1e12), low[:-gap]]) + row ** 2
    out = [int(cost.argmin())]
    for b in back[::-1]:
        out.append(int(b[out[-1]]))
    return out[::-1]


def curvature(xy, k):
    """1 / radius at each point, from the points k before and behind."""
    p = np.pad(xy, ((k, k), (0, 0)), mode="edge")
    a, b, c = p[:-2 * k], xy, p[2 * k:]
    area = np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0])
    out = 2 * area / np.maximum(1e-3, np.hypot(*(b - a).T) * np.hypot(*(c - b).T) * np.hypot(*(c - a).T))
    out[:k] = out[-k:] = 0
    return out


def drivable(xy, radius=BUS_RADIUS):
    """Take out the loops an inner lane makes at corners, then widen bends until a bus gets round."""
    a, d = xy[:-1], np.diff(xy, axis=0)
    jump = np.zeros(len(xy), int)                            # piece i crosses the piece this many further on
    cross = lambda p, q: p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]
    for k in range(2, 26):
        p, q, w = d[:-k], d[k:], a[k:] - a[:-k]
        den = cross(p, q)
        with np.errstate(divide="ignore", invalid="ignore"):
            t, u = cross(w, q) / den, cross(w, p) / den
        jump[:len(p)][(t >= 0) & (t <= 1) & (u >= 0) & (u <= 1)] = k
    i, keep = 0, []
    while i < len(xy):
        keep.append(xy[i])
        i += jump[i] + 1
    line = LineString(keep)
    xy = np.array([line.interpolate(d).coords[0] for d in np.arange(0, line.length, 1)])
    start = xy.copy()
    for _ in range(1500):
        tight = curvature(xy, 3) > 1 / radius
        tight &= np.hypot(*(xy - start).T) < 6          # where there is no room, a tighter bend has to do
        if not tight.any():
            break
        soft = np.convolve(tight, np.ones(5), "same") > 0
        soft[:2] = soft[-2:] = False
        mean = xy.copy()
        mean[1:-1] = (xy[:-2] + 2 * xy[1:-1] + xy[2:]) / 4
        xy[soft] = mean[soft]
    return gauss(xy, 1.5)


def widened(paths, r, exact=.05):
    """The area within r of any of the paths. One by one: buffering all of them at once takes many minutes, as they nearly coincide."""
    return unary_union([LineString(p).simplify(exact).buffer(r) for p in paths])


def road_marks(osm, paths, cars):
    """Kerbs, lane lines and stop lines of the roads near a bus line, and the asphalt a bus needs: [(kind, width, line)]"""
    near, out = prep(widened(paths, 120, 5)), []
    arms = collections.defaultdict(list)
    for pts, width, _ in osm["drive"]:
        if width > 4:
            for i, p in enumerate(pts):
                arms[p] += [width] * ((i > 0) + (i < len(pts) - 1))
    junctions = [Point(p).buffer(max(w) / 2 + 3) for p, w in arms.items() if len(w) > 2 and near.contains(Point(p))]
    tree = STRtree(junctions)
    for l, t in osm["lanes"]:
        if not near.intersects(l):
            continue
        out.append(("kerb", road_width(t) + .5, l))
        n, w, fore, back = lanes_of(t)
        if t["highway"].replace("_link", "") not in ("primary", "secondary", "tertiary", "trunk") or l.length < 3:
            continue
        cut = unary_union([junctions[i] for i in tree.query(l.buffer(n * w / 2))])
        for i in range(1, n):
            # lanes along the way are on its right; negative distances are to the right
            d = i * w - n * w / 2
            piece = l.offset_curve(d) if abs(d) > .05 else l
            middle = bool(fore and back) and i == fore
            out += [("marking" if middle and n > 3 else "dashes", .2, p) for g in [piece.difference(cut)]
                    for p in getattr(g, "geoms", [g]) if p.geom_type == "LineString" and p.length > 3]
    for x, y, deg, half, one in cars:
        if near.contains(Point(x, y)):
            d = math.radians(deg)
            a, b = -half + .3 if one else .2, half - .3
            out.append(("marking", .4, LineString([(x + math.sin(d) * o, y - math.cos(d) * o) for o in (a, b)])))
    done = Polygon()                                         # many lines share a lane
    for path in paths:
        l = LineString(path).simplify(.05)
        new = l.difference(done)
        done = done.union(l.buffer(.4))
        for part in getattr(new, "geoms", [new]):
            if part.length > 1:
                out += [("kerb", 4.1, part), ("road", 3.6, part)]
    return out
