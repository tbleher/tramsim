"""Hedges, fences and walls near the lines, from OpenStreetMap. What it does not say, such as most heights and kinds of fence, is guessed here."""
import collections, math

import numpy as np
import shapely
from shapely.geometry import LineString
from shapely.strtree import STRtree

from .chunks import rel
from .config import CHUNK, TO_GEO, TO_UTM
from .downloads import overpass
from .furniture import number, pieces, rectangle, underground

REACH = 90           # m from a line
STEP = 5             # longest piece in m, so that they follow the ground
FREE = 1.9           # m from the middle of a lane or track that stay free, besides half the thickness
# kinds in the chunk files, see web/src/scene/barriers.ts
HEDGE, WALL, RETAINING, BARS, MESH, PICKETS, BOARDS, RAIL, GLASS = range(9)


def load_barriers(area):
    w, s, e, n = TO_GEO.transform_bounds(*area)
    return sum((overpass(f'[out:json][timeout:90][bbox:{s:.3f},{w:.3f},{n:.3f},{e:.3f}];way["barrier"~"^({q})$"];out geom;', name)
                for name, q in (("hedges", "hedge"), ("fences", "fence"), ("walls", "wall|retaining_wall|guard_rail|city_wall"))), [])


def looks(t, ident):
    """Kind, height and thickness in m."""
    b, f, m = t["barrier"], t.get("fence_type", ""), t.get("wall", "") + " " + t.get("material", "")
    high = lambda default, most=5: number(t, "height", default, .3, most)
    if b == "hedge":
        return HEDGE, high(1.7, 4), number(t, "width", .8, .4, 2)
    if b == "guard_rail":
        return RAIL, .75, .1
    if b == "fence":
        if "glass" in m:
            return GLASS, high(1.2), .04
        if f in ("chain_link", "wire", "wire_mesh", "barbed_wire", "chicken_wire", "electric"):
            return MESH, high(1.5), .05
        if f in ("metal", "railing", "bars", "metal_bars", "knee_rail", "pole") or "metal" in m or "steel" in m:
            return BARS, high(.5 if f == "knee_rail" else 1.2), .05
        if f in ("panel", "corrugated_metal", "concrete"):
            return BOARDS, high(1.8), .08
        if f in ("wood", "split_rail", "paling", "picket", "roundpole") or "wood" in m:
            return PICKETS, high(1.2), .06
        dice = ident * 7919 % 100                       # most have no type: a mixture, always the same for the same fence
        return (MESH if dice < 50 else BARS if dice < 80 else PICKETS), high(1.4 if dice < 50 else 1.2), .05
    if b == "retaining_wall":
        return RETAINING, .15, number(t, "width", .3, .15, 1)
    if "glass" in m:
        return GLASS, high(2.5), .06
    noise = "noise" in m
    return WALL if "wood" not in m else BOARDS, high(3 if noise else 1.6), number(t, "width", .25, .1, 1)


def barriers(elements, osm, ways, tracks):
    """Pieces of all barriers that may stand: (their ends as an array of [x1, y1, x2, y2], number of the barrier of each, [(kind, height, thickness)]).

    ways: all lines as one, prepared; tracks: the lines that stay free. Gaps are left where a road or path goes through."""
    ends, owner, kinds = [], [], []
    for el in elements:
        t = el["tags"]
        if underground(t) or number(t, "layer", 0, -9, 9) != 0:
            continue
        g = el["geometry"]
        p = np.column_stack(TO_UTM.transform([q["lon"] for q in g], [q["lat"] for q in g]))
        if len(p) < 2 or not ways.dwithin(LineString(p), REACH):
            continue
        kind, high, wide = looks(t, el["id"])
        if len(p) > 3 and (p[0] == p[-1]).all() and t.get("area") == "yes":        # an outline: a line along the middle, if it is a long one
            box = rectangle(p)
            if not box or box[3] > 3:
                continue
            r = math.radians(box[4])
            d = np.array([math.cos(r), math.sin(r)]) * box[2] / 2
            p, wide = np.array([box[:2] - d, box[:2] + d]), max(.3, box[3])
        for a, b in zip(p, p[1:]):
            n = math.ceil(np.hypot(*(b - a)) / STEP)
            q = a + (b - a) * np.linspace(0, 1, n + 1)[:, None] if n else []
            ends += [(*u, *v) for u, v in zip(q, q[1:])]
            owner += [len(kinds)] * n
        kinds.append((kind, high, wide))
    if not ends:
        return np.zeros((0, 4)), np.zeros(0, int), []
    ends, owner = np.array(ends), np.array(owner)
    lines = shapely.linestrings(ends.reshape(-1, 2, 2))
    keep = shapely.dwithin(ways, lines, REACH)
    kind, _, wide = np.array(kinds)[owner].T
    keep[STRtree(pieces(tracks)).query(lines, predicate="dwithin", distance=FREE + wide / 2)[0]] = False
    for k, tree_kind in (("road", True), ("path", False), ("cycleway", False)):
        found = [(l, w) for q, w, l in osm["lines"] if q == k]
        if not found:
            continue
        tree, width = STRtree([l for l, _ in found]), np.array([w for _, w in found])
        i, j = tree.query(lines, predicate="intersects")
        keep[i] = False
        if tree_kind:                                   # nothing stands on the road itself
            i, j = tree.query(lines, predicate="dwithin", distance=5)
            near = shapely.distance(lines[i], tree.geometries[j]) < width[j] / 2 - .3
            keep[i[near & (kind[i] != RAIL)]] = False
    return ends[keep], owner[keep], kinds


def by_chunk(ends, owner, kinds, surface, ox, oy):
    """{chunk: [(kind, height, thickness, [(x, y, z)])]}, local; joined again where pieces follow each other."""
    out, last, known = collections.defaultdict(list), None, {}

    def ground(x, y, side):
        key = round(x, 2), round(y, 2)
        if key not in known:                            # a retaining wall reaches up to the higher side; the slope there is smoothed over some metres
            known[key] = max(surface(x + d * side[0], y + d * side[1]) for d in (-3, 0, 3)) if side else surface(x, y)
        return known[key]

    for (x1, y1, x2, y2), k in zip(ends.tolist(), owner.tolist()):
        n = math.hypot(x2 - x1, y2 - y1)
        side = (-(y2 - y1) / n, (x2 - x1) / n) if kinds[k][0] == RETAINING else None
        z1, z2 = ground(x1, y1, side), ground(x2, y2, side)
        if not (math.isfinite(z1) and math.isfinite(z2)) or abs(z1 - z2) > 2 + n / 2:       # up to a bridge or down a shaft
            last = None
            continue
        a, b = (x1 - ox, y1 - oy, z1), (x2 - ox, y2 - oy, z2)
        key = int((a[0] + b[0]) / 2 // CHUNK), int((a[1] + b[1]) / 2 // CHUNK)
        if last != (key, k, a):
            out[key].append((*kinds[k], [a]))
        out[key][-1][3].append(b)
        last = key, k, b
    return out


def sections(runs, cx, cy, base):
    """For a chunk file: the points, and for the header number of points, kind, height and thickness in cm of each run."""
    return rel([p for *_, r in runs for p in r], cx, cy, base), [v for k, h, w, r in runs for v in (len(r), k, round(h * 100), round(w * 100))]
