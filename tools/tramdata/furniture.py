"""What stands in the street: lamps, shelters, benches and the like, and the markings of crossings. All from OpenStreetMap; what it does not say is guessed here."""
import collections, math

import numpy as np
import shapely
import shapely.affinity
from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree

from .chunks import rel
from .config import TO_GEO, TO_UTM, TRACK_STEP
from .downloads import overpass

NEAR = 70            # m from a line; further away nobody sees them
# kinds in the chunk files, see web/src/scene/furniture.ts
LAMP, HUNG, SHELTER, BENCH, BASKET, POSTBOX, BOLLARD, STANDS, LANTERN = range(9)
FREE = 2.0           # m from the middle of a lane or track that stay free
AMENITIES = {"bench": BENCH, "waste_basket": BASKET, "post_box": POSTBOX, "bicycle_parking": STANDS, "shelter": SHELTER}


def load_furniture(area):
    """The elements in question by kind of question; one at a time, together they are too much for the server."""
    w, s, e, n = TO_GEO.transform_bounds(*area)
    ask = lambda what, name: overpass(f"[out:json][timeout:90][bbox:{s:.3f},{w:.3f},{n:.3f},{e:.3f}];{what}", name)
    return (ask('node["highway"="street_lamp"];out;', "lamps") + ask('node["amenity"~"^(bench|waste_basket|post_box|bicycle_parking)$"];out;', "furniture")
            + ask('way["amenity"~"^(shelter|bicycle_parking)$"];out geom;', "shelters") + ask('node["barrier"="bollard"];out;', "bollards"),
            ask('node["highway"="crossing"];out;', "crossings"))


def number(t, key, default, low, high):
    try:
        return min(high, max(low, float(t[key].replace("m", "").replace(",", ".").strip())))
    except (KeyError, ValueError):
        return default


def underground(t):
    """Also what is on a floor of a station or shopping centre."""
    level = lambda k: number(t, k, 0, -9, 9)
    return level("layer") < 0 or level("level") != 0 or t.get("indoor") == "yes" or t.get("location") in ("underground", "indoor") or t.get("tunnel", "no") != "no"


def rectangle(points):
    """Middle, length, width and direction of the long side in degrees, of the smallest box around an outline."""
    box = Polygon(points).minimum_rotated_rectangle if len(points) > 3 else None
    if box is None or box.geom_type != "Polygon":
        return None
    c = np.array(box.exterior.coords)[:3]
    a, b = c[1] - c[0], c[2] - c[1]
    if np.hypot(*a) < np.hypot(*b):
        a, b = b, a
    m = box.centroid
    return m.x, m.y, float(np.hypot(*a)), float(np.hypot(*b)), math.degrees(math.atan2(a[1], a[0]))


class Streets:
    """Finds the road, path or line next to a place."""

    def __init__(self, osm):
        self.roads = [(l, w) for k, w, l in osm["lines"] if k == "road"]
        self.paths = [(l, w) for k, w, l in osm["lines"] if k == "path"]
        self.trees = [STRtree([l for l, _ in g]) for g in (self.roads, self.paths)]

    def next(self, p, reach=25, paths=False):
        """(distance, width, direction to it, its own direction), both in degrees from east; None if there is none."""
        best = None
        for g, tree in list(zip((self.roads, self.paths), self.trees))[:2 if paths else 1]:
            for i in tree.query(p, predicate="dwithin", distance=reach):
                l, w = g[i]
                d = l.distance(p)
                if best is None or d < best[0]:
                    best = d, w, l
        if best is None:
            return None
        d, w, l = best
        s = l.project(p)
        q, a, b = l.interpolate(s), l.interpolate(max(0, s - 1)), l.interpolate(min(l.length, s + 1))
        along = math.degrees(math.atan2(b.y - a.y, b.x - a.x))
        return d, w, math.degrees(math.atan2(q.y - p.y, q.x - p.x)) if d > .05 else along + 90, along


def pieces(lines, n=10):
    """Long lines in pieces of a few points: distances to them are found much faster."""
    out = []
    for l in lines:
        c = shapely.get_coordinates(l)
        out += [LineString(c[i:i + n + 1]) for i in range(0, len(c) - 1, n)]
    return out


