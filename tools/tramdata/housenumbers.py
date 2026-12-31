"""Numbers on the houses, from OpenStreetMap: the building model of Bavaria has no addresses. Derived from ridesim, where the plates look the same."""
import collections, functools, json, math, re, zlib
import concurrent.futures as cf

import numpy as np
import shapely
from shapely.geometry import Point, box
from shapely.strtree import STRtree

from .buildings import parse_tile
from .config import CHUNK, TO_UTM
from .downloads import overpass
from .fields import BOX
from .geometry import polygons
from .shops import GLYPHS

STRIPS = 22          # the box is asked for in so many parts
REACH = 90           # houses this close to a line get their number, m; from afar nobody can read them
AWAY = 12            # m from an address to its house at most
HIGH = .36           # height of a plate, m; larger than in reality. As in web/src/scene/housenumbers.ts, like the width
ABOVE = 1.95         # middle of a plate above the ground, m
EACH = 2.7           # m of wall for a window, as in web/src/model/facades.ts
SHEDS = {"2461", "2463", "2465", "2523"}         # garages and transformers: the number belongs to the house beside them

plain = lambda street: re.sub(r"[^a-zäöü0-9]", "", street.lower().replace("ß", "ss").replace("str.", "strasse"))
width = lambda text: (34 + 19 * len(text)) / 48 * HIGH


def short(number):
    """As it stands on a plate: "12 a" is 12a, and of a long list there is only the first."""
    parts = ["".join(p.split()) for p in re.split("[;,]", number) if p.strip()]
    text = "/".join(parts)
    return text if len(text) <= 7 else parts[0]


def load_addresses(ways):
    """[(x, y, street, number, whether the place is that of an entrance)] near the lines, each address once."""
    s, w, n, e = BOX
    edge, found, known = np.linspace(s, n, STRIPS + 1), {}, set(json.loads(GLYPHS.read_text())["glyphs"])
    for i in range(STRIPS):
        for el in overpass(f'[out:json][timeout:120][bbox:{edge[i]:.3f},{w:.3f},{edge[i + 1]:.3f},{e:.3f}];nwr["addr:housenumber"];out center tags;', f"addresses{i}"):
            found[el["type"], el["id"]] = el
    all_ = []
    for key in sorted(found):
        t, c = found[key]["tags"], found[key].get("center", found[key])
        number = short(t["addr:housenumber"])
        if number and len(number) <= 7 and any(ch.isdigit() for ch in number) and set(number) <= known:
            # shops and offices have addresses, too, but their place is anywhere in the house
            rank = 1 if "building" in t else 0 if key[0] == "node" and ("entrance" in t or all(k.startswith(("addr:", "source", "note")) for k in t)) else 2
            all_.append((rank, key, c["lon"], c["lat"], plain(t.get("addr:street") or t.get("addr:place") or ""), number))
    x, y = TO_UTM.transform([a[2] for a in all_], [a[3] for a in all_])
    shapely.prepare(ways)
    near = shapely.dwithin(ways, shapely.points(x, y), REACH)
    out, seen = [], collections.defaultdict(list)
    for (rank, key, _, _, street, number), px, py, ok in sorted(zip(all_, x, y, near)):
        if ok and all(math.dist(p, (px, py)) > (150 if street else 30) for p in seen[street, number]):       # villages have streets of the same name
            seen[street, number].append((px, py))
            out.append((px, py, street, number, rank == 0))
    return out


def free_walls(base, v, solid):
    """Walls of a house with nothing before them: [(start, direction, length, outward normal, height of the top)]."""
    out = []
    for poly in polygons(base):
        ring = shapely.get_coordinates(shapely.geometry.polygon.orient(poly.simplify(.1)).exterior)
        for p, q in zip(ring, ring[1:]):
            long = math.dist(p, q)
            if long < 1.2:
                continue
            u = (q - p) / long
            n = np.array([u[1], -u[0]])
            tops = [t.max() for e in (p, q) if len(t := v[np.hypot(*(v[:, :2] - e).T) < .4, 2])]
            if tops and sum(shapely.contains_xy(solid, *(p + u * long * f + n * 1.2)) for f in (.15, .5, .85)) < 2:
                out.append((p, u, long, n, float(min(tops))))
    return out


