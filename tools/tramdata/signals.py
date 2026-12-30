"""Traffic lights for trams and buses."""
import collections, math

import numpy as np
import shapely
from shapely.geometry import LineString, Point

from .config import REGION, TO_UTM
from .downloads import overpass

TRAM_FRONT = 16.7    # from the middle to the front of the tram (TRAM_LENGTH / 2 in web/src/vehicles/tram.ts), m


def signal_nodes():
    """Traffic lights on the map: [(x, y, tags)], cars and pedestrians."""
    nodes = overpass(f'[out:json][timeout:60];(node({REGION})["highway"="traffic_signals"];node({REGION})["crossing"="traffic_signals"];);out;', "signals")
    xy = zip(*TO_UTM.transform([n["lon"] for n in nodes], [n["lat"] for n in nodes]))
    return [(x, y, n["tags"]) for (x, y), n in zip(xy, nodes)]


def car_lights(nodes, drive):
    """Where cars meet a light: [(x, y, direction of travel in degrees, half road width, one-way)] at the stop line.

    A node on a junction stands for all roads arriving there, one on a single road for that road."""
    key = lambda p: (round(p[0], 2), round(p[1], 2))
    on = collections.defaultdict(list)
    for pts, width, one in drive:
        for i, p in enumerate(pts):
            on[key(p)].append((pts, i, width, one))
    out = []
    for x, y, t in nodes:
        arms = []
        for pts, i, width, one in on.get(key((x, y)), []):
            if i > 0 and one >= 0:
                arms.append((pts[i::-1], width, one, "forward"))       # seen from the node, against the traffic
            if i < len(pts) - 1 and one <= 0:
                arms.append((pts[i:], width, one, "backward"))
        ways = on.get(key((x, y)), [])
        junction = sum((i > 0) + (i < len(p) - 1) for p, i, _, _ in ways) > 2
        only = t.get("traffic_signals:direction", t.get("direction"))
        if not junction and only in ("forward", "backward"):
            arms = [a for a in arms if a[3] == only] or arms
        elif not junction and len(arms) == 2:
            # two-way road without a direction: the light belongs to the traffic that is heading for the junction
            side = [min((s for s in range(1, 36) for p in [LineString(a[0]).interpolate(s)]
                         if len(on.get(near_key(p, a[0], key), [])) > 1), default=99) for a in arms]
            if min(side) < 99 and abs(side[0] - side[1]) > 5:
                arms = [arms[int(side[0] < side[1])]]
        back = max((w for _, w, _, _ in ways), default=0) / 2 + 3 if junction else 0
        for pts, width, one, _ in arms:
            l = LineString(pts)
            if l.length < 4:
                continue
            s = min(back, l.length - 2)
            p, q = l.interpolate(s), l.interpolate(s + 2)
            out.append((p.x, p.y, math.degrees(math.atan2(p.y - q.y, p.x - q.x)), width / 2, one))
    return out


def near_key(p, pts, key):
    """Key of the way's point closest to p."""
    return key(min(pts, key=lambda q: math.dist(q, (p.x, p.y))))


def tram_signals(path, stops, nodes, cars, tracks, walls, surface, covered, to_front=TRAM_FRONT):
    """Signals along one ride, see TrafficLight in web/src/model/lights.ts. Positions are absolute.

    Lights close together form one crossing; a stop in between separates them."""
    line = LineString(path)
    pts = shapely.points([(x, y) for x, y, _ in nodes])
    far = shapely.distance(line, pts)
    ok = np.array([d < (14 if t.get("highway") == "traffic_signals" else 6) for d, (_, _, t) in zip(far, nodes)]) & ~shapely.intersects(covered, pts)
    at = sorted(float(s) for s in shapely.line_locate_point(line, pts[ok]))
    fronts = [s + to_front for s in stops]
    groups = []
    for s in at:
        if groups and s - groups[-1][-1] < 28 and not any(groups[-1][-1] < f <= s for f in fronts):
            groups[-1].append(s)
        else:
            groups.append([s])
    stand = shapely.points([c[:2] for c in cars])
    beside = [(cars[i], float(line.project(stand[i]))) for i in np.flatnonzero(shapely.dwithin(line, stand, 32))]
    out, heading = [], lambda s: math.atan2(*(np.subtract(line.interpolate(s + 1).coords[0], line.interpolate(s - 1).coords[0]))[::-1])
    turn = lambda a, b: (b - a + math.pi) % (2 * math.pi) - math.pi
    clear = lambda x, y, d: not tracks.dwithin(Point(x, y), d) and not len(walls.query(Point(x, y), predicate="dwithin", distance=.3))
    for i, g in enumerate(groups):
        stop = max((f for f in fronts if f <= g[0]), default=-99)
        s = max(g[0] - 3, stop + 2)                    # never behind the front of a waiting tram
        if s < to_front + 5 or g[-1] + 8 > line.length:
            continue
        a, (x, y) = heading(s), line.interpolate(s).coords[0]
        spots = [(x + math.sin(a) * o, y - math.cos(a) * o) for o in (2.1, 2.5, 3, 3.5, 4, -2.1, -2.5, -3)]
        spot = next((p for p in spots if clear(*p, 1.9)), None)
        if spot is None:
            continue
        end, bend = g[-1] + 6, turn(a, heading(min(line.length - 1, g[-1] + 12)))
        lights = []
        lo, hi = (groups[i - 1][-1] + g[0]) / 2 if i else -99, (g[-1] + groups[i + 1][0]) / 2 if i < len(groups) - 1 else 1e9
        for (cx, cy, deg, half, _), c in beside:
            if not max(lo, g[0] - 28) <= c <= min(hi, g[-1] + 28):
                continue
            d = math.radians(deg)
            place = next((q for o in (.7, 1.2, 1.8, 2.5) if clear(*(q := (cx + math.sin(d) * (half + o), cy - math.cos(d) * (half + o))), 1.9)), None)
            if place is None or any(math.dist(place, l[:2]) < 7 and abs(turn(d, math.radians(l[3]))) < .6 for l in lights):
                continue
            z = surface(*place)
            if math.isfinite(z):
                lights.append((*place, z, round(deg) % 360, int(abs(math.cos(d - heading(min(max(c, 1), line.length - 1)))) > .75)))
        out.append({"s": round(s, 1), "end": round(end, 1), "turn": 0 if abs(bend) < .45 else 1 if bend > 0 else -1,
                    "at": (*spot, surface(*spot)), "cars": lights})
    return out
