"""Memorials, works of art and fountains from OpenStreetMap: simple bodies of a fitting size, with a board that says what they are."""
import collections, math, re

import shapely
import shapely.affinity
from shapely.geometry import LineString, Point, box
from shapely.strtree import STRtree

from .config import TO_GEO, TO_UTM
from .downloads import overpass
from .furniture import NEAR, number, pieces, pushed, rectangle, underground

# kinds in the chunk files, see web/src/scene/landmarks.ts
FIGURE, BLOCK, SLAB, OBELISK, CROSS, BRASS, BOARD, BIKE, ROUND, POOL, PUMP = range(11)
# what stands where the map gives no size: kind, length, width, height in m, German word
TYPES = {"statue": (FIGURE, 1.3, 1.3, 3.6, "Statue"), "bust": (FIGURE, .6, .6, 2, "Büste"), "stele": (SLAB, .7, .3, 2, "Stele"), "obelisk": (OBELISK, 1.3, 1.3, 6, "Obelisk"),
         "column": (OBELISK, 1, 1, 7, "Säule"), "war_memorial": (SLAB, 2, .7, 2.4, "Kriegerdenkmal"), "stone": (BLOCK, 1.1, .8, 1.1, "Gedenkstein"), "cross": (CROSS, 1.2, .3, 2.8, "Kreuz"),
         "sculpture": (FIGURE, 1.2, 1.2, 2.4, "Skulptur"), "installation": (BLOCK, 1.6, 1.6, 2, "Installation"), "architecture": (BLOCK, 2, 2, 2.4, "Kunstwerk"), "plaque": (BOARD, 0, 0, 0, "Gedenktafel"),
         "stolperstein": (BRASS, .3, .3, 0, "Stolperstein"), "ghost_bike": (BIKE, 1.8, .4, 1, "")}
OF_WALLS = {"mural", "graffiti", "relief", "painting", "mosaic", "installation;mosaic", "tilework"}
LONGEST = 110        # letters of an inscription


def load_landmarks(area):
    w, s, e, n = TO_GEO.transform_bounds(*area)
    return overpass(f'[out:json][timeout:90][bbox:{s:.3f},{w:.3f},{n:.3f},{e:.3f}];(nwr["historic"~"^(memorial|monument|wayside_cross|wayside_shrine)$"];nwr["tourism"="artwork"];nwr["amenity"="fountain"];);out geom;', "landmarks")


def sort(t):
    """(kind, length, width, height, German word), or None for what is only a picture on a wall."""
    if t.get("amenity") == "fountain":
        small = t.get("fountain") in ("drinking", "bottle_refill", "bubbler") or t.get("fountain") is None and t.get("drinking_water") == "yes" and "name" not in t
        return (PUMP, .4, .4, 1.1, "Trinkbrunnen") if small else (ROUND, 3.4, 3.4, .6, "Brunnen")
    if t.get("historic") == "wayside_cross":
        return CROSS, 1.2, .3, 2.8, "Wegkreuz"
    if t.get("historic") == "wayside_shrine":
        return SLAB, .8, .6, 2.4, "Bildstock"
    what = t.get("memorial") or t.get("artwork_type") or ""
    if what in OF_WALLS or t.get("artwork_type") in OF_WALLS:
        return None
    return TYPES.get(what) or ((SLAB, 1.4, .5, 1.9, "Denkmal") if "historic" in t else (FIGURE, 1.2, 1.2, 2.4, "Kunstwerk"))


def words(t, sort_, letters):
    """Title, second line and text of the board; empty where the map says nothing. letters: those that can be drawn."""
    kind, word = sort_[0], sort_[4]
    if kind == BIKE:                                    # they remember someone killed in traffic: no board
        return "", "", ""
    clean = lambda s: re.sub(r"\s+", " ", "".join(c if c in letters else " " if c.isspace() or c in "|/\\" else "" for c in s.replace("ß", "ß"))).strip()
    name = clean(t.get("name", ""))
    year = m[0] if (m := re.search(r"\b1\d{3}\b|\b20\d\d\b", t.get("start_date", ""))) else ""
    more = " · ".join(x for x in (word if name and word.lower() not in name.lower() else "", clean(t.get("artist_name", "").split(";")[0]), year) if x)
    text = clean(t.get("inscription") or t.get("description") or "")
    if len(text) > LONGEST:
        text = text[:LONGEST].rsplit(" ", 1)[0].rstrip(",.;:- ") + " …"
    if name.lower() in text.lower() and len(text) < len(name) + 25:        # says nothing new
        text = ""
    return (name or (word if more or text else ""), more, text)