def on_tile(args):
    """The plates of one building tile: [(number of the address, distance to the house, x, y, direction it faces in degrees, height of the wall's top)]."""
    path, addresses, streets = args
    houses = [(base, v[kind == 0], code) for _, code, base, v, _, kind in parse_tile(path) if not code.startswith("53001") and not base.is_empty]
    if not houses or not addresses or not streets:
        return []
    spots = shapely.points([a[1] for a in addresses], [a[2] for a in addresses])
    close = np.unique(STRtree(spots).query([h[0] for h in houses], predicate="dwithin", distance=40)[0])
    if not len(close):
        return []
    solid = shapely.union_all([houses[i][0] for i in close]).buffer(.05)
    shapely.prepare(solid)
    houses = [houses[i] for i in close if houses[i][2][-4:] not in SHEDS]
    tree, roads, by_name = STRtree([h[0] for h in houses]), STRtree([l for l, _ in streets]), collections.defaultdict(list)
    for l, name in streets:
        by_name[name].append(l)
    walls = functools.lru_cache(maxsize=None)(lambda i: free_walls(houses[i][0], houses[i][1], solid))
    clear = lambda p, u, n, s, wide: not any(shapely.contains_xy(solid, *(p + u * (s + d * wide / 2) + n * .15)) for d in (-1, 0, 1))

    at_house = collections.defaultdict(list)
    for a, spot in zip(addresses, spots):
        found = tree.query(spot, predicate="dwithin", distance=AWAY)
        if len(found):
            far, i = min((houses[i][0].distance(spot), int(i)) for i in found)
            at_house[i].append((a, spot, far))
    out = []
    for i, those in sorted(at_house.items()):
        base, used = houses[i][0], collections.defaultdict(list)
        for (k, x, y, street, number, entrance), spot, far in those:
            line = min([l for l in by_name.get(street, []) if l.distance(base) < 120] or [streets[roads.nearest(base)][0]], key=base.distance)
            placed = entrance or len(those) > 1         # else anywhere on the wall towards the street

            def cost(wall):
                """How well a wall is seen from the street, and how far it is from the place in the map."""
                p, u, long, n, _ = wall
                m = p + u * (min(long, max(0, (np.array((x, y)) - p) @ u)) if placed else long / 2)
                q = shapely.get_coordinates(line.interpolate(line.project(Point(m))))[0] - m
                d = math.hypot(*q)
                return d + (0 if q @ n > .35 * d else 25) + (4 if long < 3 else 0) + (math.dist(m, (x, y)) if placed else 0)

            wide = width(number)
            for j, (p, u, long, n, top) in sorted(enumerate(walls(i)), key=lambda e: (cost(e[1]), e[0]))[:3]:
                count = max(1, round(long / EACH))
                gaps = [long / count * g for g in range(1, count)]                # between two windows
                ends = [wide / 2 + .08, long - wide / 2 - .08]
                aim = (np.array((x, y)) - p) @ u if placed else (gaps or ends)[-(zlib.crc32(f"{x:.0f} {y:.0f}".encode()) % 2)]
                s = next((s for s in sorted(gaps + ends * (not gaps or placed), key=lambda s: abs(s - aim))
                          if wide / 2 < s < long - wide / 2 and all(abs(s - o) > (wide + w) / 2 + .1 for o, w in used[j]) and clear(p, u, n, s, wide)), None)
                if s is not None:
                    used[j].append((s, wide))
                    out.append((k, far, *(p + u * s + n * .05).tolist(), round(math.degrees(math.atan2(n[1], n[0]))) % 360, top))
                    break
    return out


def house_numbers(files, named, ways, workers=4):
    """[(x, y, direction it faces in degrees, height of the wall's top, number)]; named: [(line, name, ...)] of the streets."""
    addresses = load_addresses(ways)
    spots, streets = STRtree(shapely.points([a[:2] for a in addresses])), [(l, plain(name)) for l, name, *_ in named]
    tree, jobs = STRtree([l for l, _ in streets]), []
    for f in files:
        x, y = (int(k) * 1000 for k in f.stem.split("_"))
        some = np.sort(spots.query(box(x - AWAY, y - AWAY, x + 2000 + AWAY, y + 2000 + AWAY), predicate="intersects"))
        if len(some):
            jobs.append((f, [(int(i), *addresses[i]) for i in some], [streets[i] for i in np.sort(tree.query(box(x - 150, y - 150, x + 2150, y + 2150)))]))
    best = {}
    with cf.ProcessPoolExecutor(workers) as ex:
        for part in ex.map(on_tile, jobs):
            for k, far, *plate in part:
                if k not in best or far < best[k][0]:              # a house beside the edge of its tile
                    best[k] = far, plate
    out = [(*plate, addresses[k][3]) for k, (_, plate) in sorted(best.items())]
    return [o for o, ok in zip(out, ~shapely.dwithin(ways, shapely.points([o[:2] for o in out]), 2)) if ok], len(addresses)


def by_chunk(plates, ox, oy):
    out = collections.defaultdict(list)
    for x, y, *rest in plates:
        cx, cy = int((x - ox) // CHUNK), int((y - oy) // CHUNK)
        out[cx, cy].append((x - ox - cx * CHUNK, y - oy - cy * CHUNK, *rest))
    return out


def hang(plates, cm, base, step):
    """For the head of a chunk: [[x, y, z of the middle above base, direction, number]]; cm: heights of the ground above base, rows from the south."""
    out = []
    for x, y, facing, top, number in plates:
        a, last = math.radians(facing), cm.shape[0] - 1
        gx, gy = (min(last - 1e-6, max(0, v / step)) for v in (x + .5 * math.cos(a), y + .5 * math.sin(a)))
        i, j = int(gx), int(gy)
        fx, fy = gx - i, gy - j
        z = ((cm[j, i] * (1 - fx) + cm[j, i + 1] * fx) * (1 - fy) + (cm[j + 1, i] * (1 - fx) + cm[j + 1, i + 1] * fx) * fy) / 100 + ABOVE
        if base + z + HIGH / 2 < top:
            out.append([round(x, 2), round(y, 2), round(float(z), 2), facing, number])
    return out
