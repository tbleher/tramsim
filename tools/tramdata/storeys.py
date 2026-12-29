"""Numbers of storeys from OpenStreetMap; where it knows none they are guessed from the height."""
import numpy as np
import shapely
from shapely.strtree import STRtree

from .colours import outline
from .config import TO_GEO
from .downloads import overpass

STRIPS = 12          # the area is asked for in so many parts
USUAL = 3.1          # m from floor to floor
LOW, HIGH = 2.3, 5.2 # what is believed


def load_storeys(area):
    """[(outline, storeys)] without those below the roof."""
    w, s, e, n = TO_GEO.transform_bounds(*area)
    edge, found = np.linspace(s, n, STRIPS + 1), {}
    for i in range(STRIPS):
        ask = 'way["building:levels"]["building"];way["building:levels"]["building:part"];relation["building:levels"]["type"="multipolygon"];'
        for el in overpass(f"[out:json][timeout:90][bbox:{edge[i]:.3f},{w:.3f},{edge[i + 1]:.3f},{e:.3f}];({ask});out geom;", f"storeys{i}"):
            found[el["type"], el["id"]] = el
    out = []
    for key in sorted(found):
        try:
            count = round(float(found[key]["tags"]["building:levels"].replace(",", ".")))
        except ValueError:
            continue
        if 0 < count < 70 and (shape := outline(found[key])):
            out.append((shape, count))
    return out


# Uses in the city model without windows worth showing: garages, transformers, churches and chapels, roofs on posts, bridges
BLIND = {"2461", "2463", "2465", "2523", "3041", "3042", "3043", "3044", "3045", "3046", "3047", "3048", "3049"}


def eaves(v, tri, kind):
    """Height of the walls: that above which half of the roof lies, measured at its lowest edges."""
    roof = tri[np.isin(kind[tri[:, 0]], (1, 2))]
    if not len(roof):
        return float(np.ptp(v[:, 2]))
    c = v[roof]
    a, b = c[:, 1, :2] - c[:, 0, :2], c[:, 2, :2] - c[:, 0, :2]
    size, low = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]), c[:, :, 2].min(1)
    order = np.argsort(low, kind="stable")
    total = np.cumsum(size[order])
    return float(low[order][min(len(low) - 1, np.searchsorted(total, total[-1] / 2))] - v[:, 2].min())


class Storeys:
    """Finds the number of storeys of a building of the city model by its outline."""

    def __init__(self, shapes, counts):
        self.shapes, self.counts, self.tree = shapes, counts, STRtree(shapes)
        shapely.prepare(shapes)

    def of(self, code, base, v, tri, kind):
        """(number, height of each in m, whether the map knows it); number 0: a building without windows."""
        high = eaves(v, tri, kind)
        if not code.startswith("31001") or code[-4:] in BLIND or high < LOW:
            return 0, USUAL, False
        for i in sorted(self.tree.query(base, predicate="intersects"), key=lambda i: (self.shapes[i].area, i)):
            if LOW <= high / self.counts[i] <= HIGH and shapely.intersection(self.shapes[i], base).area > .5 * base.area:
                return self.counts[i], high / self.counts[i], True
        n = max(1, round(high / USUAL))
        return n, high / n, False


def records(buildings, base, q):
    """For a chunk file, per building: number of corners, height of its foot in 1/q m, height of a storey in cm, number of storeys."""
    out = []
    for v, _, _, (foot, high, n) in buildings:
        for k in range(0, len(v), 30000):
            out.append((min(30000, len(v) - k), round((foot - base) * q), round(high * 100), n))
    return np.array(out, "<i2").ravel()
