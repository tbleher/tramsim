"""Ground, roads, rails and trees from OpenStreetMap."""
import numpy as np
from shapely.geometry import LineString, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union
from shapely.prepared import prep

from .config import TO_GEO, TO_UTM
from .downloads import overpass
from .fields import load_fields

ROAD_WIDTH = dict(motorway=12, trunk=12, primary=11, secondary=9, tertiary=8, residential=6, unclassified=6, living_street=5.5,
                  service=3.5, pedestrian=5, footway=2.2, path=1.8, cycleway=2, steps=2.2, track=2.5, bridleway=2)
# streets that get name signs
NAMED = {"trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "pedestrian"}
# roads with traffic lights for cars
DRIVE = NAMED - {"pedestrian"} | {"motorway", "service"}
# paint order; the client has one colour per name
KINDS = ["pavement", "wheat", "maize", "barley", "clover", "rape", "heath", "orchard", "sand", "grass", "wood", "garden", "pitch", "water", "railbed", "plaza", "sidewalk", "kerb",
         "path", "road", "cycleway", "dashes", "marking", "ford", "platform", "track", "grasstrack"]


def road_width(t):
    try:
        return min(30.0, max(1.0, float(t["width"].replace("m", "").replace(",", ".").strip())))
    except (KeyError, ValueError):
        pass
    kind = t["highway"].replace("_link", "")
    try:
        lanes = int(t["lanes"])
        if kind in ("motorway", "trunk", "primary", "secondary", "tertiary"):
            return lanes * 3.2
    except (KeyError, ValueError):
        pass
    return ROAD_WIDTH.get(kind, 0) * (0.7 if t.get("oneway") == "yes" and kind in ("primary", "secondary") else 1)


def area_kind(t):
    n, l, le = t.get("natural"), t.get("landuse"), t.get("leisure")
    if n == "water" or t.get("waterway") == "riverbank": return "water"
    if n in ("wood", "scrub") or l == "forest": return "wood"
    if n in ("sand", "shingle", "beach"): return "sand"
    if le == "garden" or l == "flowerbed": return "garden"
    if le in ("pitch", "playground"): return "pitch"
    if n == "grassland" or le == "park" or l in ("grass", "meadow", "village_green", "recreation_ground", "cemetery"): return "grass"
    if t.get("railway") == "platform" or t.get("public_transport") == "platform" or t.get("highway") == "platform": return "platform"
    if t.get("highway") in ("pedestrian", "footway", "service", "living_street"): return "plaza"


def load_osm(area, corridor, dug=()):
    """The map in strips of 3 km, each only as high as the corridor is there."""
    found = {}
    for i, x in enumerate(np.arange(area[0], area[2], 3000)):
        part = corridor.intersection(box(x, area[1], min(x + 3000, area[2]), area[3]))
        if not part.is_empty:
            for el in overpass(map_query(part.bounds), f"area{i}"):
                found[el["type"], el["id"]] = el
    osm = sort_osm(found.values(), dug)
    osm["areas"] += load_fields(prep(corridor))
    return osm


def map_query(area):
    w, s, e, n = TO_GEO.transform_bounds(*area)
    return f"""[out:json][timeout:100][bbox:{s:.5f},{w:.5f},{n:.5f},{e:.5f}];
(way["highway"];way["railway"~"^(tram|platform)$"];wr["public_transport"="platform"];
wr["landuse"~"^(grass|meadow|village_green|recreation_ground|cemetery|forest|flowerbed)$"];
wr["leisure"~"^(park|garden|pitch|playground)$"];nwr["natural"~"^(water|wood|scrub|grassland|tree|tree_row|sand|shingle|beach)$"];
way["railway"~"^(rail|light_rail)$"];wr["waterway"="riverbank"];way["man_made"="bridge"];);out geom;"""


def sort_osm(elements, dug=()):
    """dug: tunnels of bus lines, which are opened up like those of the trams."""
    osm = dict(areas=[], lines=[], tram=[], bridge_ways=[], bridges=[], trees=[], rows=[], tunnels=[], named=[], drive=[], lanes=[])
    conv = lambda g: [TO_UTM.transform(p["lon"], p["lat"]) for p in g if p]
    for el in elements:
        t = el.get("tags", {})
        if el["type"] == "node":
            if t.get("natural") == "tree":
                osm["trees"].append((*TO_UTM.transform(el["lon"], el["lat"]), t.get("height")))
            continue
        try:
            below = float(t.get("layer", 0)) < 0
        except ValueError:
            below = False
        hidden = t.get("tunnel", "no") not in ("no", "building_passage") or below or t.get("indoor") == "yes" or t.get("location") == "underground"
        if hidden and t.get("railway") != "tram":        # trams in an underpass stay
            if el["type"] == "way" and t.get("highway") in ROAD_WIDTH:
                osm["tunnels"].append((LineString(conv(el["geometry"])), t))
            continue
        if el["type"] == "relation":
            rings = {r: list(polygonize(unary_union([LineString(c) for m in el["members"] if m["type"] == "way" and (m["role"] or "outer") == r
                                                     and len(c := conv(m.get("geometry", []))) > 1]))) for r in ("outer", "inner")}
            kind = area_kind(t)
            if kind and rings["outer"]:
                g = unary_union(rings["outer"]).difference(unary_union(rings["inner"]))
                osm["areas"].append((kind, g))
            continue
        pts = conv(el["geometry"])
        if len(pts) < 2:
            continue
        closed = pts[0] == pts[-1] and len(pts) > 3
        line, hw = LineString(pts), t.get("highway")
        if t.get("man_made") == "bridge" and closed:
            osm["bridges"].append(Polygon(pts).buffer(0))
            continue
        if t.get("natural") == "tree_row":
            osm["rows"].append(line)
            continue
        if t.get("railway") == "tram":
            osm["tram"].append((line, t))
            if t.get("bridge", "no") != "no":
                osm["bridge_ways"].append((line, 3.0, 2))
            continue
        if t.get("railway") in ("rail", "light_rail"):
            if t.get("bridge", "no") == "no":
                osm["lines"].append(("railbed", 3.6, line))
            continue
        kind = area_kind(t)
        if closed and kind and (kind != "plaza" or t.get("area") == "yes"):
            osm["areas"].append((kind, Polygon(pts).buffer(0)))
        elif t.get("railway") == "platform" or t.get("public_transport") == "platform":
            osm["lines"].append(("platform", 2.5, line))
        elif hw and (width := road_width(t)):
            foot = hw in ("footway", "path", "steps", "pedestrian", "cycleway", "bridleway", "track")
            osm["lines"].append(("cycleway" if hw == "cycleway" else "path" if foot else "road", width, line))
            if hw.replace("_link", "") in DRIVE:
                one = -1 if t.get("oneway") == "-1" else t.get("oneway") == "yes" or t.get("junction") == "roundabout"
                osm["drive"].append((pts, width, int(one)))
                osm["lanes"].append((line, t))
            if t.get("name") and hw in NAMED:
                osm["named"].append((line, t["name"], width))
            if not foot and hw != "service":
                osm["lines"].append(("sidewalk", width + 5, line))
            if t.get("bridge", "no") != "no":
                osm["bridge_ways"].append((line, width, 0 if foot else 1))
    # roads and paths that share an underpass with the tram are open to it
    under = unary_union([l for l, t in osm["tram"] if t.get("tunnel") == "yes"])
    tunnels = [(l, road_width(t), "path" if t["highway"] in ("footway", "path", "steps", "pedestrian", "cycleway") else "road")
               for l, t in osm["tunnels"]]
    dug = unary_union(list(dug))
    mine = lambda l: not dug.is_empty and l.within(dug_wide)
    beside = lambda l: not dug.is_empty and l.length > 50 and l.within(dug_near)
    dug_wide, dug_near = dug.buffer(1), dug.buffer(25)
    osm["tunnels"] = [x for x in tunnels if not under.is_empty and x[0].distance(under) < 25 or beside(x[0]) and not mine(x[0])]
    # a tunnel of a bus line in several pieces is one, or each would rise to the surface at its ends
    for w in sorted({x[1] for x in tunnels if mine(x[0])}):
        merged = linemerge([x[0] for x in tunnels if mine(x[0]) and x[1] == w])
        osm["tunnels"] += [(l, w, "road") for l in getattr(merged, "geoms", [merged])]
    osm["lines"] += [(kind, w, l) for l, w, kind in osm["tunnels"]]
    # others may pass below the tram, see Bridges
    tracks = unary_union([l for l, _ in osm["tram"]])
    osm["passages"] = [x for x in tunnels if x not in osm["tunnels"] and not mine(x[0]) and x[0].intersects(tracks)]
    return osm