def landmarks(elements, ways, tracks, holes, letters):
    """[(kind, x, y, direction in degrees, length, width, height, title, second line, text)]; the front with the board looks in the direction, to the nearest line.

    ways: all lines as one, prepared; tracks: lines that stay free; holes: outlines in which nothing may stand."""
    tracks = pieces(tracks)
    tree, pit, out, named = STRtree(tracks), STRtree(holes), [], collections.defaultdict(list)
    for el in sorted(elements, key=lambda e: (e["type"], e["id"])):
        t = el["tags"]
        what = sort(t)
        if underground(t) or t.get("building", "no") != "no" or t.get("covered") == "yes" or not what:
            continue
        kind, a, b, high, _ = what
        along = None
        if el["type"] == "node":
            x, y = TO_UTM.transform(el["lon"], el["lat"])
        else:
            line = el.get("geometry") or [q for m in el.get("members", []) if m.get("role") != "inner" for q in m.get("geometry") or []]
            if len(line) < 4 or not (outline := rectangle([TO_UTM.transform(q["lon"], q["lat"]) for q in line])):
                continue
            x, y, long, wide, along = outline
            if long > 40:
                continue
            if kind in (ROUND, PUMP):
                kind, a, b, high = (POOL if long > 1.25 * wide or long > 14 else ROUND), long, wide, .5
            elif kind not in (BRASS, BOARD, BIKE, CROSS):
                a, b = min(long, 6), min(wide, 6)
        p = Point(x, y)
        if not ways.dwithin(p, NEAR):
            continue
        high = number(t, "height", high, .3, 20) if kind not in (ROUND, POOL, PUMP, BRASS, BOARD, BIKE) else high
        i = tree.nearest(p)
        q = tracks[i].interpolate(tracks[i].project(p))
        to = math.degrees(math.atan2(q.y - y, q.x - x)) % 360 if p.distance(q) > .1 else 0
        if along is not None and kind not in (ROUND, BOARD, BRASS):     # as drawn on the map, with the long side to the street
            to = min((along + 90, along - 90), key=lambda d: -math.cos(math.radians(d - to))) % 360
        shape = shapely.affinity.rotate(box(x - b / 2 - .05, y - a / 2 - .05, x + b / 2 + .05, y + a / 2 + .05), to, origin=(x, y))
        for i in tree.query(shape, predicate="dwithin", distance=2):
            p = p and pushed(p, shapely.affinity.translate(shape, p.x - x, p.y - y), tracks[i])
        if p is None or any(tracks[i].distance(shapely.affinity.translate(shape, p.x - x, p.y - y)) < 1.9 for i in tree.query(shape.buffer(4))):
            continue
        if len(pit.query(shape, predicate="intersects")):
            continue
        title, more, text = words(t, what, letters)
        if any(p.distance(o) < 25 for o in named[title]) and kind not in (BRASS, BIKE):     # a fountain and its statue, or the parts of one work
            title = more = text = ""
        named[title].append(p) if title else None
        if kind == BOARD and not title:
            continue
        out.append((kind, p.x, p.y, to, a, b, high, title, more, text))
    return together(out)


def together(marks):
    """Stolpersteine beside each other lie in a row and share one board with all names."""
    stones, rest = [m for m in marks if m[0] == BRASS], [m for m in marks if m[0] != BRASS]
    rows = []
    for m in stones:
        row = next((r for r in rows if math.dist(r[0][1:3], m[1:3]) < 4), None)
        row.append(m) if row else rows.append([m])
    for row in rows:
        kind, x, y, to, a, b, high, *said = row[0]
        if len(row) > 1:
            names = [m[7] for m in row if m[7]]
            said = ["Stolpersteine", "", ", ".join(names[:7]) + (f" und {len(names) - 7} weitere" if len(names) > 7 else "")]
        r = math.radians(to + 90)
        for i in range(len(row)):
            k, back = (i % 3 - (min(3, len(row)) - 1) / 2) * .36, i // 3 * .36        # three beside each other
            rest.append((kind, x + k * math.cos(r) + back * math.sin(r), y + k * math.sin(r) - back * math.cos(r), to, a, b, high, *(said if i == min(3, len(row)) // 2 else ("", "", ""))))
    return rest
