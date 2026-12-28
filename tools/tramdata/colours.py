"""Colours of walls and roofs from OpenStreetMap, where it knows them. All others are invented in the client."""
import collections, colorsys, re

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize
from shapely.strtree import STRtree

from .config import TO_GEO, TO_UTM
from .downloads import overpass

KEYS = ("building:colour", "roof:colour", "building:material", "roof:material")
WALL, ROOF = (.3, .91), (.2, .74)        # how dark and light they may be
STRIPS = 4           # the area is asked for in so many parts
# Names used on the map; what looks odd in full strength is given the colour that the thing really has.
NAMES = {"white": "fbfaf5", "yellow": "efd27a", "lightyellow": "f3e6b0", "grey": "8d8d8b", "gray": "8d8d8b", "lightgrey": "c9c8c4", "lightgray": "c9c8c4", "darkgrey": "5e5f60", "darkgray": "5e5f60",
         "dimgrey": "696969", "dimgray": "696969", "slategrey": "708090", "slategray": "708090", "silver": "c0c0c0", "black": "2e2e30", "red": "a8523e", "darkred": "7f3830", "maroon": "743c33", "firebrick": "a04438",
         "indianred": "b4645a", "brown": "7b5442", "saddlebrown": "7a4f35", "sienna": "9a5a3c", "chocolate": "9a5c34", "peru": "b98352", "tan": "cdb38b", "beige": "ece2c6", "ivory": "f4f0e0", "cream": "f1e6c8",
         "wheat": "ecd9b0", "sand": "dccba0", "ochre": "c99a4e", "gold": "d3ab4a", "orange": "d58a4a", "darkorange": "c87838", "lightorange": "e8bf92", "salmon": "e2a08a", "pink": "e6bdb8", "lightpink": "ecc9c6",
         "coral": "d98a70", "terracotta": "b5654a", "green": "6f8f66", "lightgreen": "b5cda4", "darkgreen": "4a6249", "olive": "80804a", "turquoise": "7fb3ae", "teal": "4d7f80", "blue": "5a7aa5", "lightblue": "b3cbdc",
         "darkblue": "3d4f75", "navy": "35456a", "steelblue": "6286a6", "cyan": "9cc7cc", "purple": "7c5a80", "violet": "a98ab0", "anthracite": "44474a", "copper": "7fa897", "khaki": "d8cc9a", "linen": "efe7da",
         "antiquewhite": "f0e4d2", "whitesmoke": "f1f1ee", "gainsboro": "d9d9d6", "bisque": "f0dcc0", "moccasin": "eed9b0", "peachpuff": "efceb2", "burlywood": "d2b186", "rosybrown": "b48f8c", "lightsalmon": "e5ae93",
         "rose": "dfb0ac", "graphite": "47494c", "mocassin": "eed9b0", "peach": "efceb2", "vanilla": "f1e7c0", "redcarmine": "8f3a36", "darksalmon": "d9977c", "papayawhip": "f2e6cf", "buttermilk": "f2e8c4",
         "mustard": "c9a24a", "orangered": "b8583a", "lemonchiffon": "f2ebc4", "limestone": "d2c6a8", "darkbrown": "5a4034", "lightbrown": "a98465", "palegoldenrod": "e6dfae", "sandybrown": "dba374", "mistyrose": "ecd7d2"}
WALLS = {"brick": "9c5f4c", "bricks": "9c5f4c", "wood": "8a6c4e", "timber_framing": "d8c9a8", "concrete": "b5b2aa", "glass": "8fa9b3", "mirror": "8fa9b3", "metal": "a3a9ac", "steel": "a3a9ac", "aluminium": "b2b7b9",
         "aliminium": "b2b7b9", "stone": "c0b49b", "limestone": "d2c6a8", "sandstone": "cdb48a", "cement_block": "b0ada6"}
ROOFS = {"metal": "959b9e", "metal_sheet": "959b9e", "zinc": "8f979b", "copper": "7fa897", "grass": "8c9c66", "roof_greening": "8c9c66", "plants": "8c9c66", "gravel": "aaa69b", "tar_paper": "656463", "bitumen": "656463",
         "concrete": "aaa79f", "cement": "aaa79f", "glass": "93a8af", "slate": "565b61", "eternit": "85868a", "thatch": "a08c62", "wood": "85694e", "stone": "9b978d"}


