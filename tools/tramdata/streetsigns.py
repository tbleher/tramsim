"""Street name signs at crossings."""
import collections, math

import numpy as np
import shapely
from shapely.geometry import Point
from shapely.strtree import STRtree

from .buildings import parse_tile

SIGN_REACH = 60      # crossings this close to a tram line get a sign, m


def crossings(named, lines):
    """Places where streets of different names meet: [(centre, {names})]."""
    at = collections.defaultdict(set)
    for l, name, _ in named:
        for p in l.coords:
            at[p].add(name)
    shapely.prepare(lines)
    found = []
    for p, names in sorted(at.items()):
        if len(names) < 2 or not lines.dwithin(Point(p), SIGN_REACH):
            continue
        for c in found:                              # streets with two carriageways meet several times
            if math.dist(c[0], p) < 30:
                c[1].update(names)
                break
        else:
            found.append((p, set(names)))
    return found


def nearby(args):
    """From one building tile: the outlines near the crossings, (outline, corners of its walls) of the houses near the shops, and which
    of the things stand in a building."""
    path, crossings_, reach, places, reach2, things = args
    all_ = [(base, v, kind) for _, code, base, v, _, kind in parse_tile(path) if not code.startswith("53001")]
    if not all_:
        return [], [], []
    near = lambda points, reach: np.unique(STRtree(shapely.points(points)).query([b for b, _, _ in all_], predicate="dwithin", distance=reach)[0])
    return ([all_[i][0] for i in near(crossings_, reach)],
            [(all_[i][0], all_[i][1][all_[i][2] == 0]) for i in near(places, reach2) if not all_[i][0].is_empty],
            np.unique(STRtree(shapely.points(things)).query([b for b, _, _ in all_], predicate="intersects")[1]).tolist())


def street_signs(osm, found, walls, trees, decks, lanes):
    """Choose a corner for each sign: [(x, y, [(name, direction of the street in degrees)])].

    OSM does not say where signs stand. The post goes next to the kerbs of the streets it names, clear of
    roads, rails, buildings and trees."""
    blocked = [(l, w / 2 + .5) for k, w, l in osm["lines"] if k in ("road", "cycleway")] + [(l, 2.4) for l, _ in osm["tram"]] + [(l, 2.4) for l in getattr(lanes, "geoms", [lanes]) if not l.is_empty]
    blocked += [(g, .4) for g in walls] + [(g, 1) for k, g in osm["areas"] if k == "water"] + [(g, 1) for g in decks]
    tree, keep = STRtree([g for g, _ in blocked]), np.array([d for _, d in blocked])
    shapes, streets = np.array([g for g, _ in blocked]), STRtree([l for l, _, _ in osm["named"]])
    shapely.prepare(shapes)
    trunks = STRtree(shapely.points(trees))
    angle, radius = np.meshgrid(np.radians(np.arange(0, 360, 10)), np.arange(3, 31))
    out = []
    for (x, y), names in found:
        spots = shapely.points(x + (radius * np.cos(angle)).ravel(), y + (radius * np.sin(angle)).ravel())
        for i in tree.query(Point(x, y), predicate="dwithin", distance=33 + keep.max()):
            spots = spots[~shapely.dwithin(shapes[i], spots, keep[i])]
        if not len(spots):
            continue
        close = [osm["named"][i] for i in streets.query(Point(x, y).buffer(45)) if osm["named"][i][1] in names]
        kerb = {n: np.min([shapely.distance(l, spots) - w / 2 for l, m, w in close if m == n], axis=0) for n in sorted(names)}
        cost = sum(np.minimum(k, 15) for k in kerb.values()) + .05 * shapely.distance(Point(x, y), spots)
        cost[np.unique(trunks.query(spots, predicate="dwithin", distance=1.5)[0])] += 4
        i = int(cost.argmin())
        plates = []
        for n in sorted(sorted(names), key=lambda n: kerb[n][i])[:4]:        # the same order in every build
            if kerb[n][i] < 9:
                l = min((l for l, m, _ in close if m == n), key=lambda l: l.distance(spots[i]))
                s = l.project(spots[i])
                (ax, ay), (bx, by) = (l.interpolate(max(0, min(l.length, s + d))).coords[0] for d in (-3, 3))
                plates.append((n, round(math.degrees(math.atan2(by - ay, bx - ax))) % 180))
        if len(plates) > 1:
            out.append((spots[i].x, spots[i].y, plates))
    return out