def pushed(p, shape, blocked, limit=1.6):
    """Moves a place away from the lanes until its shape is clear of them; None if that would be too far."""
    d = blocked.distance(shape)
    if d >= FREE:
        return p
    q = blocked.interpolate(blocked.project(p))
    way = p.distance(q)
    if FREE - d > limit or way < .3:
        return None
    k = (FREE - d + .05) / way
    return Point(p.x + (p.x - q.x) * k, p.y + (p.y - q.y) * k)


def furniture(elements, osm, ways, tracks):
    """[(kind, x, y, direction in degrees, a, b)]; a and b depend on the kind, in m:

    LAMP, LANTERN  height and length of the arm, which points in the direction
    HUNG           height and half the length of the wire, which runs in the direction
    SHELTER        length and width; open to the direction
    BENCH          length; one looks in the direction
    STANDS         length of the row and number of stands; the row runs in the direction
    ways: all lines as one, prepared; tracks: list of the lines that have to stay free, of trams and buses."""
    tracks = pieces(tracks)
    streets, tree, out = Streets(osm), STRtree(tracks), []
    for el in elements:
        t = el["tags"]
        lamp = t.get("highway") == "street_lamp"
        if underground(t) and not (lamp and number(t, "layer", 0, -9, 9) > 0):
            continue
        box = None
        if el["type"] == "way":
            pts = [TO_UTM.transform(q["lon"], q["lat"]) for q in el["geometry"]]
            if not ways.dwithin(Point(pts[0]), NEAR + 20) or not (box := rectangle(pts)):
                continue
            x, y = box[:2]
        else:
            x, y = TO_UTM.transform(el["lon"], el["lat"])
        p = Point(x, y)
        if not ways.dwithin(p, NEAR):
            continue
        kind = LAMP if lamp else BOLLARD if t.get("barrier") == "bollard" else AMENITIES[t["amenity"]]
        near = streets.next(p, paths=kind == BENCH)
        to, along = near[2:] if near else (0, 90)
        a = b = 0
        if kind == LAMP:
            mount = t.get("lamp_mount", "")
            if mount in ("bollard", "ground", "ceiling"):
                continue
            high = 9 if near and near[1] >= 8 and near[0] < near[1] / 2 + 8 else 6.5 if near and near[0] < near[1] / 2 + 6 else 4.5
            a = number(t, "height", high, 2.5, 14)
            if mount == "suspended" or t.get("support") == "wire":
                kind, a, b, to = HUNG, max(7, number(t, "height", 7.5, 5, 12)), 9, along + 90
            elif mount == "wall" or t.get("support") == "wall":
                kind, a, b = LANTERN, min(a, 5), .7
            elif mount in ("bent_mast", "angled_mast", "cantilever_mast"):
                b = 1.8 if a > 7 else 1.1
            elif not mount and a > 5:
                b = 1.4 if a > 7 else .8
        elif kind == SHELTER:
            if not box or box[2] > 30 or box[3] < .6:
                continue
            a, b, along = max(1.5, box[2]), min(5, max(1.1, box[3])), box[4]
            # open to that long side on which the street, or the line of the stop, is
            line = tracks[tree.nearest(p)]
            q = line.interpolate(line.project(p)) if line.dwithin(p, 15) else Point(x + math.cos(math.radians(to)), y + math.sin(math.radians(to)))
            left = math.radians(along + 90)
            to = along + 90 if (q.x - x) * math.cos(left) + (q.y - y) * math.sin(left) > 0 else along - 90
        elif kind == BENCH:
            a = number(t, "seats", 3, 2, 6) * .6
            to = number(t, "direction", None, 0, 360)
            to = 90 - to if to is not None else near[2] if near else 0
        elif kind == STANDS:
            n = max(1, min(10, round(number(t, "capacity", 8, 2, 40) / 2)))
            a, b = (n - 1) * .85, n
            to = box[4] if box else along
            if box:
                a = min(a, max(0, box[2] - 1))
        r = math.radians(to)
        ux, uy = math.cos(r), math.sin(r)
        shape = p if kind in (LAMP, BASKET, POSTBOX, BOLLARD) else None
        if kind in (SHELTER, BENCH, STANDS):            # half the length runs across the direction, but along it for a row
            hx, hy = (ux * a / 2, uy * a / 2) if kind == STANDS else (-uy * a / 2, ux * a / 2)
            wide = b / 2 if kind == SHELTER else .9 if kind == STANDS else .35
            shape = LineString([(x - hx, y - hy), (x + hx + .01, y + hy)]).buffer(wide, cap_style="flat")
        if shape is not None:
            for i in tree.query(shape, predicate="dwithin", distance=FREE):
                p = p and pushed(p, shapely.affinity.translate(shape, p.x - x, p.y - y), tracks[i])
            if p is None or any(tracks[i].distance(shapely.affinity.translate(shape, p.x - x, p.y - y)) < FREE - .1 for i in tree.query(shape.buffer(4))):
                continue
        out.append((kind, p.x, p.y, to % 360, a, b))
    return out


