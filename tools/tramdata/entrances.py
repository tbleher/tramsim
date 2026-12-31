"""Entrances of the underground: stairs that lead down from the street, lifts, and masts with the U. From OpenStreetMap."""
import math

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree

from .config import TO_GEO, TO_UTM
from .downloads import overpass
from .furniture import NEAR, number

# more kinds of things in the chunk files, see furniture.py and web/src/scene/entrances.ts
STAIRS, MOVING, LIFT, SIGN = range(9, 13)
AROUND = 40          # m around an entrance in which its stairs and lifts are looked for
CLEAR = 1.2          # m between an opening and the lanes and tracks


def load_entrances(area):
    w, s, e, n = TO_GEO.transform_bounds(*area)
    find = f'[out:json][timeout:90][bbox:{s:.3f},{w:.3f},{n:.3f},{e:.3f}];node["railway"="subway_entrance"]'
    return overpass(f"{find};out;", "entrances"), overpass(f'{find}->.e;(way(around.e:{AROUND})["highway"="steps"];node(around.e:{AROUND})["highway"="elevator"];);out geom;', "stairs")


def levels(t):
    out = set()
    for part in t.get("level", "").replace(",", ";").split(";"):
        try:
            out.add(float(part))
        except ValueError:
            pass
    return out


def flights(ways, doors):
    """Stairs from the street down below it: [(top, bottom, width, whether they move)]."""
    tree, out = STRtree(doors), []
    for el in ways:
        t = el["tags"]
        if el["type"] != "way" or not (l := levels(t)) or 0 not in l or min(l) >= 0 or t.get("tunnel", "no") != "no":
            continue
        p = [TO_UTM.transform(q["lon"], q["lat"]) for q in el["geometry"]]
        ends = [doors[tree.nearest(Point(q))].distance(Point(q)) for q in (p[0], p[-1])]
        if min(ends) > 15 or math.dist(p[0], p[-1]) < 2.5:
            continue
        up = t.get("incline")
        if up == "up" or up != "down" and ends[1] < ends[0]:
            p.reverse()
        moves = t.get("conveying", "no") != "no"
        out.append((np.array(p[0]), np.array(p[-1]), number(t, "width", 1.4 if moves else 2.4, 1, 8), moves))
    return out


def openings(stairs):
    """Stairs beside each other share one: [(middle, direction down, length, width, whether some move)]."""
    groups = []
    for f in sorted(stairs, key=lambda f: (f[3], -f[2], *f[0])):          # the wide fixed ones first, they give the direction
        d = (f[1] - f[0]) / math.dist(f[0], f[1])
        for g in groups:
            top, e = g[0][0], g[1]
            side = np.array([-e[1], e[0]])
            if d @ e > .95 and any(abs((f[0] - h[0]) @ side) < (f[2] + h[2]) / 2 + 1.5 and abs((f[0] - h[0]) @ e) < 5 for h in g[0:1] + g[2:]):
                g.append(f)
                break
        else:
            groups.append([f, d])
    out = []
    for first, d, *more in groups:
        all_, side = [first, *more], np.array([-d[1], d[0]])
        # two flights drawn too close to each other still need their width
        low = min((f[0] - first[0]) @ side - f[2] / 2 for f in all_)
        high = max(max((f[0] - first[0]) @ side + f[2] / 2 for f in all_), low + sum(f[2] for f in all_))
        high = min(high, low + 12)
        start = min((f[0] - first[0]) @ d for f in all_)
        long = min(9, max(3.5, .8 * max((f[1] - first[0]) @ d for f in all_) - start))
        out.append((first[0] + d * (start + long / 2) + side * (low + high) / 2, d, float(long), float(high - low), any(f[3] for f in all_)))
    return out


def rectangle(m, d, long, wide, more=0):
    u, v = d * (long / 2 + more), np.array([-d[1], d[0]]) * (wide / 2 + more)
    return Polygon([m - u - v, m + u - v, m + u + v, m - u + v])


def around(surface, x, y, to, long, wide):
    """Height of the pavement around an opening: the terrain model often has a hollow where the stairs are."""
    d = np.array([math.cos(math.radians(to)), math.sin(math.radians(to))])
    ring = rectangle(np.array([x, y]), d, long, wide, 1.5).exterior.segmentize(2).coords[:-1]
    z = [h for h in (surface(*p) for p in ring) if math.isfinite(h)]
    return float(np.percentile(z, 60)) if z else math.nan


