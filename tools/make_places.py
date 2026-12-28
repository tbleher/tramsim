#!/usr/bin/env python3
"""Names of districts and places, rivers, lakes, parks and woods for the large map, from OpenStreetMap.

    .venv/bin/python tools/make_places.py

Only needed to bring them up to date; the result is web/src/ui/places.json. It does not depend on the city data: positions are full UTM 32 metres.
"""
import json
from pathlib import Path

from shapely.geometry import LineString, box
from shapely.ops import linemerge, polygonize, unary_union

from tramdata.config import TO_UTM
from tramdata.downloads import overpass

BOX = "47.93,11.17,48.36,11.90"
RANK = {"town": 0, "suburb": 0, "village": 1, "quarter": 2}        # which names come first where there is little room
RIVERS = {"Isar": 60, "Würm": 12, "Amper": 25}                     # width in m, roughly
LAKE, PARK, WOOD = 4e4, 1e5, 5e5                                   # smallest areas, m²
NEAR = 15                                                          # how far outlines may be off, m; those of parks and woods twice as much


def ring(points):
    return [round(v) for p in points for v in p]


def area(el):
    """The outline of a way or relation, without its holes."""
    conv = lambda g: [TO_UTM.transform(p["lon"], p["lat"]) for p in g if p]
    if el["type"] == "way":
        lines = [conv(el["geometry"])]
    else:
        lines = [conv(m.get("geometry", [])) for m in el["members"] if m["type"] == "way" and m["role"] != "inner"]
    return unary_union([p.buffer(0) for p in polygonize(unary_union([LineString(l) for l in lines if len(l) > 1]))])


names = overpass(f'[out:json][timeout:60][bbox:{BOX}];node["place"~"^(town|suburb|village|quarter)$"]["name"];out;', "places")
rivers = overpass(f'[out:json][timeout:60][bbox:{BOX}];way["waterway"="river"]["name"~"^({"|".join(RIVERS)})$"];out geom;', "rivers")
# only large ones, asked for in small questions: all together are too much for the server
KINDS = {"lakes": ('"natural"="water"', 700), "parks": ('"leisure"="park"', 700), "forests": ('"landuse"="forest"', 4000), "woods": ('"natural"="wood"', 4000)}
areas = [el for name, (tags, length) in KINDS.items() for what in (f"way[{tags}](if:length()>{length})", f"relation[{tags}]")
         for el in overpass(f"[out:json][timeout:90][bbox:{BOX}];{what};out geom;", name)]

places = [[n["tags"]["name"], RANK[n["tags"]["place"]], *map(round, TO_UTM.transform(n["lon"], n["lat"]))] for n in names]
found = {"water": [], "green": []}
for el in areas:
    t = el["tags"]
    kind = "lake" if t.get("natural") == "water" else "park" if t.get("leisure") == "park" else "wood"
    g = area(el)
    if g.area < dict(lake=LAKE, park=PARK, wood=WOOD)[kind] or t.get("water") in ("river", "canal", "stream"):
        continue
    found["water" if kind == "lake" else "green"].append(g)
    if (name := t.get("name:de", t.get("name"))) and g.area > 3e5 and "Landscape" not in name:
        p = g.representative_point()
        places.append([name, 3 if kind != "lake" else 4, round(p.x), round(p.y)])
w, south, e, n = map(float, (BOX.split(",")[1], BOX.split(",")[0], BOX.split(",")[3], BOX.split(",")[2]))
frame = box(*TO_UTM.transform_bounds(w, south, e, n))              # some forests go on far outside
shapes = {}
for k, near in (("water", NEAR), ("green", 2 * NEAR)):
    g = unary_union(found[k]).intersection(frame).buffer(near).buffer(-near).simplify(near)
    shapes[k] = [ring(p.exterior.coords) for p in getattr(g, "geoms", [g]) if p.area > (LAKE if k == "water" else PARK)]
lines = []
for name, width in RIVERS.items():
    g = linemerge([LineString([TO_UTM.transform(p["lon"], p["lat"]) for p in w["geometry"]]) for w in rivers if w["tags"]["name"] == name])
    long = [l.simplify(NEAR) for l in getattr(g, "geoms", [g]) if l.length > 300]
    lines += [[width, *ring(l.coords)] for l in long]
    for l in long:
        places += [[name, 4, *map(round, l.interpolate(d).coords[0])] for d in range(1500, int(l.length), 2500)]
places.sort(key=lambda p: (p[1], p[0], p[2:]))
out = Path(__file__).resolve().parent.parent / "web/src/ui/places.json"
out.write_text(json.dumps({"names": places, "rivers": lines, **shapes}, ensure_ascii=False, separators=(",", ":")) + "\n")
print(len(places), "names,", len(lines), "pieces of rivers,", {k: len(v) for k, v in shapes.items()}, out.stat().st_size, "bytes")
