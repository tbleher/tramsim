"""The LoD2 buildings."""
import collections, hashlib, pickle, tempfile
from xml.etree.ElementTree import iterparse

import mapbox_earcut as earcut
import numpy as np
import shapely
from shapely.geometry import Polygon
from shapely.ops import unary_union

from .colours import Colours
from .config import CHUNK, RAW
from .geometry import cut
from .storeys import Storeys

CLEARANCE = 5.2      # free height for the tram below buildings, m
SLAB = 1.3           # thickness of bridges above the tram, m
GML = "{http://www.opengis.net/gml}"


def triangulate(rings):
    """Triangulate a planar 3D polygon (first ring = outline, others = holes)."""
    r = rings[0]
    n = np.sum(np.cross(r, np.roll(r, -1, 0)), axis=0)
    if np.linalg.norm(n) < 1e-3:
        return None
    ax = int(np.argmax(np.abs(n)))
    keep = [k for k in range(3) if k != ax]
    v = np.concatenate(rings)
    tri = earcut.triangulate_float64(v[:, keep], np.cumsum([len(k) for k in rings]).astype(np.uint32)).reshape(-1, 3)
    if not len(tri):
        return None
    m = np.cross(v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]]).sum(0)
    return v, (tri[:, ::-1] if m @ n < 0 else tri), n / np.linalg.norm(n)


CELL = 500               # m; size of the squares that say roughly where a line runs, for the traffic planner of the client


