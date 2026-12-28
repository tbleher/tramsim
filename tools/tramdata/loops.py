"""Turning loops at the ends of the tram lines."""
import collections, heapq, math

import numpy as np
import shapely
import shapely.ops
from shapely.geometry import LineString, Point

from .config import CITY, TO_UTM, TRACK_STEP, log
from .geometry import gauss
from .downloads import overpass
from .track import curve

LOOP_MAX = 700       # longest way from the last stop to the first one of the opposite direction, m
OVERLAP = 50         # each path also covers this much track before its first stop and after the end, m


class Rails:
    """The tram tracks of the city as a graph, to find the way through a turning loop."""

    def __init__(self):
        key = lambda p: tuple(round(v, 1) for v in TO_UTM.transform(p["lon"], p["lat"]))
        self.next = collections.defaultdict(list)            # node: [(node, against the usual direction)]
        for w in overpass(f'[out:json][timeout:60];way({CITY})["railway"="tram"];out geom;', "rails"):
            p, oneway = [key(q) for q in w["geometry"]], w["tags"].get("oneway")
            for a, b in zip(p, p[1:]):
                if a != b:
                    self.next[a].append((b, oneway == "-1"))
                    self.next[b].append((a, oneway == "yes"))
        self.edges = [(a, b) for a in self.next for b, _ in self.next[a]]
        self.a, b = np.array([e[0] for e in self.edges]), np.array([e[1] for e in self.edges])
        self.length = np.hypot(*(b - self.a).T)
        self.unit = (b - self.a) / self.length[:, None]

    def edge(self, p, heading):
        """The piece of track at a point that leads this way."""
        t = np.clip(((p - self.a) * self.unit).sum(1), 0, self.length)
        d = np.hypot(*(self.a + self.unit * t[:, None] - p).T)
        d[self.unit @ heading < .8] = np.inf
        return self.edges[int(np.argmin(d))] if d.min() < 4 else None

    def way(self, start, end):
        """Nodes between two pieces of track on the shortest way a tram can take: no sharp bends, no reversing."""
        queue, before = [(0, start, None)], {}
        while queue:
            cost, e, prev = heapq.heappop(queue)
            if e in before or cost > 2 * LOOP_MAX:
                continue
            before[e] = prev
            if e == end and prev:
                nodes, e = [], prev
                while e:
                    nodes.append(e[1])
                    e = before[e]
                return nodes[::-1]
            a, b = e
            u = np.subtract(b, a) / math.dist(a, b)
            for c, wrong in self.next[b]:
                step = math.dist(b, c)
                if u @ np.subtract(c, b) / step > .6:
                    heapq.heappush(queue, (cost + step * (5 if wrong else 1), (b, c), e))
        return None


def add_loops(paths):
    """Lead every path on through the turning loop to the first stop of the opposite direction.

    Sets p["turn"], the place along the path where the tram waits for its next trip, if there is a loop to drive through.
    Where a ride already ends at that place, only the track before and after it is added."""
    rails, by = Rails(), {(line, d): p for line, d, _, p in paths}
    line_of = {k: LineString(p["xy"]) for k, p in by.items()}
    stops_of = {k: p["s"] for k, p in by.items()}           # by and paths change below
    at = lambda l, s: np.array(l.interpolate(min(l.length, max(0, s))).coords[0])

    def link(k, o):
        """From the last stop of k to the first of o: (points in between, length), None without a way."""
        a, b, s, t = line_of[k], line_of[o], stops_of[k][-1], stops_of[o][0]
        p, q = at(a, s), at(b, t)
        h, g = p - at(a, s - 6), at(b, t + 6) - q
        h, g = h / np.hypot(*h), g / np.hypot(*g)
        if math.dist(p, q) < 15 and h @ g > .9:
            return ([], max(0.0, float((q - p) @ h)))
        start, end = rails.edge(p, h), rails.edge(q, g)
        nodes = start and end and rails.way(start, end)
        if not nodes:
            return None
        l = curve([p, *(n for n in nodes if math.dist(n, p) > 1 and math.dist(n, q) > 1), q], at(a, s - 6), at(b, t + 6))
        return (list(l.coords)[1:-1], l.length) if l.length < LOOP_MAX else None

    def back(k):
        """The opposite direction, best of the same branch."""
        d = "10"[int(k[1][0])]
        return o if (o := (k[0], d + k[1][1:])) in by else (k[0], d)

    part = lambda l, a, b: list(shapely.ops.substring(l, max(0, a), min(l.length, b)).coords) if b - a > .1 else []
    for k, p in by.items():
        o = back(k)
        s, l = stops_of[k], line_of[k]
        if o not in by:
            continue
        other, sr = line_of[o], stops_of[o]
        # arriving from the opposite direction
        if way := link(o, k):
            pts, length = way
            stop = sr[-1] if pts or length > 1.5 else min(sr[-1], other.project(Point(at(l, s[0]))) - 1)
            before = LineString(part(other, stop - OVERLAP, stop) + pts + [at(l, s[0])])
            before = part(before, before.length - OVERLAP, before.length)[:-1]
        else:
            before = part(l, 0, s[0])[:-1]
        middle = part(l, s[0], s[-1])
        turn = None
        if way := link(k, o):
            pts, length = way
            drive = bool(pts) or length > 1.5
            go = sr[0] if drive else max(sr[0], other.project(Point(at(l, s[-1]))) + 1)
            after = pts + part(other, go, go + OVERLAP)
            turn = length if drive else None
        else:
            after = part(l, s[-1], l.length)[1:]
        lead = LineString(before + middle[:1]).length if before else 0
        full = LineString(before + middle + after)
        n = int(full.length // TRACK_STEP)
        xy = np.array([full.interpolate(i * TRACK_STEP).coords[0] for i in range(n + 1)])
        # the pieces meet within centimetres: take out the kinks
        soft, d = gauss(xy, 1.5), np.arange(n + 1) * TRACK_STEP
        ends = [lead, lead + s[-1] - s[0]] + ([lead + s[-1] - s[0] + turn] if turn else [])
        w = np.clip(2 - np.min([np.abs(d - e) for e in ends], axis=0) / 10, 0, 1)[:, None]
        w[:3] = w[-3:] = 0
        xy = xy * (1 - w) + soft * w
        smooth = LineString(xy)

        def place(v, q):                                     # near v only: a loop can come past a stop again
            piece = shapely.ops.substring(smooth, max(0, v - 8), min(smooth.length, v + 8))
            return max(0, v - 8) + piece.project(Point(q))
        p["turn"] = place(ends[-1], at(other, sr[0])) if turn else None
        p["s"], p["xy"] = [place(lead + v - s[0], at(l, v)) for v in s], xy
        name = p["stops"][-1]["name"]
        log(f"line {k[0]} direction {k[1]}, {name}: " + (f"turns, {turn:.0f} m" if turn else "ends where the next ride starts" if way else "NO turning loop"))
