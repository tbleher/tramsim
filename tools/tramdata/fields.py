"""Fields, orchards, allotments and other open country from OpenStreetMap. It hardly ever says what grows on a field, and often draws many fields as one
area: crops and the borders within large areas are invented, but always the same ones."""
import math, random

import numpy as np
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize, split, unary_union

from .config import TO_UTM
from .downloads import overpass

BOX = (47.95, 11.00, 48.50, 11.80)      # south, west, north, east; fixed, so that new lines need no new downloads
STRIPS = 11          # the box is asked for in so many parts
LARGE = 60000        # m2, areas above this are divided into plots
CROPS = {"wheat": .32, "maize": .28, "barley": .15, "clover": .15, "rape": .1}         # kinds of ground and their share, about as in Upper Bavaria
KNOWN = {"hop": "maize", "miscanthus": "maize", "corn": "maize", "maize": "maize", "wheat": "wheat", "barley": "barley", "rape": "rape", "rapeseed": "rape", "grass": "clover"}
OTHERS = {"orchard": "orchard", "vineyard": "orchard", "plant_nursery": "orchard", "allotments": "garden", "quarry": "sand", "wetland": "grass", "heath": "heath"}


def load_fields(near):
    """[(kind of ground, area)] of what lies near the lines; near: a prepared geometry."""
    s, w, n, e = BOX
    edge, found = np.linspace(s, n, STRIPS + 1), {}
    for i in range(STRIPS):
        ask = ('wr["landuse"~"^(farmland|farmyard|orchard|vineyard|plant_nursery|greenhouse_horticulture|allotments|quarry)$"];'
               'wr["natural"~"^(wetland|heath)$"];')
        for el in overpass(f"[out:json][timeout:90][bbox:{edge[i]:.3f},{w:.3f},{edge[i + 1]:.3f},{e:.3f}];({ask});out geom;", f"fields{i}"):
            found[el["type"], el["id"]] = el
    out = []
    for key in sorted(found):
        t = found[key]["tags"]
        kind = "field" if t.get("landuse") == "farmland" else OTHERS.get(t.get("landuse")) or OTHERS.get(t.get("natural"))
        if not kind or not (g := shape(found[key])) or not near.intersects(g):
            continue
        if kind != "field":
            out.append((kind, g))
            continue
        dice, crop = random.Random(key[1]), KNOWN.get(t.get("crop", "").lower())
        for plot in [g] if crop else plots(g, dice):
            what = crop or dice.choices(list(CROPS), CROPS.values())[0]         # drawn for all, near or not: the others keep theirs
            if near.intersects(plot):
                out.append((what, plot))
    return out


def shape(el):
    line = lambda g: [TO_UTM.transform(p["lon"], p["lat"]) for p in g or [] if p]
    if el["type"] == "way":
        g = line(el["geometry"])
        return Polygon(g).buffer(0) if len(g) > 3 and g[0] == g[-1] else None
    inner, outer = (unary_union(list(polygonize(unary_union([LineString(g) for m in el["members"] if m["type"] == "way" and (m["role"] == "inner") == hole
                                                            and len(g := line(m.get("geometry"))) > 1])))) for hole in (True, False))
    return outer.difference(inner)


def plots(g, dice):
    """Cuts a large area across its longer side until the parts have the size of usual fields."""
    todo, done = [g], []
    while todo:
        p = todo.pop()
        if p.geom_type != "Polygon":
            todo += [q for q in getattr(p, "geoms", []) if q.geom_type == "Polygon"]
            continue
        if p.area < LARGE * dice.uniform(.5, 1):
            done.append(p)
            continue
        a, b, c = np.array(p.minimum_rotated_rectangle.exterior.coords)[:3]
        corner, long, side = (a, b - a, c - b) if math.dist(a, b) > math.dist(b, c) else (b, c - b, a - b)
        at = corner + long * dice.uniform(.38, .62)
        parts = split(p, LineString([at - side * .1, at + side * 1.1]))
        if len(parts.geoms) < 2:
            done.append(p)
        else:
            todo += list(parts.geoms)
    return done