def load_colours(area):
    """[(outline, wall, roof)], colours as (r, g, b) from 0 to 1, or None where only the other is known."""
    w, s, e, n = TO_GEO.transform_bounds(*area)
    edge, found = np.linspace(s, n, STRIPS + 1), {}
    for i in range(STRIPS):
        ask = "".join(f'way["{k}"];relation["{k}"]["type"~"multipolygon|building"];' for k in KEYS)
        for el in overpass(f"[out:json][timeout:90][bbox:{edge[i]:.3f},{w:.3f},{edge[i + 1]:.3f},{e:.3f}];({ask});out geom;", f"colours{i}"):
            found[el["type"], el["id"]] = el
    out = []
    for key in sorted(found):
        el = found[key]
        t = el["tags"]
        wall = colour(t.get("building:colour"), WALLS.get(first(t.get("building:material"))), .45, WALL)
        roof = colour(t.get("roof:colour"), ROOFS.get(first(t.get("roof:material"))), .4, ROOF)
        if (wall or roof) and (shape := outline(el)):
            out.append((shape, wall, roof))
    return out


first = lambda s: (s or "").split(";")[0].strip().lower()


def outline(el):
    line = lambda g: list(zip(*TO_UTM.transform([p["lon"] for p in g], [p["lat"] for p in g])))
    if el["type"] == "way":
        g = el["geometry"]
        shape = Polygon(line(g)) if len(g) > 3 and g[0] == g[-1] else None
    else:
        rings = [LineString(line(m["geometry"])) for m in el["members"] if m.get("role") in ("outer", "outline") and len(m.get("geometry") or []) > 1]
        shape = shapely.union_all(list(polygonize(shapely.union_all(rings).geoms if len(rings) > 1 and hasattr(shapely.union_all(rings), "geoms") else rings))) if rings else None
    if shape is None or shape.is_empty:
        return None
    shape = shape if shape.is_valid else shape.buffer(0)
    return shape if shape.area > 4 else None


def colour(text, other, strongest, light):
    """A colour from the map, or else that of the material, toned down to what sun and weather leave of it."""
    text = first(text).replace(" ", "").replace("_", "").replace("-", "")
    code = NAMES.get(text)
    if not code and (m := re.fullmatch(r"#?([0-9a-f]{6}|[0-9a-f]{3})", text)):
        code = m[1] if len(m[1]) == 6 else "".join(2 * c for c in m[1])
    code = code or other
    if not code:
        return None
    r, g, b = (int(code[i:i + 2], 16) / 255 for i in (0, 2, 4))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if s > strongest and (h < .04 or h > .95):          # bright red means tiles or bricks
        h = .035
    if .22 < h < .72 and l < .8:                        # copper and paint are duller than their colour on the map
        strongest *= .55
    # near white even a trace of colour counts as strong, so there it may stay
    r, g, b = colorsys.hls_to_rgb(h, min(light[1], max(light[0], l)), min(s, max(strongest, 1.6 * l - .85)))
    tint, much = (.93, .88, .78), .08
    if light == ROOF and s > .15 and (h < .1 or h > .9):   # tiles, often drawn pink on the map
        tint, much = (.6, .33, .24), .45
    return tuple(c * (1 - much) + w * much for c, w in zip((r, g, b), tint))


def palette(coloured, most=255):
    """The colours in use, at most so many, and for each entry of the list its (wall, roof) as numbers from 1; 0: not known."""
    near = lambda c: tuple(min(255, round(v * 51) * 5) for v in c)
    count = collections.Counter(near(c) for _, *both in coloured for c in both if c)
    kept = [c for c, _ in sorted(count.items(), key=lambda t: (-t[1], t[0]))[:most]]
    a = np.array(kept, float).reshape(-1, 3)
    number = {c: int(((a - c) ** 2).sum(1).argmin()) + 1 for c in count}
    return ["#%02x%02x%02x" % c for c in kept], [tuple(number[near(c)] if c else 0 for c in both) for _, *both in coloured]


class Colours:
    """Finds the colours of a building of the city model by its outline."""

    def __init__(self, shapes, numbers):
        self.shapes, self.numbers, self.tree = shapes, numbers, STRtree(shapes)
        shapely.prepare(shapes)

    def of(self, base):
        """Numbers of wall and roof. The smallest outline that covers half of the building counts: parts before the whole."""
        out, size = [0, 0], base.area
        near = self.tree.query(base, predicate="intersects") if size > 1 else []
        for i in sorted(near, key=lambda i: (self.shapes[i].area, i)):
            if shapely.intersection(self.shapes[i], base).area > .5 * size:
                for k in (0, 1):
                    out[k] = out[k] or self.numbers[i][k]
        return out
