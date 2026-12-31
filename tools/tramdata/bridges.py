"""Bridges, underpasses, and roads that the terrain model gets wrong."""
import math

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, box
from shapely.ops import linemerge, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

from .config import GRID, TRACK_STEP, log
from .geometry import gauss, polygons


def hill(h, usual):
    """How steep a road with these heights may be: as usual, or a little more than it is over 200 m, where it climbs a real hill."""
    n = int(200 / TRACK_STEP)
    return max(usual, min(.1, .02 + float(np.abs(h[n:] - h[:-n]).max()) / 200)) if len(h) > n else usual


class Bridges:
    """Everything where the ground is not simply the terrain model.

    decks   surfaces drawn above the terrain: bridges, and the lids over underpasses
    floors  strips below bridges and in underpasses where the terrain is replaced
    Both are (polygon, axes); an axis is a line with the heights at its two ends."""

    def __init__(self, osm, structures, terrain, buses=()):
        self.terrain = terrain
        self.decks, self.carries, self.lids, floors = [], [], {}, []
        self.tracks = unary_union([l for l, _ in osm["tram"]])
        self._agree(buses)
        self._fill_holes([l for l, _ in osm["tram"]])
        for piece, a, b in [x for p in buses for x in self._below_bridges(p, structures)]:      # first find them all: two lanes share a bridge
            self._reshape(piece.buffer(7, cap_style="flat"), lambda x, y, old: min(old, float(np.interp(piece.project(Point(x, y)), [0, piece.length], [a, b]))))
        for p in buses:              # trenches of pedestrian underpasses across the whole road
            h = terrain.h(p["xy"][:, 0], p["xy"][:, 1])
            k = int(12 / TRACK_STEP)
            view = lambda a, g, pad: g(np.lib.stride_tricks.sliding_window_view(np.pad(a, k, constant_values=pad), 2 * k + 1), axis=1)
            hole = view(view(h, np.max, -np.inf), np.min, np.inf) - h
            # not where the road itself goes below something: it dips there, and between two tunnels it sees the sky for a moment
            low = p["below"] | self._under(p["xy"], h, structures)
            low = np.convolve(low, np.ones(2 * int(30 / TRACK_STEP) + 1), "same") > 0
            deep = np.flatnonzero((hole > .4) & (hole < 3) & ~p["bridge"] & ~low)
            for run in np.split(deep, np.flatnonzero(np.diff(deep) > 4) + 1) if len(deep) else []:
                part = p["xy"][max(0, run[0] - 8):run[-1] + 9]
                log(f"  trench across the bus lane filled, {hole[run].max():.1f} m deep, at {part[len(part) // 2].round()}")
                self._fill_holes([LineString(part).offset_curve(o) for o in range(-7, 8, 2)], 12, 3)
        for p in buses:
            self._even_road(p, structures)
        ways, used = osm["bridge_ways"], set()
        for poly in osm["bridges"]:
            inside = [i for i, (l, _, _) in enumerate(ways) if poly.buffer(1).contains(l.interpolate(.5, normalized=True))]
            if inside:
                used.update(inside)
                rank = max(ways[i][2] for i in inside)
                self._deck(poly, [ways[i][0] for i in inside if ways[i][2] == rank], rank == 2)
        for i, (l, w, rank) in enumerate(ways):
            if i not in used and rank:
                self._deck(l.buffer(w / 2 + 2, cap_style="flat"), [l], rank == 2)

        # Bridges of the building model that meet the track: does the tram run on top or below?
        on_bridge = {id(l) for l, _, _ in ways}
        for base, top in structures:
            pieces = self._along_track(base)
            if not pieces or self.covers(base):
                continue
            level = np.median([terrain.h(*l.interpolate(.5, normalized=True).coords[0]) for l in pieces])
            if not math.isfinite(level):
                continue             # outside the area
            if top < level + 2.5:
                self._deck(base, pieces, True)
            else:
                floors += [(l, 4.5) for l in pieces]
                # the terrain model may leave a cone of earth on the roads beside the track
                for kind, w, l in osm["lines"]:
                    if kind == "road" and id(l) not in on_bridge and l.intersects(base):
                        for part in self._inside(l, base):
                            axis = self._axis(part, False)
                            if axis and abs((axis[1] + axis[2]) / 2 - level) < 2 and self._dip(part, -1) > .5:
                                floors.append((part, w / 2 + 1))

        self._bus_decks(osm, buses)

        # Roads tagged as a tunnel below the tram: where the terrain model shows them as an open
        # trench across the track, the tram gets a deck. Real tunnels leave the ground even.
        passages = [(l, w, kind, l.buffer(w / 2 + 2, cap_style="flat")) for l, w, kind in osm["passages"]]
        for poly in polygons(unary_union([x[3] for x in passages])):
            # the trench is wider than the road; bridges next to it have their own deck
            free = poly.buffer(15).difference(unary_union([d.buffer(1) for d, _ in self.decks if d.distance(poly) < 20]))
            pieces = [l for l in self._along_track(free) if l.intersects(poly)]
            if pieces and not self.covers(poly) and max(map(self._dip, pieces)) > 1:
                self._deck(unary_union([poly, *(l.buffer(3.5, cap_style="flat") for l in pieces)]), pieces, True)
                osm["lines"] += [(kind, w, l) for l, w, kind, p in passages if p.intersects(poly)]

        # Underpasses: dig out the embankment and put a lid back on top.
        tunnels = [(l, 4.5) for l, t in osm["tram"] if t.get("tunnel") == "yes"] + [(l, w / 2 + 1.5) for l, w, _ in osm["tunnels"]]
        original, under = terrain.g.copy(), unary_union([l for l, t in osm["tram"] if t.get("tunnel") == "yes"])
        dug = {id(l) for l, _, _ in osm["tunnels"]}
        lanes = [p["xy"] for p in buses if p["below"].any()]
        self.floors = [f for l, half in floors + tunnels if (f := self._strip(l, half, lanes if id(l) in dug else ()))]
        for poly, axes in self.floors:
            self._reshape(poly, lambda x, y, old: self.on_axes(axes, x, y))
        for p in buses:
            self._dig_mouths(p)
        roofs = [l.buffer(half, cap_style="flat") for l, half in tunnels]
        for l, half in tunnels:      # a bus line may cross the ramp just outside the mapped tunnel: the lid reaches that far
            strip = unary_union([p for p, _ in self.floors if p.intersects(l)])
            for p in buses:
                path = LineString(p["xy"])
                if path.intersects(strip) and not p["below"][shapely.contains_xy(strip.buffer(8), p["xy"][:, 0], p["xy"][:, 1])].any():
                    over = path.intersection(strip).buffer(6).intersection(strip)
                    log(f"  bus crosses above an underpass at {np.array(over.centroid.coords[0]).round()}")
                    roofs.append(over.union(l.buffer(half, cap_style="flat")).convex_hull.intersection(strip))
        for poly in polygons(unary_union(roofs)):
            axes = [a for p, ax in self.floors if p.intersects(poly) for a in ax]
            if axes:
                self.lids[len(self.decks)] = original
                self.decks.append((poly, axes))
                self.carries.append(not poly.intersects(under))      # trams above the tunnel of a road run on its lid
        for i, (poly, _) in enumerate(self.decks):
            if i not in self.lids:
                self._reshape(poly, lambda x, y, old: min(old, self.height(i, x, y) - .08))
        self.tree = STRtree([d[0] for d in self.decks]) if self.decks else None
        self.ease(buses)

    @staticmethod
    def _agree(buses, long=8):
        """Lines on the same lane are in the same underpass, even if the way of one of them was found without the tags of the road.

        long: metres side by side that make it the same lane; ways that cross share less. Smaller differences at the ends stay."""
        runs = lambda some: np.split(some, np.flatnonzero(np.diff(some) > 1) + 1) if len(some) else []
        found = [(i, LineString(p["xy"][r])) for i, p in enumerate(buses) for r in runs(np.flatnonzero(p["below"])) if len(r) * TRACK_STEP >= long]
        tree = STRtree([l for _, l in found])
        for i, p in enumerate(buses):
            points = shapely.points(p["xy"])
            for k in sorted(tree.query(LineString(p["xy"]), predicate="dwithin", distance=1.5)):
                if found[k][0] == i:
                    continue
                for r in runs(np.flatnonzero(shapely.distance(found[k][1], points) < 1.5)):
                    if (n := (~p["below"][r]).sum() * TRACK_STEP) >= long:
                        log(f"  in the underpass of another line for {n:.0f} m, at {p['xy'][r[len(r) // 2]].round()}")
                        p["below"] = p["below"].copy()
                        p["below"][r] = True

    @staticmethod
    def _under(xy, h, structures):
        """Which points of a lane are below a bridge of the building model."""
        out, line = np.zeros(len(xy), bool), LineString(xy)
        for base, top in structures:
            if base.intersects(line):
                out |= shapely.contains_xy(base, xy[:, 0], xy[:, 1]) & (top - h > 2.5)
        return out

    def ease(self, buses):
        """See _ease(). Lines that share a road change it for each other, so it takes a few rounds."""
        if not buses:
            return
        levels, lines = [self.drive(p) for p in buses], [LineString(p["xy"]) for p in buses]
        points = shapely.points(np.concatenate([p["xy"] for p in buses]))
        owner, tree = np.repeat(np.arange(len(buses)), [len(p["xy"]) for p in buses]), STRtree(points)
        for _ in range(5):
            done = []
            for i, p in enumerate(buses):
                level = np.concatenate([h for h, _ in levels])
                if areas := self._ease(p, *levels[i], lambda q: owner[q] != i, points, level, tree):
                    done += areas
                    levels[i] = self.drive(p)
            if not done:
                break
            for i, l in enumerate(lines):
                if any(l.dwithin(a, 5) for a in done):
                    levels[i] = self.drive(buses[i])

    def _dig_mouths(self, p):
        """A lane beside the middle of a road leaves a tunnel through what the dug strips have left of the embankment."""
        low = np.flatnonzero(p["below"])
        for run in np.split(low, np.flatnonzero(np.diff(low) > 1) + 1) if len(low) else []:
            for i, step in ((run[0], -1), (run[-1], 1)):
                k = np.arange(i - 5 * step, i + 17 * step, step)      # from 12 m inside to 40 m outside
                if len(run) < 6 or k.min() < 0 or k.max() >= len(p["xy"]):
                    continue
                xy = p["xy"][k]
                near = [(l.distance(Point(xy[0])), a) for poly, axes in self.floors for a in axes for l in a[:1]]
                away, axis = min(near, key=lambda t: t[0], default=(99, None))
                if away > 8:
                    continue
                h = self.terrain.h(xy[:, 0], xy[:, 1]).astype(float)
                h[0] = self.on_axes([axis], *xy[0])
                best = 5 + int(np.argmin(h[5:]))
                way = np.interp(np.arange(best + 1), [0, best], [h[0], h[best]])
                if not np.isfinite(h).all() or abs(h[best] - h[0]) > .08 * TRACK_STEP * best or (h[:best + 1] - way).max() < .7:
                    continue
                line = LineString(xy[:best + 1])
                log(f"  mouth of a tunnel dug out along the bus lane, {(h[:best + 1] - way).max():.1f} m deep, at {xy[5].round()}")
                self._reshape(line.buffer(4, cap_style="flat"), lambda x, y, old: min(old, float(np.interp(line.project(Point(x, y)) / TRACK_STEP, np.arange(best + 1), way))))

    def drive(self, p):
        """Height of a bus along its path, and where it is that of a bridge or a lid, not of the ground."""
        out = []
        mouth = np.convolve(p["below"], np.ones(9), "same") > 0        # the lid of its own underpass reaches a little over the road before it
        for (x, y), on, low in zip(p["xy"], p["bridge"], mouth):
            if on and (d := self.road(x, y)) is not None or not low and (d := self.lid(x, y)) is not None:
                out.append((d, True))
                continue
            z, d = float(self.terrain.h(x, y)), self.at(x, y)
            deck = not low and d is not None and 0 < d - z < 3.5         # beside a tram on its deck above a trench, the bus uses that deck too
            out.append((d if deck else z, deck))
        return np.array([h for h, _ in out]), np.array([f for _, f in out], bool)

    def _ease(self, p, h, fixed, foreign, points, level, tree):
        """Where ground meets a bridge, a lid or a dug-out road too steeply, spread the difference over the ground before it.

        h, fixed: from drive(); points, level: where all buses drive; other roads at another height are left alone. Returns what was changed."""
        out = []
        jump = np.abs(np.diff(h, append=h[-1:])) > .5              # over a single point, too short for the slope
        k = int(100 / TRACK_STEP)
        climb = np.pad(np.abs(h[2 * k:] - h[:-2 * k]) / 200, k, mode="edge") if len(h) > 2 * k else np.zeros(len(h))       # that of a real hill
        most = np.maximum(.08, np.minimum(.11, .035 + np.where(np.isfinite(climb), climb, 0)))
        steep = np.flatnonzero((np.abs(np.gradient(gauss(h, 1.2), TRACK_STEP)) > most) | jump)
        for run in np.split(steep, np.flatnonzero(np.diff(steep) > 40) + 1) if len(steep) else []:
            i, j = max(0, run[0] - 40), min(len(h), run[-1] + 41)
            a, f, n = h[i:j], fixed[i:j], np.arange(j - i)
            if not np.isfinite(a).all():
                continue
            near = np.lib.stride_tricks.sliding_window_view
            # not at the ends of the piece, where a slope would look like half a gap
            full = near(np.pad(near(np.pad(a, 4, mode="edge"), 9).max(1), 4, constant_values=-np.inf), 9).min(1)
            own = np.convolve(p["below"][i:j], np.ones(17), "same") > 0             # the dip of its own underpass is no gap
            old, a = a, np.where(f | own | (full - a < .3), a, full)          # first fill what is only a narrow gap, such as a canal
            far = np.abs(np.subtract.outer(n, n)) * hill(a, .065) * TRACK_STEP
            new = ((a[None] - far).max(1) + (a[None] + far).min(1)) / 2
            if f.any():
                low, high = (a[f][None] - far[:, f]).max(1), (a[f][None] + far[:, f]).min(1)
                new = np.where(low > high, (low + high) / 2, np.clip(new, low, high))
            change = np.flatnonzero((np.abs(new - old) > .03) & ~f)
            for part in np.split(change, np.flatnonzero(np.diff(change) > 3) + 1) if len(change) else []:
                k, m = max(0, part[0] - 1), min(len(n) - 1, part[-1] + 1)
                piece = LineString(p["xy"][i + k:i + m + 1])
                area = piece.buffer(6, cap_style="flat")         # a round end would make the slope beyond it level
                over = [q for q in self.tree.query(area) if self.decks[q][0].intersects(area)] if self.tree else []
                # the grid points just below the end of a bridge belong to it: they pull down the ground beside it
                area = area.difference(unary_union([self.decks[q][0].buffer(-GRID - .5) for q in over]))
                wish = lambda q: float(np.interp(piece.project(q) / TRACK_STEP, np.arange(m - k + 1), new[k:m + 1]))
                ours = lambda q: any(piece.dwithin(points[q], 1) and 0 <= w < len(points) and piece.dwithin(points[w], 1) for w in (q - 4, q + 4))    # another ride on the same lane
                other = [points[q].buffer(5) for q in tree.query(area, predicate="dwithin", distance=5) if foreign(q) and abs(level[q] - wish(points[q])) > 2 and not ours(q)]
                area = area.difference(unary_union(other))
                if area.is_empty:
                    continue
                self._reshape(area, lambda x, y, old: min([wish(Point(x, y)), *(self.height(q, x, y) - .08 for q in over if self.decks[q][0].contains(Point(x, y)))]))
                log(f"  ground eased for {(m - k) * TRACK_STEP:.0f} m, up to {np.abs(new - old)[k:m + 1].max():.1f} m, at {p['xy'][i + (k + m) // 2].round()}")
                out.append(area)
        return out

    def _fill_holes(self, lines, reach=7, deepest=1):
        """Stairs and shafts beside the track pull the smoothed terrain down: fill short, shallow holes below the lines."""
        t = self.terrain
        for l in [x for g in lines for x in getattr(g, "geoms", [g])]:
            if l.length < 2 * reach:
                continue
            xy = np.array([l.interpolate(d).coords[0] for d in np.arange(0, l.length, 1)])
            h = t.h(xy[:, 0], xy[:, 1])
            view = lambda a, f, pad: f(np.lib.stride_tricks.sliding_window_view(np.pad(a, reach, constant_values=pad), 2 * reach + 1), axis=1)
            full = view(view(h, np.max, -np.inf), np.min, np.inf)
            for k in np.flatnonzero((full - h > .08) & (full - h < deepest)):
                i, j = (xy[k] - (t.x0, t.y0)) / GRID
                for a in (int(i), int(i) + 1):
                    for b in (int(j), int(j) + 1):
                        if 0 <= b < t.g.shape[0] and 0 <= a < t.g.shape[1]:        # rails can reach beyond the area
                            t.g[b, a] = max(t.g[b, a], full[k])

    def _below_bridges(self, p, structures):
        """Where the terrain model shows a bridge above the road as solid ground, and the road is much lower close by on both sides:
        (line, height of the road at its two ends)."""
        xy, near = p["xy"], int(12 / TRACK_STEP)
        out, line = [], LineString(xy)
        for base, top in structures:
            if not base.intersects(line):
                continue
            h = self.terrain.h(xy[:, 0], xy[:, 1]).astype(float)
            high = np.flatnonzero(shapely.contains_xy(base.buffer(3), xy[:, 0], xy[:, 1]) & (np.abs(h - top) < 2) & ~p["bridge"] & ~p["below"])
            for run in np.split(high, np.flatnonzero(np.diff(high) > 1) + 1) if len(high) else []:
                a, b = max(0, run[0] - near), min(len(xy), run[-1] + near + 1)
                i, j = a + int(np.argmin(h[a:run[0] + 1])), run[-1] + int(np.argmin(h[run[-1]:b]))
                if not (max(h[i], h[j]) < top - 3.5) or abs(h[i] - h[j]) > .08 * TRACK_STEP * (j - i):
                    continue
                out.append((LineString(xy[i:j + 1]), h[i], h[j]))
                log(f"  bridge taken off the road, {(j - i) * TRACK_STEP:.0f} m long, at {xy[(i + j) // 2].round()}")
        return out

    def _even_road(self, p, structures):
        """Take out what no road does: DGM1 includes the bridges above it, trenches of underpasses, and pits of old building sites.

        A steep climb followed by a steep fall, or the other way round, is replaced by a straight line from before to after;
        what is still too steep then is spread out. Below low bridges the road dips."""
        xy, t = p["xy"], self.terrain
        shut = np.convolve(p["bridge"] | p["below"], np.ones(17), "same") > 0          # real bridges and tunnels follow later
        shut |= ~np.isfinite(t.h(xy[:, 0], xy[:, 1]))
        free = np.flatnonzero(~shut)
        for part in np.split(free, np.flatnonzero(np.diff(free) > 1) + 1):
            if len(part) < 12:
                continue
            q = xy[part]
            h = t.h(q[:, 0], q[:, 1]).astype(float)
            new, slope = h.copy(), gauss(np.gradient(h, TRACK_STEP), 1)
            steep = np.flatnonzero(np.abs(slope) > .1)
            runs = [r for r in np.split(steep, np.flatnonzero((np.diff(steep) > 2) | (np.diff(np.sign(slope[steep])) != 0)) + 1) if len(r)]
            k = 0
            while k < len(runs) - 1:
                a, b = runs[k], runs[k + 1]
                if slope[a[0]] * slope[b[0]] < 0 and (b[0] - a[-1]) * TRACK_STEP < 220:
                    i, j = max(0, a[0] - 4), min(len(h) - 1, b[-1] + 4)
                    new[i:j + 1] = np.interp(np.arange(i, j + 1), [i, j], [new[i], h[j]])
                    log(f"  road levelled for {(j - i) * TRACK_STEP:.0f} m, up to {np.abs(new - h)[i:j + 1].max():.1f} m, at {q[(i + j) // 2].round()}")
                    k += 2
                else:
                    k += 1
            if np.abs(np.diff(new)).max() > (limit := hill(new, .07)) * TRACK_STEP:
                far = np.abs(np.subtract.outer(np.arange(len(new)), np.arange(len(new)))) * limit * TRACK_STEP
                new = ((new[None] - far).max(1) + (new[None] + far).min(1)) / 2
            here, step = LineString(q), np.arange(len(q))
            for base, top in structures:
                if base.intersects(here):
                    inside = np.flatnonzero(shapely.contains_xy(base.buffer(4), q[:, 0], q[:, 1]) & (top - new > 1.5) & (top - new < 5))
                    if len(inside):
                        dip = top - 5 + np.abs(np.subtract.outer(step, inside)).min(1) * .06 * TRACK_STEP
                        if dip[0] >= new[0] and dip[-1] >= new[-1]:            # else there is no room for the ramps
                            new = np.minimum(new, dip)
            change = np.flatnonzero(np.abs(new - h) > .08)
            for run in np.split(change, np.flatnonzero(np.diff(change) > 3) + 1) if len(change) else []:
                i, j = max(0, run[0] - 2), min(len(q) - 1, run[-1] + 2)
                piece = LineString(q[i:j + 1])
                self._reshape(piece.buffer(7, cap_style="flat"), lambda x, y, old: float(np.interp(piece.project(Point(x, y)) / TRACK_STEP, np.arange(j - i + 1), new[i:j + 1])))

    def _bus_decks(self, osm, buses):
        """Bridges of bus lines that have no deck yet, or one that goes up and down: above the tram, or mapped in several pieces."""
        def level(x, y):
            hit = [self.height(i, x, y) for i, (d, _) in enumerate(self.decks) if box(*d.bounds).contains(Point(x, y)) and d.contains(Point(x, y))]
            return max(hit) if hit else None
        ways = STRtree([l for l, _, _ in osm["bridge_ways"]])
        for p in buses:
            on = np.flatnonzero(p["on"])
            for run in np.split(on, np.flatnonzero(np.diff(on) > 6) + 1) if len(on) else []:
                xy = p["xy"][run[0]:run[-1] + 1]
                if len(xy) < 3:
                    continue
                h = [level(x, y) for x, y in xy]
                if None not in h and np.abs(np.diff(gauss(np.array(h), 2.0))).max() < .07 * TRACK_STEP:
                    continue
                line = LineString(xy)
                old = [i for i, (d, _) in enumerate(self.decks) if d.intersects(line) and not self.carries[i]]
                axis = self._axis(line, path=p["xy"])
                if not axis or any(d.intersects(line) for i, (d, _) in enumerate(self.decks) if self.carries[i]):
                    log(f"  bus bridge left as it is at {xy[len(xy) // 2].round()}")
                    continue
                known = [v for v in h if v is not None]
                if known and np.median(known) - max(axis[1:]) > 2:        # the ends were looked for down in a cutting: keep the height of the other lane
                    best = max(old, key=lambda i: self.decks[i][0].intersection(line).length)
                    axis = (axis[0], *(self.height(best, *axis[0].interpolate(f, normalized=True).coords[0]) for f in (0, 1)))
                pieces = [osm["bridge_ways"][i] for i in ways.query(line, predicate="dwithin", distance=8)]
                pieces = [l.buffer(w / 2 + 2, cap_style="flat") for l, w, rank in pieces if rank and l.intersection(line.buffer(8)).length > .6 * l.length]
                poly = unary_union([line.buffer(3.5, cap_style="flat"), *pieces, *(self.decks[i][0] for i in old), *self._ends(axis[0], 5)]).buffer(.05)
                self.decks = [d for i, d in enumerate(self.decks) if i not in old] + [(poly, [axis])]
                self.carries = [c for i, c in enumerate(self.carries) if i not in old] + [False]
                log(f"  bus bridge of {line.length:.0f} m from {axis[1]:.1f} to {axis[2]:.1f} m at {xy[len(xy) // 2].round()}")

    def covers(self, base):
        return any(d.intersects(base) and d.intersection(base).area > .2 * base.area for d, _ in self.decks)

    def _along_track(self, poly):
        return self._inside(self.tracks, poly)

    @staticmethod
    def _inside(lines, poly):
        g = lines.intersection(poly)
        g = linemerge(g) if g.geom_type == "MultiLineString" else g
        return [l for l in getattr(g, "geoms", [g]) if l.geom_type == "LineString" and l.length > 3]

    def _dip(self, l, sign=1):
        """How far the terrain sinks below the straight way across; with sign -1, how far it rises above."""
        if not (axis := self._axis(l, sign > 0)):
            return 0
        line, a, b = axis
        return max(sign * (a + (b - a) * f - float(self.terrain.h(*line.interpolate(f, normalized=True).coords[0]))) for f in np.linspace(0, 1, 21))

    def _axis(self, l, up=True, lanes=(), path=None):
        """Extend a line at both ends to where the ground is even: (line, start height, end height).

        up: look for the ground a bridge rests on, otherwise for that of a road below.
        lanes: paths of buses; a road below may be found only along one of them, where it bends just outside the tunnel.
        path: the way of the bus that l is a part of; the ground is looked for along it, not straight on, where a hill may be."""
        def firm(p, q):
            d = (p - q) / (np.linalg.norm(p - q) or 1)
            straight = [p + d * k for k in range(41)]
            if path is not None:
                i = int(np.hypot(*(path - p).T).argmin())
                on = path[i:i + 30] if (path[min(i + 3, len(path) - 1)] - path[max(i - 3, 0)]) @ d > 0 else path[i::-1][:30]
                if len(on) > 2 and (way := LineString(on)).length >= 41:
                    straight = [np.array(way.interpolate(k).coords[0]) for k in range(41)]
            best, height = search(straight)
            for xy in lanes:
                away = np.hypot(*(xy - p).T)
                i = int(away.argmin())
                if away[i] > 8 or i < 3 or i > len(xy) - 4:
                    continue
                ahead = xy[i:i + 30] if (xy[i + 3] - xy[i]) @ d > 0 else xy[i::-1][:30]
                way = LineString(ahead)
                if (ahead[3] - ahead[0]) @ d < 4 or way.length < 41:
                    continue
                points, h = search([np.array(way.interpolate(k).coords[0]) for k in range(41)])
                if h < height - 1:
                    best, height = points, h
            return best, height
        def search(points):
            h = [float(self.terrain.h(*x)) for x in points]
            steep = [abs(a - b) > .1 for a, b in zip(h, h[1:])]
            # first stretch of 6 m without a slope; go on only if there is a clearly better one, as from
            # a riverside path up to the street (or from the embankment down to the road below)
            even = [k for k in range(35) if not any(steep[k:k + 6])] or [max((k + 1 for k in range(40) if steep[k]), default=0)]
            best = even[0]
            for k in even:
                # not up a road that climbs a hill behind the bridge, as at Grünwald
                if (h[k] - h[best] if up else h[best] - h[k]) > (max(1, .1 * (k - best)) if up else 1):
                    best = k
            gap = int(np.argmin(h[:16]))                       # a short stretch of open sky between two tunnels
            if not up and h[best] - h[gap] > 3:
                best = gap
            return points[:best + 1] if lanes else [points[best]], h[best]
        c = np.array(l.coords)
        (a, ha), (b, hb) = firm(c[0], c[1]), firm(c[-1], c[-2])
        return (LineString([*a[::-1], *c, *b]), ha, hb) if math.isfinite(ha) and math.isfinite(hb) else None

    @staticmethod
    def _ends(l, half):
        return [LineString(e).buffer(half, cap_style="flat") for e in (l.coords[:2], l.coords[-2:]) if math.dist(*e) > .5]

    def _strip(self, l, half, lanes=()):
        axis = self._axis(l, False, lanes)
        if not axis:
            return None
        ends = [axis[0].buffer(half, cap_style="flat")] if lanes else self._ends(axis[0], half)
        return unary_union([l.buffer(half, cap_style="flat"), *ends]).buffer(.05), [axis]

    def _deck(self, poly, lines, tram):
        if not tram and poly.intersects(self.tracks):
            return               # passes above the tram: the LoD2 model knows its real height
        merged = linemerge(MultiLineString(lines)) if len(lines) > 1 else lines[0]
        axes = [self._axis(l) for l in getattr(merged, "geoms", [merged])]
        if not all(axes):
            return               # outside the area
        longest = max(l.length for l, _, _ in axes)
        half = min(20, poly.area / longest / 2)
        ends = [e for l, _, _ in axes if l.length > longest / 2 for e in self._ends(l, half)]
        if tram:                 # no gap on the track where the bridge ends at an angle
            ends += [l.buffer(3, cap_style="flat") for l, _, _ in axes]
        self.decks.append((unary_union([poly, *ends]).buffer(.05), axes))
        self.carries.append(tram)

    @staticmethod
    def on_axes(axes, x, y):
        p = Point(x, y)
        l, a, b = min(axes, key=lambda t: t[0].distance(p))
        return a + (b - a) * l.project(p) / l.length

    def height(self, i, x, y):
        h = self.on_axes(self.decks[i][1], x, y)
        if i in self.lids:       # the embankment as it was, but high enough for the overhead wire of trams, or for a bus
            t = self.terrain
            return max(h + (3.9 if self.carries[i] else 5.7), float(t._bil(self.lids[i], (x - t.x0) / GRID, (y - t.y0) / GRID)))
        return h

    def at(self, x, y):
        """Deck height for a tram at this point, None if it runs on the ground."""
        if self.tree is None:
            return None
        hit = [i for i in self.tree.query(Point(x, y), predicate="intersects") if self.carries[i]]
        return max((self.height(i, x, y) for i in hit), default=None)

    def road(self, x, y):
        """Deck height for a road vehicle on a bridge, None if there is no bridge here."""
        hit = [i for i in self.tree.query(Point(x, y), predicate="intersects") if i not in self.lids] if self.tree is not None else []
        return max((self.height(i, x, y) for i in hit), default=None)

    def lid(self, x, y):
        """Height of the road above a tunnel, None if there is none here."""
        hit = [i for i in self.tree.query(Point(x, y), predicate="intersects") if i in self.lids] if self.tree is not None else []
        return max((self.height(i, x, y) for i in hit), default=None)

    def deck_near(self, i, x, y):
        return any(k != i for k in self.tree.query(Point(x, y).buffer(1), predicate="intersects"))

    def _reshape(self, poly, new):
        t = self.terrain
        x0, y0, x1, y1 = poly.bounds
        inside = prep(poly)
        for gx in range(max(0, int((x0 - t.x0) / GRID)), min(t.g.shape[1], int((x1 - t.x0) / GRID) + 2)):
            for gy in range(max(0, int((y0 - t.y0) / GRID)), min(t.g.shape[0], int((y1 - t.y0) / GRID) + 2)):
                x, y = t.x0 + gx * GRID, t.y0 + gy * GRID
                if inside.contains(Point(x, y)):
                    t.g[gy, gx] = new(x, y, t.g[gy, gx])