def crossing_marks(nodes, drive, ways):
    """Stripes of zebra crossings and dashed edges of others: [(kind of ground, width, line)], where the map says that they are marked."""
    key = lambda p: (round(p[0], 2), round(p[1], 2))
    on = collections.defaultdict(list)
    for pts, width, _ in drive:
        for i, p in enumerate(pts):
            on[key(p)].append((pts, i, width))
    out, count = [], collections.Counter()
    for el in nodes:
        t = el["tags"]
        marks = t.get("crossing:markings", "")
        zebra = "zebra" in marks or marks not in ("no", "dashes", "lines") and "zebra" in (t.get("crossing"), t.get("crossing_ref"))
        if underground(t) or not (zebra or marks in ("yes", "dashes", "lines", "dots")):
            continue
        x, y = TO_UTM.transform(el["lon"], el["lat"])
        if not ways.dwithin(Point(x, y), 150) or not (found := on.get(key((x, y)))):
            continue
        pts, i, w = max(found, key=lambda f: f[2])
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        n = math.dist(a, b)
        if n < .1:
            continue
        ux, uy = (b[0] - a[0]) / n, (b[1] - a[1]) / n               # along the road
        at = lambda along, side: (x + ux * along - uy * side, y + uy * along + ux * side)
        if zebra:
            for k in range(int((w - .5) // 1) + 1):
                side = -w / 2 + .5 + k + ((w - .5) % 1) / 2
                out.append(("marking", .5, LineString([at(-1.8, side), at(1.8, side)])))
        else:
            out += [("ford", .2, LineString([at(d, -w / 2), at(d, w / 2)])) for d in (-2, 2)]
        count["zebra" if zebra else "ford"] += 1
    return out, count


def section(things, cx, cy, base):
    """For a chunk file: x, y, z as everywhere, then kind, direction in degrees, a and b in dm. things: (kind, x, y, z, direction, a, b), local."""
    a = np.array(things, float)
    return np.column_stack([rel(a[:, 1:4], cx, cy, base), a[:, 0], a[:, 4], a[:, 5:7] * 10]).round().astype("<i2")


def lamps_beside(things, path, reach=16):
    """The lamps that light the way of a ride: [distance along it, x, y, height, ...] in the order in which it passes them.

    path: x, y, z every TRACK_STEP. Lamps much higher or lower than the way belong to another road, or it runs in a tunnel."""
    lamps = [t for t in things if t[0] in (LAMP, HUNG, LANTERN)]
    if not lamps:
        return []
    a = np.array(lamps, float)
    out = np.radians(a[:, 4])
    arm = np.where(a[:, 0] == HUNG, 0, a[:, 6])
    x, y = a[:, 1] + np.cos(out) * arm, a[:, 2] + np.sin(out) * arm
    found = []
    points = STRtree(shapely.points(path[:, :2]))
    near, at = points.query_nearest(shapely.points(x, y), max_distance=reach, all_matches=False)
    for i, k in zip(near, at):
        if abs(a[i, 3] - path[k, 2]) < 3:
            found.append((round(float(k) * TRACK_STEP), round(float(x[i]), 1), round(float(y[i]), 1), round(float(a[i, 3] + a[i, 5]), 1)))
    return [v for f in sorted(found) for v in f]