def cells(path):
    """The squares a path (x, y, height, x, ...) runs through, as x, y, x, y, ..."""
    return [v for c in sorted({(int(x // CELL), int(y // CELL)) for x, y in zip(path[::3], path[1::3])}) for v in c]


PARSER = 1               # raise when parse_tile() changes, to ignore older caches


def parse_tile(path):
    """All buildings of one LoD2 tile as (id, function code, footprint, vertices, triangles, kinds).

    Kinds: 0 wall, 1 pitched roof, 2 flat roof, 3 ground. The result is cached next to the tile."""
    cache = path.with_suffix(f".v{PARSER}.pickle")
    if cache.exists():
        return pickle.loads(cache.read_bytes())
    out = []
    for _, b in iterparse(path):
        if not b.tag.endswith("}Building"):
            continue
        vs, ts, at, n, floor = [], [], [], 0, []
        for s in b.iter():
            kind = s.tag.rsplit("}", 1)[-1]
            if kind not in ("RoofSurface", "WallSurface", "GroundSurface"):
                continue
            for poly in s.iter(GML + "Polygon"):
                rings = [r for e in poly.iter(GML + "posList") if len(r := np.array(e.text.split(), float).reshape(-1, 3)[:-1]) > 2]
                if not rings:
                    continue
                if kind == "GroundSurface":
                    floor.append(Polygon(rings[0][:, :2]).buffer(0))
                origin = rings[0][0]                # small numbers keep the triangulation exact
                if (res := triangulate([r - origin for r in rings])) is None:
                    continue
                v, t, nrm = res
                vs.append(v + origin); ts.append(t + n); n += len(v)
                at.append(np.full(len(v), 0 if kind == "WallSurface" else 3 if kind == "GroundSurface" else 2 if nrm[2] > .985 else 1))
        if vs:
            code = next((e.text for e in b.iter() if e.tag.endswith("}function")), "") or ""
            bid = next((x for k, x in b.attrib.items() if k.endswith("}id")), "")
            out.append((bid, code, unary_union(floor), np.concatenate(vs), np.concatenate(ts), np.concatenate(at)))
        b.clear()
    tmp = cache.with_suffix(".tmp")
    tmp.write_bytes(pickle.dumps(out))
    tmp.rename(cache)
    return out


def tile_bridges(path):
    """(footprint, highest point) of the bridges in a tile."""
    return [(base, float(v[:, 2].max())) for _, code, base, v, _, _ in parse_tile(path) if code.startswith("53001") and not base.is_empty]


def thin(v, tri, kind):
    """A slab below the roof of a solid bridge, for one without lower corners where the track passes below it."""
    top = v[tri[np.isin(kind[tri[:, 0]], (1, 2))]]
    low, edges = top - (0, 0, SLAB), collections.defaultdict(list)
    for c in top:
        for a, b in zip(c, np.roll(c, -1, axis=0)):
            edges[frozenset((tuple(a.round(2)), tuple(b.round(2))))].append((a, b))
    down = np.array((0, 0, SLAB))
    sides = [t for e in edges.values() if len(e) == 1 for a, b in e for t in ((a, a - down, b), (b, a - down, b - down))]
    all_ = np.concatenate([top, low[:, ::-1], np.array(sides).reshape(-1, 3, 3)])
    kinds = np.repeat([2, 3, 0], [3 * len(top), 3 * len(low), 3 * len(sides)])
    return all_.reshape(-1, 3), np.arange(3 * len(all_)).reshape(-1, 3), kinds


class Store:
    """The buildings of each chunk, on disk until the chunk is written: together they are more than a gigabyte."""

    def __init__(self):
        self.file, self.places = tempfile.TemporaryFile(dir=RAW), collections.defaultdict(list)

    def add(self, key, buildings):
        data = pickle.dumps(buildings, -1)
        self.places[key].append((self.file.seek(0, 2), len(data)))
        self.file.write(data)

    def get(self, key):
        out = []
        for at, size in self.places.get(key, ()):
            self.file.seek(at)
            out += pickle.loads(self.file.read(size))
        return out


def read_buildings(args):
    """Return {chunk: [(vertices, triangles, attributes, (foot, height of a storey, storeys))]} for one LoD2 tile, and how many buildings have a known number of storeys.

    Bridges are also part of LoD2, as solid blocks with the road running through
    them. Those are left out where we have a deck; those across the rails become a
    slab. Any other building across the rails is opened up to CLEARANCE above them."""
    path, wanted, ox, oy, decks, tracks, rail_points, coloured, counted = args
    colours, storeys, known = Colours(*coloured), Storeys(*counted), 0
    shapely.prepare(decks)
    shapely.prepare(tracks)
    out = collections.defaultdict(list)
    home = lambda w: tuple(int(k) for k in (w[:, :2].min(0) + w[:, :2].max(0)) / 2 // CHUNK)
    for bid, code, base, v, tri, kind in parse_tile(path):
        v = v - (ox, oy, 0)
        big = max(np.ptp(v[:, 0]), np.ptp(v[:, 1])) >= 400
        if not big and home(v) not in wanted:
            continue
        bridge = code.startswith("53001")
        count, high, sure = storeys.of(code, base, v, tri, kind)
        floors = float(v[:, 2].min()), high, count
        if bridge and base.intersects(decks) and base.intersection(decks).area > .2 * base.area:
            continue
        near = rail_points[shapely.contains_xy(base.buffer(3), rail_points[:, 0], rail_points[:, 1])] if base.intersects(tracks) else []
        if len(near):
            under = base.intersection(tracks)
            if bridge and np.isin(kind, (1, 2)).any():
                top = {}
                for x, y, z in v:
                    top[round(x, 1), round(y, 1)] = max(z, top.get((round(x, 1), round(y, 1)), z))
                foot = [(x + ox, y + oy) for x, y, z in v if z < top[round(x, 1), round(y, 1)] - .3]
                if not shapely.dwithin(shapely.points(np.reshape(foot, (-1, 2))), under, 15).any():
                    v, tri, kind = thin(v, tri, kind)
            if bridge:
                spots = [(round(x, 1), round(y, 1)) for x, y in v[:, :2]]
                top = {}
                for k, z in zip(spots, v[:, 2]):
                    top[k] = max(top.get(k, z), z)
                v[:, 2] = np.maximum(v[:, 2], [top[k] - SLAB for k in spots])
                close = shapely.dwithin(shapely.points(v[:, :2] + (ox, oy)), under, 15)
                v[close, 2] = np.maximum(v[close, 2], near[:, 2].max() + 4.3)
            else:
                v[:, 2] = np.maximum(v[:, 2], near[:, 2].max() + CLEARANCE)
        else:
            tri = tri[kind[tri[:, 0]] != 3]         # nobody sees the underside
        a = np.zeros((len(v), 4), np.uint8)
        a[:, 0], a[:, 1] = hashlib.md5(bid.encode()).digest()[0] % 16, np.where(kind == 3, 0, kind)
        a[:, 2] = np.minimum(255, (v[:, 2] - v[:, 2].min()) * 8)
        if not bridge:
            wall, roof = colours.of(base)
            a[:, 3] = np.where((kind == 1) | (kind == 2), roof, wall)
        known += sure
        if not big:
            keep, where = np.unique(tri, return_inverse=True)
            out[home(v)].append((v[keep], where.reshape(-1, 3).astype(np.uint32), a[keep], floors))
            continue
        pieces = collections.defaultdict(list)       # huge structures (station roofs) are cut up
        for corners, look in cut(v[tri], a[tri]):
            pieces[home(corners)].append((corners, look))
        for key, l in pieces.items():
            if key in wanted:
                out[key].append((np.concatenate([c for c, _ in l]), np.arange(3 * len(l)).reshape(-1, 3), np.concatenate([k for _, k in l]), floors))
    return dict(out), known
