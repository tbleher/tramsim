"""Names of shops and public buildings on the facades."""
import collections, functools, json, math, unicodedata

import numpy as np
import shapely
from shapely.geometry import Point
from shapely.ops import unary_union
from shapely.strtree import STRtree

from .config import ROOT, REGION, TO_UTM
from .geometry import polygons
from .downloads import overpass

SHOP_REACH = 70      # facades this close to a tram line get names, m
SHOP_HIGH = .95      # height of a name board, m; larger than real ones, to be read across the street
# what is shown, and as which kind (colour in web/src/scene/shopsigns.ts). Offices and surgeries are left out: too many, of
# little use for orientation, and often the names of private persons.
SHOP_KINDS = {"shop": 0, "craft": 0,
              **dict.fromkeys("restaurant fast_food cafe bar pub biergarten ice_cream food_court nightclub".split(), 1),
              **dict.fromkeys("pharmacy hospital clinic".split(), 2),
              **dict.fromkeys("hotel hostel guest_house museum gallery cinema theatre arts_centre concert_hall".split(), 3),
              **dict.fromkeys("bank post_office library school university college kindergarten townhall courthouse police fire_station "
                              "place_of_worship community_centre marketplace fitness_centre sports_centre".split(), 4)}
LANDMARKS = set("hospital museum theatre cinema concert_hall library school university college townhall courthouse police fire_station "
                "place_of_worship hotel department_store mall".split())
GLYPHS = ROOT / "web/src/scene/signfont.json"


def shops():
    """Named shops, restaurants and the like at street level: [(point, name, kind, landmark)]."""
    q = f"""[out:json][timeout:100][bbox:{REGION}];(nwr["name"]["shop"];nwr["name"]["craft"];
nwr["name"]["amenity"~"^({'|'.join(k for k in SHOP_KINDS if k not in ('shop', 'craft'))})$"];
nwr["name"]["tourism"~"^(hotel|hostel|guest_house|museum|gallery)$"];
nwr["name"]["leisure"~"^(fitness_centre|sports_centre)$"];);out center tags;"""
    known, out = set(json.loads(GLYPHS.read_text())["glyphs"]), []
    for e in overpass(q, "shops"):
        t, c = e["tags"], e.get("center", e)
        if t.get("shop") in ("vacant", "no") or t.get("location") == "underground":
            continue
        floors = [f for f in t.get("level", "0").replace(",", ";").split(";") if f.strip()]
        if floors and not {"0", "0.5", "1", "EG"} & {f.strip() for f in floors} and not any("-" in f[1:] and f[0] == "0" for f in floors):
            continue                                     # shopping passages below ground, upper floors
        what = next((v for k in ("amenity", "tourism", "leisure") if (v := t.get(k)) in SHOP_KINDS), "shop")
        name = next((n for k in ("name", "name:de", "int_name", "name:en") if (n := short_name(t.get(k, ""), known))), None)
        if name:
            out.append((TO_UTM.transform(c["lon"], c["lat"]), name, SHOP_KINDS[what], bool(LANDMARKS & {what, t.get("shop")})))
    return out


def short_name(name, known):
    """The name as it fits on a board, or "" if it has letters the font lacks."""
    name = " ".join(unicodedata.normalize("NFC", name).replace("\u00b4", "’").replace("`", "’").split())
    if len(name) > 26:
        for cut in (" | ", " - ", " – ", " (", ", ", "; ", ": "):
            if name.find(cut) > 3:
                name = name[:name.find(cut)]
    if len(name) > 32:
        name = name[:32].rsplit(" ", 1)[0].rstrip(" &-–,+/")
    return name if all(c in known for c in name) else ""


def shop_signs(places, houses, named, ways, surface):
    """Boards on the facades: [(x, y, z of the lower edge, direction it faces in degrees, width, name, kind)].

    OSM has a point somewhere in the shop. The board goes on the nearest facade that is not hidden by a neighbour,
    with a preference for the side of the street."""
    bases = [b for b, _ in houses]
    tree, streets, lines = STRtree(bases), STRtree([l for l, _, _ in named]), [l for l, _, _ in named]
    solid = unary_union([b.buffer(.05) for b in bases])
    shapely.prepare(solid)

    @functools.lru_cache(maxsize=None)
    def edges(i):
        """Free walls of a house: (start, direction, length, outward normal, distance to the street, height of the top)."""
        out = []
        for poly in polygons(bases[i]):
            ring = list(shapely.geometry.polygon.orient(poly.simplify(.25)).exterior.coords)
            for a, b in zip(ring, ring[1:]):
                ln = math.dist(a, b)
                if ln < 1.6:
                    continue
                u = (b[0] - a[0]) / ln, (b[1] - a[1]) / ln
                n = u[1], -u[0]
                front = [(a[0] + u[0] * ln * f + n[0] * 1.5, a[1] + u[1] * ln * f + n[1] * 1.5) for f in (.25, .5, .75)]
                if sum(shapely.contains_xy(solid, *p) for p in front) > 1:
                    continue
                m = Point(front[1])
                street = lines[streets.nearest(m)]
                q = street.interpolate(street.project(m))
                far = m.distance(q)
                facing = ((q.x - m.x) * n[0] + (q.y - m.y) * n[1]) / (far or 1)
                w = houses[i][1]
                tops = [w[np.hypot(w[:, 0] - p[0], w[:, 1] - p[1]) < .4, 2] for p in (a, b)]
                tops = [t.max() for t in tops if len(t)]
                if tops:
                    out.append((a, u, ln, n, min(far, 40) * .25 + (0 if facing > .3 else 12), min(tops)))
        return out

    options, seen = [], []
    for (x, y), name, kind, landmark in places:
        p, best = np.array((x, y)), None
        for i in tree.query(Point(x, y), predicate="dwithin", distance=12):
            for k, (a, u, ln, n, extra, top) in enumerate(edges(int(i))):
                t = min(ln, max(0, float((p - a) @ u)))
                d = math.dist(p, (a[0] + u[0] * t, a[1] + u[1] * t))
                if d < (45 if landmark else 16) and (best is None or d + extra < best[0]):
                    best = d + extra, int(i), k, t
        if best:
            options.append((*best, name, kind))
    used, out = collections.defaultdict(list), []
    for cost, i, k, t, name, kind in sorted(options):
        a, u, ln, n, _, top = edges(i)[k]
        at = lambda t, off: (a[0] + u[0] * t + n[0] * off, a[1] + u[1] * t + n[1] * off)
        if not ways.dwithin(Point(at(t, 0)), SHOP_REACH) or any(m == name and math.dist(q, at(t, 0)) < 40 for m, q in seen):
            continue
        width = min(10, ln - .2, .6 + .52 * len(name))
        if width < max(1.2, .2 * len(name)):
            continue
        ground = min(surface(*at(s, .6)) for s in (max(0, t - width / 2), t, min(ln, t + width / 2)))
        half, done = width / 2, False
        for row in range(3):
            z = min(ground + 3, top - SHOP_HIGH - .1) + row * (SHOP_HIGH + .1)
            if z < ground + 1.9 or z + SHOP_HIGH > top:
                break
            for shift in sorted(np.arange(-10, 10.1, .5), key=abs):
                s = min(ln - half - .1, max(half + .1, t + shift))
                if all(r != row or abs(s - o) > half + h + .15 for r, o, h in used[i, k]):
                    used[i, k].append((row, s, half))
                    seen.append((name, at(s, 0)))
                    out.append((*at(s, .1), z, round(math.degrees(math.atan2(n[1], n[0]))), width, name, kind))
                    done = True
                    break
            if done:
                break
    return out