def fill(terrain, things, grid):
    """The terrain model has a hollow at every flight of stairs: raise it to the plane of the ground around, but nothing further away than 5 m."""
    for kind, x, y, to, long, wide in things:
        if kind not in (STAIRS, MOVING):
            continue
        shape = rectangle(np.array([x, y]), np.array([math.cos(math.radians(to)), math.sin(math.radians(to))]), long, wide)
        i, j, n = round((x - terrain.x0) / grid), round((y - terrain.y0) / grid), int(18 / grid)
        part = terrain.g.read(j - n, j + n + 1, i - n, i + n + 1)
        if part.shape != (2 * n + 1, 2 * n + 1) or not np.isfinite(part).all():
            continue
        gx, gy = np.meshgrid(np.arange(-n, n + 1) * grid, np.arange(-n, n + 1) * grid)
        away = shapely.distance(shapely.points(gx + terrain.x0 + i * grid, gy + terrain.y0 + j * grid), shape)
        use = (away > 3) & (away < 9)
        for _ in range(6):                              # what lies deeper is another hollow, what is higher a mound
            a = np.column_stack([gx[use], gy[use], np.ones(use.sum())])
            plane = np.dstack([gx, gy, np.ones(gx.shape)]) @ np.linalg.lstsq(a, part[use], rcond=None)[0]
            better = use & (part > plane - .25) & (part < plane + .5)
            if better.sum() < 12 or (better == use).all():
                break
            use = better
        low = (away < 5) & (part < plane - .05)
        part[low] = plane[low]
        terrain.g.write(j - n, i - n, part)


def entrances(found, ways, lanes, roads):
    """[(kind, x, y, direction in degrees, a, b)] as in furniture.py, and the outlines of the openings.

    STAIRS, MOVING  length and width; the direction leads down; MOVING has escalators beside the stairs
    LIFT            length and width; its door looks in the direction
    SIGN            height, 0; the U is read from the direction and from behind
    ways: all lines as one, prepared; lanes: lines that stay free; roads: [(line, width)]."""
    nodes, near = found
    nodes = [n for n in nodes if not number(n["tags"], "level", 0, -9, 9)]
    doors = [Point(TO_UTM.transform(n["lon"], n["lat"])) for n in nodes]
    if not doors:
        return [], []
    tree, street, out, holes = STRtree(lanes), STRtree([l for l, _ in roads]), [], []
    on_road = lambda g: any(roads[i][0].distance(g) < roads[i][1] / 2 for i in street.query(g, predicate="dwithin", distance=12))
    free = lambda g, d: not len(tree.query(g, predicate="dwithin", distance=d))
    degrees = lambda d: math.degrees(math.atan2(d[1], d[0])) % 360
    for m, d, long, wide, moves in openings(flights(near, doors)):
        if not ways.dwithin(Point(m), NEAR):
            continue
        # drawn a little too close to the road: narrower
        while wide > 2 and not (free(shape := rectangle(m, d, long, wide, .3), CLEAR + .5) and not on_road(shape)):
            wide -= .4
        shape = rectangle(m, d, long, wide, .3)
        if not free(shape, CLEAR + .5) or on_road(shape) or any(shape.intersects(h) for h in holes):
            continue
        holes.append(shape)
        out.append((MOVING if moves and wide > 2.6 else STAIRS, float(m[0]), float(m[1]), degrees(d), long, wide))
    # lifts in the open; the door towards the nearest entrance
    names = STRtree(doors)
    for el in near:
        if el["type"] != "node" or 0 not in levels(el["tags"]) or el["tags"].get("indoor") == "yes":
            continue
        p = Point(TO_UTM.transform(el["lon"], el["lat"]))
        shape = p.buffer(1.4)
        if ways.dwithin(p, NEAR) and free(shape, CLEAR) and not on_road(shape) and not any(shape.intersects(h) for h in holes):
            q = doors[names.nearest(p)]
            holes.append(shape)
            out.append((LIFT, p.x, p.y, degrees((q.x - p.x, q.y - p.y)) if p.distance(q) > .3 else 0., 2., 1.9))
    # one mast for each opening, beside its upper end, and for each entrance that has neither
    signed = []
    def sign(p, to):
        if free(p, 1.6) and not on_road(p.buffer(.3)) and not any(h.distance(p) < .15 for h in holes) and all(p.distance(q) > 12 for q in signed):
            signed.append(p)
            out.append((SIGN, p.x, p.y, to, 3.9, 0))
    for kind, x, y, to, long, wide in out[:]:
        if kind == LIFT:
            continue
        d = np.array([math.cos(math.radians(to)), math.sin(math.radians(to))])
        door = nodes[names.nearest(Point(x, y))]["tags"]
        if door.get("entrance_marker:s-train") == "yes" and door.get("entrance_marker:subway") != "yes":
            continue
        for k in (1, -1):
            n = len(signed)
            sign(Point(np.array([x, y]) - d * (long / 2 - .3) + k * np.array([-d[1], d[0]]) * (wide / 2 + .65)), to)
            if len(signed) > n:
                break
    for p, n in zip(doors, nodes):
        if n["tags"].get("indoor") != "yes" and n["tags"].get("entrance_marker:subway") == "yes" and ways.dwithin(p, NEAR) and all(p.distance(h) > 12 for h in holes):
            sign(p, 0.)
    return out, holes
