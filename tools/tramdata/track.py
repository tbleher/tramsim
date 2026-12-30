"""The way of a tram along its rails, from OpenStreetMap and the MVG shape."""
import collections, math, sys

import numpy as np
import shapely
import shapely.ops
from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from .config import CITY, RUNOUT, TO_UTM, TRACK_STEP, log
from .downloads import overpass


def stitch(relation):
    """Join the way members of a route relation in order to one line."""
    ways = [[TO_UTM.transform(p["lon"], p["lat"]) for p in m["geometry"]]
            for m in relation["members"] if m["type"] == "way" and not m["role"] and m.get("geometry")]
    pts = []
    for i, w in enumerate(ways):
        if not pts:
            if len(ways) > 1 and min(math.dist(w[0], ways[1][0]), math.dist(w[0], ways[1][-1])) < 1:
                w = w[::-1]
        else:
            if math.dist(w[-1], pts[-1]) < math.dist(w[0], pts[-1]):
                w = w[::-1]
            if math.dist(w[0], pts[-1]) > 1:
                return None      # gap: the relation is not usable as a path
        pts += w if not pts else w[1:]
    return LineString(pts) if len(pts) > 1 else None


def curve(pts, before=None, after=None, step=1.0):
    """Centripetal Catmull-Rom spline through the mapped points.

    before/after are the neighbouring points on the adjoining tracks, so that
    separately mapped pieces of track join without a kink."""
    p = [np.array(q, float) for i, q in enumerate(pts) if i == 0 or math.dist(q, pts[i - 1]) > .05]
    if len(p) < 2:
        return LineString(pts)
    p = [np.array(before, float) if before is not None else 2 * p[0] - p[1], *p, np.array(after, float) if after is not None else 2 * p[-1] - p[-2]]
    out = [p[1]]
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        t0 = 0.0
        t1 = t0 + max(1e-3, math.dist(a, b)) ** .5
        t2 = t1 + math.dist(b, c) ** .5
        t3 = t2 + max(1e-3, math.dist(c, d)) ** .5
        n = max(1, round(math.dist(b, c) / step))
        for t in np.linspace(t1, t2, n + 1)[1:]:
            a1 = a * ((t1 - t) / (t1 - t0)) + b * ((t - t0) / (t1 - t0))
            a2 = b * ((t2 - t) / (t2 - t1)) + c * ((t - t1) / (t2 - t1))
            a3 = c * ((t3 - t) / (t3 - t2)) + d * ((t - t2) / (t3 - t2))
            b1 = a1 * ((t2 - t) / (t2 - t0)) + a2 * ((t - t0) / (t2 - t0))
            b2 = a2 * ((t3 - t) / (t3 - t1)) + a3 * ((t - t1) / (t3 - t1))
            out.append(b1 * ((t2 - t) / (t2 - t1)) + b2 * ((t - t1) / (t2 - t1)))
    return LineString(out)


def curved_tracks(tram):
    """Smooth every mapped tram way, continuing straight ahead at its ends."""
    key = lambda q: (round(q[0], 2), round(q[1], 2))
    near = collections.defaultdict(set)
    for l, _ in tram:
        for a, b in zip(l.coords, l.coords[1:]):
            near[key(a)].add(b)
            near[key(b)].add(a)

    def ahead(end, inner):
        d = np.subtract(end, inner)
        d /= np.linalg.norm(d) or 1
        best = max(((float(np.subtract(q, end) @ d) / (math.dist(q, end) or 1), q) for q in near[key(end)] if key(q) != key(inner)), default=(0, None))
        return best[1] if best[0] > .3 else None
    return [(curve(c := list(l.coords), ahead(c[0], c[1]), ahead(c[-1], c[-2])), t) for l, t in tram]


def repair(shape, others):
    """Where a way leaves the rails, take the track of another line that shares both ends of that part.

    That happens to the timetable shape, and to route relations of OSM that still contain a track which was moved."""
    ways = overpass(f'[out:json][timeout:60];way({CITY})["railway"="tram"];out geom;', "rails")
    rails = unary_union([LineString([TO_UTM.transform(p["lon"], p["lat"]) for p in w["geometry"]]) for w in ways])
    shapely.prepare(rails)
    at = np.arange(0, shape.length, 5)
    probe = shapely.line_interpolate_point(shape, at)
    off = np.flatnonzero(shapely.distance(rails, probe) > 1)
    if not len(off):
        return shape
    lines = [l for r in others if (l := stitch(r)) is not None]
    pts, s = [], 0
    for run in np.split(off, np.flatnonzero(np.diff(off) > 10) + 1):
        i, j = max(0, run[0] - 2), min(len(at) - 1, run[-1] + 2)
        best = None
        for l in lines:
            a, b = l.project(probe[i]), l.project(probe[j])
            if max(l.distance(probe[i]), l.distance(probe[j])) < 1 and .8 < (b - a) / (at[j] - at[i]) < 1.2:
                part = shapely.ops.substring(l, a, b)
                far = float(shapely.distance(part, probe[i:j + 1]).max())
                on = shapely.distance(rails, shapely.line_interpolate_point(part, np.arange(0, part.length, 5))).max() < 1      # others may contain the same old track
                if on and far < 40 and (best is None or far < best[0]):
                    best = far, part
        log(f"  off the rails from {at[i]} to {at[j]} m: {'corrected' if best else 'NOT corrected'}")
        if best:
            pts += [*shapely.ops.substring(shape, s, at[i]).coords, *best[1].coords]
            s = at[j]
    return LineString(pts + list(shapely.ops.substring(shape, s, shape.length).coords))


def make_path(trip, relations, start, end, others):
    """Cut the OSM track that best follows the official shape to the stop range."""
    stops = trip["stops"]
    find = lambda n: next((i for i, s in enumerate(stops) if s["name"].startswith(n)), None)
    a, b = (find(start), find(end)) if start else (0, len(stops) - 1)
    if a is None or b is None:
        sys.exit(f"Stop not found. Stops are: {', '.join(s['name'] for s in stops)}")
    a, b = min(a, b), max(a, b)
    stops = stops[a:b + 1]
    shape = LineString(trip["shape"])
    s0, s1 = shape.project(Point(stops[0]["xy"])), shape.project(Point(stops[-1]["xy"]))
    probe = [shape.interpolate(s) for s in np.arange(s0, s1, 10)]
    best = (1e9, None)
    for r in relations:
        line = stitch(r)
        if line is None or line.project(probe[0]) > line.project(probe[-1]):
            continue
        dev = float(np.mean([line.distance(p) for p in probe]))
        best = min(best, (dev, line), key=lambda t: t[0])
    dev, line = best
    if dev > 3:
        log(f"  no OSM route follows the timetable shape{f' (best {dev:.1f} m)' if line else ''}, using the shape itself")
        line = shape
    else:
        log(f"  OSM track follows the MVG shape, mean deviation {dev:.2f} m")
    line = repair(line, others)
    line = curve(line.coords)
    pos = [line.project(Point(s["xy"])) for s in stops]
    lo, hi = max(0, pos[0] - RUNOUT), min(line.length, pos[-1] + RUNOUT)
    n = int((hi - lo) // TRACK_STEP)
    xy = np.array([line.interpolate(lo + i * TRACK_STEP).coords[0] for i in range(n + 1)])
    smooth = LineString(xy)
    s = [smooth.project(Point(p["xy"])) for p in stops]
    if any(q <= p for p, q in zip(s, s[1:])):
        sys.exit("Stops are not in order along the track")
    return {"xy": xy, "stops": stops, "s": s}
