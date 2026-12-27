#!/usr/bin/env python3
"""Turn open data into small static files the browser can stream.

    .venv/bin/python tools/build_data.py                     # all day and night lines
    .venv/bin/python tools/build_data.py --route 19
    .venv/bin/python tools/build_data.py --route "19:Karlsplatz:Max-Weber-Platz"

--route LINE:FROM:TO may be repeated. FROM/TO are matched against the start of
the stop names in the MVG timetable; both directions are built. Without FROM and
TO ("--route 19") the whole line is built.

Downloads are cached in raw/. Output goes to web/public/data/:
    index.json              lines, chunk list, coordinate origin
    line_<n>_<dir>.json     track path, stops, traffic lights
    times_<n>_<dir>.json    all departures of a week and a public holiday
    c_<cx>_<cy>.bin         one 250 m square (gzip), format: see write_chunk()

Coordinates: metres in ETRS89/UTM32 minus the origin, x = east, y = north,
z = height. The client maps them to three.js as (x, z, -y).
"""
import argparse, collections, concurrent.futures as cf, contextlib, csv, datetime, functools, heapq, gzip, hashlib, http.client, io, json, math
import pickle, random, shutil, struct, sys, time, unicodedata, urllib.parse, urllib.request, zipfile
from pathlib import Path
from xml.etree.ElementTree import iterparse

import mapbox_earcut as earcut
import numpy as np
import shapely
import shapely.ops
import tifffile
from pyproj import Transformer
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.ops import substring, linemerge, polygonize, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "raw", ROOT / "web/public/data"
BAYERN = "https://download1.bayernwolke.de/a"
GTFS_URL = "https://www.mvg.de/static/gtfs/google_transit.zip"
OVERPASS = "https://overpass-api.de/api/interpreter"
UA = {"User-Agent": "tram-data-builder/1.0"}

CITY = "47.95,11.31,48.30,11.80"       # south, west, north, east
CHUNK = 250          # chunk edge length in m
GRID = 2.5           # terrain grid spacing in m
Q = 64               # position units per metre in chunk files (int16)
DAY_LINES = "12 14 16 17 18 19 20 21 23 25 27 28 29".split()
NIGHT_LINES = "N17 N19 N20 N27".split()
# see "bus lanes" below
BUS_LINES = ("50 51 52 53 54 55 56 57 59 60 62 63 64 100 101 130 132 133 134 135 136 139 140 141 142 143 144 145 "
             "149 150 151 153 154 155 157 158 159 160 161 162 163 164 165 166 167 168 169 170 171 172 173 174 175 176 177 "
             "178 180 181 182 183 185 186 187 188 189 190 191 192 193 194 195 196 197 198 199 X36 X80 O7 "
             "N40 N41 N43 N44 N45 N71 N72 N74 N75 N76 N77 N78 N79 N80 N81").split()
# 12 m buses run on the lines that come every 20 minutes at best; those that come every 10 minutes at busy times have 18 m buses.
# Lines 135 and 158 have very small buses with 12 seats, 8 m long.
SOLO = {*"134 136 140 144 149 157 159 165 167 170 171 174 176 178 182 186 187 188 189 190 191 194 196 198 199 X80 O7".split(), *(l for l in BUS_LINES if l.startswith("N"))}
MINI = {"135", "158"}
# The most used course is the whole route, except where building sites or Sundays cut it short for most of the timetable.
ENDS = {"163": {"Allach Bf. Ost", "Dessauerstraße"}, "178": {"Freimanner Hölzl", "Petuelring"}, "199": {"Berg am Laim", "Neubiberg, Campeon West"}}
SWAPPED = [("de:09162:226:31:71", "de:09162:227:32:72")]     # Kemnatenstraße and Hirschgartenallee northbound: MVG has each at the other's place
TRACK_STEP = 2.5     # spacing of track points in m
RUNOUT = 150         # track kept beyond the first and last stop in m
TO_UTM = Transformer.from_crs(4326, 25832, always_xy=True)
TO_GEO = Transformer.from_crs(25832, 4326, always_xy=True)


def log(*a):
    print(f"[{time.perf_counter() - T0:5.1f}s]", *a, flush=True)


T0 = time.perf_counter()


# ---------------------------------------------------------------- downloads

def fetch_part(url, start, end, out):
    """Write bytes start..end of url into the already sized file out."""
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={start}-{end}"})
            with urllib.request.urlopen(req, timeout=60) as r, open(out, "r+b") as f:
                if r.status != 206:
                    raise OSError("server ignored the range request")
                f.seek(start)
                shutil.copyfileobj(r, f, 1 << 20)
                if f.tell() != end + 1:
                    raise OSError(f"incomplete download of {url}")
            return
        except (OSError, http.client.HTTPException) as e:
            if attempt == 3:
                raise
            log("retry", url, e)
            time.sleep(3)


def download(url, path):
    """Fetch url to path once. A short read is an error, never a cached file."""
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=60) as r:
        size, ranges = int(r.headers["Content-Length"]), r.headers.get("Accept-Ranges") == "bytes"
    tmp = path.with_suffix(".part")
    if ranges:
        with open(tmp, "wb") as f:
            f.truncate(size)
        step = 16 << 20         # big tiles come in pieces, a few at a time
        with cf.ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda a: fetch_part(url, a, min(a + step, size) - 1, tmp), range(0, size, step)))
    else:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        if tmp.stat().st_size != size:
            raise OSError(f"incomplete download of {url}")
    tmp.rename(path)
    return path


def overpass(query, name):
    path = RAW / "osm" / f"{name}_{hashlib.sha1(query.encode()).hexdigest()[:10]}.json"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        body = urllib.parse.urlencode({"data": query}).encode()
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(OVERPASS, body, UA), timeout=120) as r:
                    data = r.read()
                if "remark" in json.loads(data):
                    raise OSError("Overpass: " + json.loads(data)["remark"])
                path.write_bytes(data)
                break
            except (OSError, ValueError, http.client.HTTPException) as e:      # the last for replies that break off
                if attempt == 3:
                    raise
                log("retry Overpass:", e)
                time.sleep(10)
    return json.loads(path.read_text())["elements"]


# ---------------------------------------------------------------- timetable

def secs(t):
    h, m, s = map(int, t.split(":"))
    return h * 3600 + m * 60 + s


def load_gtfs(lines):
    """For each (line, direction): the trip on the most used shape nearest noon.

    A direction like "0b" is a variant: the trips between the same ends that leave out some of the stops."""
    z = zipfile.ZipFile(download(GTFS_URL, RAW / "gtfs/mvg.zip"))
    rows = lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig"))
    routes = {r["route_id"]: r for r in rows("routes.txt")
              if r["route_type"] in (("700", "702") if r["route_short_name"] in BUS_LINES else ("0", "900")) and r["route_short_name"] in lines}
    missing = set(lines) - {r["route_short_name"] for r in routes.values()}
    if missing:
        sys.exit(f"No such line in the MVG timetable: {', '.join(sorted(missing))}")
    trips, use = {}, collections.defaultdict(collections.Counter)
    for t in rows("trips.txt"):
        if t["route_id"] in routes:
            key = routes[t["route_id"]]["route_short_name"], t["direction_id"]
            trips[t["trip_id"]] = key, t["shape_id"], t["route_id"], t["service_id"]
            use[key][t["shape_id"]] += 1
    shape_of = {k: c.most_common(1)[0][0] for k, c in use.items()}

    # stop_times.txt is huge (all buses): keep only the lines wanted, as small tuples
    times = collections.defaultdict(list)
    with z.open("stop_times.txt") as f:
        r = csv.reader(io.TextIOWrapper(f, "utf-8-sig"))
        head = next(r)
        trip_, seq_, stop_, arr_, dep_ = (head.index(c) for c in ("trip_id", "stop_sequence", "stop_id", "arrival_time", "departure_time"))
        for row in r:
            if row[trip_] in trips:
                times[row[trip_]].append((int(row[seq_]), sys.intern(row[stop_]), secs(row[arr_]), secs(row[dep_])))
    stops = {s["stop_id"]: s for s in rows("stops.txt")}
    for a, b in SWAPPED:
        if a in stops and b in stops:
            for k in ("stop_lat", "stop_lon"):
                stops[a][k], stops[b][k] = stops[b][k], stops[a][k]
    for line, ends in ENDS.items():
        for key in [k for k in use if k[0] == line]:
            shape_of[key] = collections.Counter(trips[t][1] for t, v in times.items() if trips[t][0] == key
                                                and {stops[min(v)[1]]["stop_name"], stops[max(v)[1]]["stop_name"]} == ends).most_common(1)[0][0]
    # Trips in the small hours are filed under the new day; here they belong to the evening before and count beyond 24 h.
    # The last night trams leave after the first day trams, so the limit depends on the line.
    late = set()
    for trip, v in times.items():
        v.sort()
        if v[0][3] < (12 if trips[trip][0][0].startswith("N") else 4) * 3600:
            late.add(trip)
            times[trip] = [(i, stop, arr + 86400, dep + 86400) for i, stop, arr, dep in v]
    named = lambda trip: [stops[i]["stop_name"] for _, i, _, _ in times[trip]]
    runs = running_days(rows)
    names, usual = {t: named(t) for t in times}, {}
    for t in times:
        if trips[t][1] == shape_of[trips[t][0]]:
            usual.setdefault(trips[t][0], names[t])
    for key, all_ in usual.items():
        fewer = [t for t in times if trips[t][0] == key and len(names[t]) < len(all_) and (names[t][0], names[t][-1]) == (all_[0], all_[-1])]
        fewer = [t for t in fewer if (rest := iter(all_)) and all(n in rest for n in names[t])]
        if not fewer:
            continue
        course = collections.Counter(tuple(names[t]) for t in fewer).most_common(1)[0][0]
        fewer = [t for t in fewer if tuple(names[t]) == course]
        service = collections.Counter(trips[t][3] for t in fewer)
        if max(sum(service[s] for s in day) for day in runs.values()) < 20:
            continue             # single trips stay left out
        variant = key[0], key[1] + "b"
        shape_of[variant] = collections.Counter(trips[t][1] for t in fewer).most_common(1)[0][0]
        for t in fewer:
            trips[t] = variant, *trips[t][1:]
        log(f"line {key[0]} direction {key[1]}: variant without {', '.join(n for n in all_ if n not in course)}")
    chosen = set(shape_of.values())
    best = {}
    for trip, v in times.items():
        key, shape, *_ = trips[trip]
        if shape == shape_of[key]:
            rank = abs(v[0][3] - 12 * 3600), trip
            best[key] = min(best.get(key, rank), rank)
    shapes = collections.defaultdict(list)
    for r in rows("shapes.txt"):
        if r["shape_id"] in chosen:
            shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lon"]), float(r["shape_pt_lat"])))
    out = {}
    for (line, d), sid in shape_of.items():
        trip = best[line, d][1]
        route = routes[trips[trip][2]]
        out[line, d] = {
            "color": "#" + (route.get("route_color") or "d8232a"),
            "shape": np.array([TO_UTM.transform(x, y) for _, x, y in sorted(shapes[sid])]),
            "stops": [{"name": stops[i]["stop_name"], "arr": arr, "dep": dep,
                       "xy": TO_UTM.transform(float(stops[i]["stop_lon"]), float(stops[i]["stop_lat"]))}
                      for _, i, arr, dep in times[trip]],
        }
        out[line, d]["headsign"] = out[line, d]["stops"][-1]["name"]

    # all trips along exactly this route, for each kind of day
    for line in {l for l, _ in out}:
        fit = {d: [t for t, (key, *_) in trips.items() if key == (line, d) and names[t] == [s["name"] for s in out[line, d]["stops"]]]
               for l, d in out if l == line}
        service = collections.Counter(trips[t][3] for v in fit.values() for t in v)
        dates = typical_days(runs, service)
        # the morning after each of them; Monday follows Sunday, so that the week closes
        after = dates[1:7] + [dates[0], dates[7] and dates[7] + datetime.timedelta(1)]
        ways, parts = {d: [s["name"] for s in out[line, d]["stops"]] for d in sorted(fit)}, {d: [(t, (0, slice(None), None)) for t in v] for d, v in fit.items()}
        whole = {t for v in fit.values() for t in v}
        for t, (key, *_) in trips.items():
            if key[0] == line and t not in whole:
                for d in ways:                               # the usual way comes before its variant
                    if d[0] == key[1][0] and (part := on_route(names[t], ways[d])):
                        parts[d].append((t, part))
                        break
        for d, v in parts.items():
            out[line, d]["days"] = [sorted(((first, beyond, times[t][cut]) for t, (first, cut, beyond) in v if day and trips[t][3] in runs[next_ if t in late else day]),
                                           key=lambda x: (x[2][0][3], x[0]))
                                    for day, next_ in zip(dates, after)]
        count = lambda k, some: sum(some(len(x[2]) == len(ways[d]) and not x[1]) for d in fit for x in out[line, d]["days"][k])
        log(f"line {line}: week of {dates[0]}, holiday {dates[7]}, trips per day {[count(k, bool) for k in range(8)]}, "
            f"on a part of the route {[count(k, lambda x: not x) for k in range(8)]}")
    return out


def on_route(names, way):
    """The part of a route that a shorter trip serves: (first stop of the route, slice of its stops, where it goes from there).

    Also for trips that come from or go on to places outside the built route, which they join or leave near its end. None if it is on another way."""
    a, b = 0, len(names)
    while b - a > 1 and names[a] == names[a + 1]:            # some begin or end with two platforms of one stop
        a += 1
    while b - a > 1 and names[b - 1] == names[b - 2]:
        b -= 1
    names = names[a:b]
    for i in range(len(way) - len(names) + 1):
        if way[i:i + len(names)] == names:
            return (i, slice(a, b), None) if len(names) > 2 else None
    if names[0] in way:
        i, k = way.index(names[0]), 0
        while k < len(names) and i + k < len(way) and names[k] == way[i + k]:
            k += 1
        if k > 2 and len(names) - k > 2 and i + k >= len(way) - 3:
            return i, slice(a, a + k), names[-1]
    if names[-1] in way:
        j, k = len(way) - 1 - way[::-1].index(names[-1]), 0
        while k < len(names) and k <= j and names[-1 - k] == way[j - k]:
            k += 1
        if k > 2 and len(names) - k > 2 and j - k + 1 <= 3:
            return j - k + 1, slice(b - k, b), None
    return None


def running_days(rows):
    """{date: ids of the services running}"""
    runs, names = collections.defaultdict(set), ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    parse = lambda t: datetime.datetime.strptime(t, "%Y%m%d").date()
    for c in rows("calendar.txt"):
        day, last = parse(c["start_date"]), parse(c["end_date"])
        while day <= last:
            if c[names[day.weekday()]] == "1":
                runs[day].add(c["service_id"])
            day += datetime.timedelta(1)
    for c in rows("calendar_dates.txt"):
        (runs[parse(c["date"])].add if c["exception_type"] == "1" else runs[parse(c["date"])].discard)(c["service_id"])
    return runs


def holidays(year):
    """Public holidays in Munich, without Christmas and New Year, which have timetables of their own."""
    a, b, c = year % 19, year // 100, year % 100
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    l = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m = (a + 11 * h + 22 * l) // 451
    easter = datetime.date(year, (h + l - 7 * m + 114) // 31, (h + l - 7 * m + 114) % 31 + 1)
    return [easter + datetime.timedelta(k) for k in (-2, 1, 39, 50, 60)] + [datetime.date(year, m, d) for m, d in ((1, 6), (5, 1), (8, 15), (10, 3), (11, 1))]


def typical_days(runs, service):
    """Dates standing for Monday to Sunday and a public holiday (None if the timetable has none).

    The timetable changes with building sites and school holidays: take the first of the weeks with most trips."""
    count = lambda day: sum(service[s] for s in runs.get(day, ()))
    off = {h for y in {d.year for d in runs} for h in holidays(y)}
    regular = lambda day: day not in off and (day.month, day.day) != (1, 1) and (day.month != 12 or day.day < 24)
    week = lambda monday: [monday + datetime.timedelta(k) for k in range(7)]
    weeks = [week(d) for d in sorted(runs) if d.weekday() == 0 and all(x in runs and regular(x) for x in week(d))]
    if not weeks:
        sys.exit("The timetable does not contain a full week without holidays")
    best = max(weeks, key=lambda w: (sum(map(count, w)), -w[0].toordinal()))
    free = [d for d in sorted(off) if d in runs]
    return best + [max(free, key=lambda d: (count(d), -d.toordinal())) if free else None]


def timetable(trip, first, n):
    """All departures of a ride for the browser, see Timetable in web/src/timetable.ts; n stops from the first one on."""
    profiles, lists, days = [], [], []
    for day in trip["days"]:
        l = []
        for begin, beyond, t in day:
            a, b = max(begin, first), min(begin + len(t), first + n)
            if b - a < 2:
                continue
            part = t[a - begin:b - begin]
            start = part[0][3]
            profile = [v - start for _, _, arr, dep in part for v in (arr, dep)], a - first, beyond or 0
            if profile not in profiles:
                profiles.append(profile)
            l.append([start, profiles.index(profile)])
        l.sort(key=lambda x: x[0])
        if l not in lists:
            lists.append(l)
        days.append(lists.index(l))
    return {"profiles": [p for p, *_ in profiles], "first": [f for _, f, _ in profiles], "beyond": [b for *_, b in profiles], "lists": lists, "days": days}


# ---------------------------------------------------------------- track path

def stitch(relation):
    """Join the way members of a route relation in order to one line."""
    ways = [[TO_UTM.transform(p["lon"], p["lat"]) for p in m["geometry"]]
            for m in relation["members"] if m["type"] == "way" and not m["role"] and m.get("geometry")]
    pts = []
    for i, w in enumerate(ways):
        if not pts:
            if len(ways) > 1 and min(math.dist(w[0], ways[1][0]), math.dist(w[0], ways[1][-1])) < 1:
                w = w[::-1]
        else:
            if math.dist(w[-1], pts[-1]) < math.dist(w[0], pts[-1]):
                w = w[::-1]
            if math.dist(w[0], pts[-1]) > 1:
                return None      # gap: the relation is not usable as a path
        pts += w if not pts else w[1:]
    return LineString(pts) if len(pts) > 1 else None


def curve(pts, before=None, after=None, step=1.0):
    """Centripetal Catmull-Rom spline through the mapped points.

    before/after are the neighbouring points on the adjoining tracks, so that
    separately mapped pieces of track join without a kink."""
    p = [np.array(q, float) for i, q in enumerate(pts) if i == 0 or math.dist(q, pts[i - 1]) > .05]
    if len(p) < 2:
        return LineString(pts)
    p = [np.array(before, float) if before is not None else 2 * p[0] - p[1], *p, np.array(after, float) if after is not None else 2 * p[-1] - p[-2]]
    out = [p[1]]
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        t0 = 0.0
        t1 = t0 + max(1e-3, math.dist(a, b)) ** .5
        t2 = t1 + math.dist(b, c) ** .5
        t3 = t2 + max(1e-3, math.dist(c, d)) ** .5
        n = max(1, round(math.dist(b, c) / step))
        for t in np.linspace(t1, t2, n + 1)[1:]:
            a1 = a * ((t1 - t) / (t1 - t0)) + b * ((t - t0) / (t1 - t0))
            a2 = b * ((t2 - t) / (t2 - t1)) + c * ((t - t1) / (t2 - t1))
            a3 = c * ((t3 - t) / (t3 - t2)) + d * ((t - t2) / (t3 - t2))
            b1 = a1 * ((t2 - t) / (t2 - t0)) + a2 * ((t - t0) / (t2 - t0))
            b2 = a2 * ((t3 - t) / (t3 - t1)) + a3 * ((t - t1) / (t3 - t1))
            out.append(b1 * ((t2 - t) / (t2 - t1)) + b2 * ((t - t1) / (t2 - t1)))
    return LineString(out)


def curved_tracks(tram):
    """Smooth every mapped tram way, continuing straight ahead at its ends."""
    key = lambda q: (round(q[0], 2), round(q[1], 2))
    near = collections.defaultdict(set)
    for l, _ in tram:
        for a, b in zip(l.coords, l.coords[1:]):
            near[key(a)].add(b)
            near[key(b)].add(a)

    def ahead(end, inner):
        d = np.subtract(end, inner)
        d /= np.linalg.norm(d) or 1
        best = max(((float(np.subtract(q, end) @ d) / (math.dist(q, end) or 1), q) for q in near[key(end)] if key(q) != key(inner)), default=(0, None))
        return best[1] if best[0] > .3 else None
    return [(curve(c := list(l.coords), ahead(c[0], c[1]), ahead(c[-1], c[-2])), t) for l, t in tram]


def gauss(a, sigma, axis=0):
    r = max(1, int(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r, r)
    p = np.pad(a, pad, mode="reflect", reflect_type="odd")
    return sum(w * np.take(p, range(i, i + a.shape[axis]), axis=axis) for i, w in enumerate(k))


def repair(shape, others):
    """Where the timetable shape leaves the rails, take the track of another line that shares both ends of that part.

    Only needed for lines without a route relation in OSM."""
    ways = overpass(f'[out:json][timeout:60];way({CITY})["railway"="tram"];out geom;', "rails")
    rails = unary_union([LineString([TO_UTM.transform(p["lon"], p["lat"]) for p in w["geometry"]]) for w in ways])
    shapely.prepare(rails)
    at = np.arange(0, shape.length, 5)
    probe = shapely.line_interpolate_point(shape, at)
    off = np.flatnonzero(shapely.distance(rails, probe) > 1)
    lines = [l for r in others if (l := stitch(r)) is not None]
    pts, s = [], 0
    for run in np.split(off, np.flatnonzero(np.diff(off) > 10) + 1) if len(off) else []:
        i, j = max(0, run[0] - 2), min(len(at) - 1, run[-1] + 2)
        best = None
        for l in lines:
            a, b = l.project(probe[i]), l.project(probe[j])
            if max(l.distance(probe[i]), l.distance(probe[j])) < 1 and .8 < (b - a) / (at[j] - at[i]) < 1.2:
                part = shapely.ops.substring(l, a, b)
                far = float(shapely.distance(part, probe[i:j + 1]).max())
                if far < 40 and (best is None or far < best[0]):
                    best = far, part
        log(f"  timetable shape is off the rails from {at[i]} to {at[j]} m: {'corrected' if best else 'NOT corrected'}")
        if best:
            pts += [*shapely.ops.substring(shape, s, at[i]).coords, *best[1].coords]
            s = at[j]
    return LineString(pts + list(shapely.ops.substring(shape, s, shape.length).coords))


def make_path(trip, relations, start, end, others):
    """Cut the OSM track that best follows the official shape to the stop range."""
    stops = trip["stops"]
    find = lambda n: next((i for i, s in enumerate(stops) if s["name"].startswith(n)), None)
    a, b = (find(start), find(end)) if start else (0, len(stops) - 1)
    if a is None or b is None:
        sys.exit(f"Stop not found. Stops are: {', '.join(s['name'] for s in stops)}")
    a, b = min(a, b), max(a, b)
    stops = stops[a:b + 1]
    shape = LineString(trip["shape"])
    s0, s1 = shape.project(Point(stops[0]["xy"])), shape.project(Point(stops[-1]["xy"]))
    probe = [shape.interpolate(s) for s in np.arange(s0, s1, 10)]
    best = (1e9, None)
    for r in relations:
        line = stitch(r)
        if line is None or line.project(probe[0]) > line.project(probe[-1]):
            continue
        dev = float(np.mean([line.distance(p) for p in probe]))
        best = min(best, (dev, line), key=lambda t: t[0])
    dev, line = best
    if dev > 3:
        log(f"  no OSM route follows the timetable shape{f' (best {dev:.1f} m)' if line else ''}, using the shape itself")
        line = repair(shape, others)
    else:
        log(f"  OSM track follows the MVG shape, mean deviation {dev:.2f} m")
    line = curve(line.coords)
    pos = [line.project(Point(s["xy"])) for s in stops]
    lo, hi = max(0, pos[0] - RUNOUT), min(line.length, pos[-1] + RUNOUT)
    n = int((hi - lo) // TRACK_STEP)
    xy = np.array([line.interpolate(lo + i * TRACK_STEP).coords[0] for i in range(n + 1)])
    smooth = LineString(xy)
    s = [smooth.project(Point(p["xy"])) for p in stops]
    if any(q <= p for p, q in zip(s, s[1:])):
        sys.exit("Stops are not in order along the track")
    return {"xy": xy, "stops": stops, "s": s}


# ---------------------------------------------------------------- turning loops

LOOP_MAX = 700       # longest way from the last stop to the first one of the opposite direction, m
OVERLAP = 50         # each path also covers this much track before its first stop and after the end, m


class Rails:
    """The tram tracks of the city as a graph, to find the way through a turning loop."""

    def __init__(self):
        key = lambda p: tuple(round(v, 1) for v in TO_UTM.transform(p["lon"], p["lat"]))
        self.next = collections.defaultdict(list)            # node: [(node, against the usual direction)]
        for w in overpass(f'[out:json][timeout:60];way({CITY})["railway"="tram"];out geom;', "rails"):
            p, oneway = [key(q) for q in w["geometry"]], w["tags"].get("oneway")
            for a, b in zip(p, p[1:]):
                if a != b:
                    self.next[a].append((b, oneway == "-1"))
                    self.next[b].append((a, oneway == "yes"))
        self.edges = [(a, b) for a in self.next for b, _ in self.next[a]]
        self.a, b = np.array([e[0] for e in self.edges]), np.array([e[1] for e in self.edges])
        self.length = np.hypot(*(b - self.a).T)
        self.unit = (b - self.a) / self.length[:, None]

    def edge(self, p, heading):
        """The piece of track at a point that leads this way."""
        t = np.clip(((p - self.a) * self.unit).sum(1), 0, self.length)
        d = np.hypot(*(self.a + self.unit * t[:, None] - p).T)
        d[self.unit @ heading < .8] = np.inf
        return self.edges[int(np.argmin(d))] if d.min() < 4 else None

    def way(self, start, end):
        """Nodes between two pieces of track on the shortest way a tram can take: no sharp bends, no reversing."""
        queue, before = [(0, start, None)], {}
        while queue:
            cost, e, prev = heapq.heappop(queue)
            if e in before or cost > 2 * LOOP_MAX:
                continue
            before[e] = prev
            if e == end and prev:
                nodes, e = [], prev
                while e:
                    nodes.append(e[1])
                    e = before[e]
                return nodes[::-1]
            a, b = e
            u = np.subtract(b, a) / math.dist(a, b)
            for c, wrong in self.next[b]:
                step = math.dist(b, c)
                if u @ np.subtract(c, b) / step > .6:
                    heapq.heappush(queue, (cost + step * (5 if wrong else 1), (b, c), e))
        return None


def add_loops(paths):
    """Lead every path on through the turning loop to the first stop of the opposite direction.

    Sets p["turn"], the place along the path where the tram waits for its next trip, if there is a loop to drive through.
    Where a ride already ends at that place, only the track before and after it is added."""
    rails, by = Rails(), {(line, d): p for line, d, _, p in paths}
    line_of = {k: LineString(p["xy"]) for k, p in by.items()}
    stops_of = {k: p["s"] for k, p in by.items()}           # by and paths change below
    at = lambda l, s: np.array(l.interpolate(min(l.length, max(0, s))).coords[0])

    def link(k, o):
        """From the last stop of k to the first of o: (points in between, length), None without a way."""
        a, b, s, t = line_of[k], line_of[o], stops_of[k][-1], stops_of[o][0]
        p, q = at(a, s), at(b, t)
        h, g = p - at(a, s - 6), at(b, t + 6) - q
        h, g = h / np.hypot(*h), g / np.hypot(*g)
        if math.dist(p, q) < 15 and h @ g > .9:
            return ([], max(0.0, float((q - p) @ h)))
        start, end = rails.edge(p, h), rails.edge(q, g)
        nodes = start and end and rails.way(start, end)
        if not nodes:
            return None
        l = curve([p, *(n for n in nodes if math.dist(n, p) > 1 and math.dist(n, q) > 1), q], at(a, s - 6), at(b, t + 6))
        return (list(l.coords)[1:-1], l.length) if l.length < LOOP_MAX else None

    links = {k: link(k, o) for k in by if (o := (k[0], "1" if k[1] == "0" else "0")) in by}
    part = lambda l, a, b: list(shapely.ops.substring(l, max(0, a), min(l.length, b)).coords) if b - a > .1 else []
    for k, p in by.items():
        o = (k[0], "1" if k[1] == "0" else "0")
        s, l = stops_of[k], line_of[k]
        if o not in by:
            continue
        other, sr = line_of[o], stops_of[o]
        # arriving from the opposite direction
        if links[o]:
            pts, length = links[o]
            stop = sr[-1] if pts or length > 1.5 else min(sr[-1], other.project(Point(at(l, s[0]))) - 1)
            before = LineString(part(other, stop - OVERLAP, stop) + pts + [at(l, s[0])])
            before = part(before, before.length - OVERLAP, before.length)[:-1]
        else:
            before = part(l, 0, s[0])[:-1]
        middle = part(l, s[0], s[-1])
        turn = None
        if links[k]:
            pts, length = links[k]
            drive = bool(pts) or length > 1.5
            go = sr[0] if drive else max(sr[0], other.project(Point(at(l, s[-1]))) + 1)
            after = pts + part(other, go, go + OVERLAP)
            turn = length if drive else None
        else:
            after = part(l, s[-1], l.length)[1:]
        lead = LineString(before + middle[:1]).length if before else 0
        full = LineString(before + middle + after)
        n = int(full.length // TRACK_STEP)
        xy = np.array([full.interpolate(i * TRACK_STEP).coords[0] for i in range(n + 1)])
        # the pieces meet within centimetres: take out the kinks
        soft, d = gauss(xy, 1.5), np.arange(n + 1) * TRACK_STEP
        ends = [lead, lead + s[-1] - s[0]] + ([lead + s[-1] - s[0] + turn] if turn else [])
        w = np.clip(2 - np.min([np.abs(d - e) for e in ends], axis=0) / 10, 0, 1)[:, None]
        w[:3] = w[-3:] = 0
        xy = xy * (1 - w) + soft * w
        smooth = LineString(xy)

        def place(v, q):                                     # near v only: a loop can come past a stop again
            piece = shapely.ops.substring(smooth, max(0, v - 8), min(smooth.length, v + 8))
            return max(0, v - 8) + piece.project(Point(q))
        p["turn"] = place(ends[-1], at(other, sr[0])) if turn else None
        p["s"], p["xy"] = [place(lead + v - s[0], at(l, v)) for v in s], xy
        name = p["stops"][-1]["name"]
        log(f"line {k[0]} direction {k[1]}, {name}: " + (f"turns, {turn:.0f} m" if turn else "ends where the next ride starts" if links[k] else "NO turning loop"))


# ---------------------------------------------------------------- terrain

class Terrain:
    """DGM1 heights, blurred slightly and resampled to the grid the client draws."""

    def __init__(self, area, squares):
        """squares: lower left corners of all chunks; only their tiles are loaded."""
        need = sorted({(int((x + dx) // 1000), int((y + dy) // 1000)) for x, y in squares
                       for dx in (-30, CHUNK + 30) for dy in (-30, CHUNK + 30)})
        path = {k: RAW / f"dgm1/{k[0]}_{k[1]}.tif" for k in need}
        with cf.ThreadPoolExecutor(4) as ex:
            list(ex.map(lambda k: download(f"{BAYERN}/dgm/dgm1/{k[0]}_{k[1]}.tif", path[k]), need))
        self.x0, self.y0 = int(area[0] // 1000) * 1000, int(area[1] // 1000) * 1000
        nx, ny = (math.ceil((area[2] - self.x0) / 1000) * 1000 / GRID, math.ceil((area[3] - self.y0) / 1000) * 1000 / GRID)
        self.g = np.full((int(ny) + 1, int(nx) + 1), np.nan)
        m, n = 10, int(1000 / GRID)                 # margin in m, grid points per tile
        read = functools.lru_cache(maxsize=40)(lambda k: tifffile.imread(path[k])[::-1].astype(np.float32))
        for x, y in need:
            t = np.pad(read((x, y)), m, mode="edge")
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if (dx or dy) and (x + dx, y + dy) in path:
                        to = lambda d: slice(0, m) if d < 0 else slice(m, m + 1000) if d == 0 else slice(m + 1000, None)
                        fro = lambda d: slice(1000 - m, None) if d < 0 else slice(None) if d == 0 else slice(0, m)
                        t[to(dy), to(dx)] = read((x + dx, y + dy))[fro(dy), fro(dx)]
            if t.min() < 0:
                sys.exit(f"Terrain tile {x}_{y} contains no-data values")
            t = gauss(gauss(t, 1.5, 0), 1.5, 1)
            i, j = round((x * 1000 - self.x0) / GRID), round((y * 1000 - self.y0) / GRID)
            w = np.arange(n + 1) * GRID - .5 + m
            part = self.g[j:j + n + 1, i:i + n + 1]
            part[:] = self._bil(t, w, w[:, None])[:part.shape[0], :part.shape[1]]

    @staticmethod
    def _bil(m, x, y):
        x, y = np.clip(x, 0, m.shape[1] - 1.001), np.clip(y, 0, m.shape[0] - 1.001)
        i, j = np.floor(x).astype(int), np.floor(y).astype(int)
        u, v = x - i, y - j
        return (m[j, i] * (1 - u) + m[j, i + 1] * u) * (1 - v) + (m[j + 1, i] * (1 - u) + m[j + 1, i + 1] * u) * v

    def h(self, x, y):
        return self._bil(self.g, (np.asarray(x) - self.x0) / GRID, (np.asarray(y) - self.y0) / GRID)

    def block(self, x, y):
        i, j, n = round((x - self.x0) / GRID), round((y - self.y0) / GRID), int(CHUNK / GRID) + 1
        return self.g[j:j + n, i:i + n]


# ---------------------------------------------------------------- OpenStreetMap

ROAD_WIDTH = dict(motorway=12, trunk=12, primary=11, secondary=9, tertiary=8, residential=6, unclassified=6, living_street=5.5,
                  service=3.5, pedestrian=5, footway=2.2, path=1.8, cycleway=2, steps=2.2, track=2.5, bridleway=2)
# streets that get name signs
NAMED = {"trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "pedestrian"}
# roads with traffic lights for cars
DRIVE = NAMED - {"pedestrian"} | {"motorway", "service"}
# paint order; the client has one colour per name
KINDS = ["pavement", "sand", "grass", "wood", "garden", "pitch", "water", "railbed", "plaza", "sidewalk", "kerb", "path", "road", "cycleway", "dashes", "marking",
         "platform", "track", "grasstrack"]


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
    return sort_osm(found.values(), dug)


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


# ---------------------------------------------------------------- bus lanes

# OSM draws a road as one line along its middle, with the number of lanes at best. From that the lane of a bus is guessed: the
# rightmost one, the leftmost of its own direction before a left turn. Corners get the radius a bus can drive.

BUS_FRONT = 9.0      # from the middle to the front of the bus (BUS_LENGTH / 2 in web/src/traffic.ts), m
SOLO_FRONT = 6.0
MINI_FRONT = 4.0
BUS_RADIUS = 9.5     # tightest bend, m
MINI_RADIUS = 6.5
LANE = 3.5           # widest lane, m; what is left of a wider road is taken for parked cars


def number(t, key):
    try:
        return int(t[key])
    except (KeyError, ValueError):
        return 0


def lanes_of(t):
    """(lanes in all, their width, those along the way, those against it)"""
    if "highway" not in t:                                   # a tram track that buses use too
        t = {"highway": "busway", "oneway": "yes"}
    w = road_width(t) or 3.5
    one = t.get("oneway") in ("yes", "-1") or t.get("junction") == "roundabout"
    if t.get("highway") in ("service", "busway") and not one:
        w = max(w, 6.5)
    n = number(t, "lanes") or (max(1, round(w / LANE)) if one else 2)
    if one:
        fore = 0 if t.get("oneway") == "-1" else n
    else:
        n = max(2, n)
        back = number(t, "lanes:backward")
        fore = min(n - 1, number(t, "lanes:forward") or (n - back if 0 < back < n else n // 2))
    return n, min(LANE, w / n), fore, n - fore


def bus_path(trip, line, variant=False):
    """Like make_path(), but in the lane of a bus. Also returns which points are on bridges, and the tunnels."""
    refs = "|".join(BUS_LINES)
    elements = overpass(f'[out:json][timeout:90];relation({CITY})["route"="bus"]["ref"~"^({refs})$"]["operator"~"Münchner Verkehrsgesellschaft"];'
                        'out geom;way(r);out tags;', "buses")
    tags = {e["id"]: e.get("tags", {}) for e in elements if e["type"] == "way"}
    routes = [l for r in elements if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None]
    shape, best = on_roads(with_ends(LineString(trip["shape"]), trip["stops"], routes, line), routes), (1e9, None)
    probe = [shape.interpolate(s) for s in np.arange(0, shape.length, 10)]
    for r in elements:
        if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None and l.project(probe[0]) < l.project(probe[-1]):
            off = [l.distance(p) for p in probe]
            if max(off) < 60 and abs(l.length / shape.length - 1) < .03:         # neither detours nor loops missing
                best = min(best, (float(np.mean(off)), r), key=lambda t: t[0])
    # MVG's shape sometimes makes a detour that the running times know nothing of: then take the usual route past all stops
    at = [2.0 * i for i in along(np.array([shape.interpolate(v).coords[0] for v in np.arange(0, shape.length, 2)]), [p["xy"] for p in trip["stops"]], 5)]
    fast = [i for i, (a, b, p, q) in enumerate(zip(at, at[1:], trip["stops"], trip["stops"][1:])) if (b - a) / max(60, q["arr"] - p["dep"]) > 75 / 3.6]
    # nor does a bus turn on the spot and drive back the same way
    dense = np.array([shape.interpolate(v).coords[0] for v in np.arange(0, shape.length, 2)])
    back = np.hypot(*(dense[60:] - dense[:-60]).T).min(initial=9) < 3 and not variant
    if fast or back:
        for r in elements:
            if r["type"] == "relation" and r["tags"]["ref"] == line and (l := stitch(r)) is not None and l.length < shape.length:
                off = [l.distance(Point(p["xy"])) for p in trip["stops"]]
                if max(off) < 50 and l.project(Point(trip["stops"][0]["xy"])) < l.project(Point(trip["stops"][-1]["xy"])):
                    if variant:                         # OSM only knows the usual way: take no more of it than needed
                        i, j = max(0, fast[0] - 1), min(len(at) - 1, fast[-1] + 2)      # the stop there can lie on the detour
                        a, b = (l.project(Point(trip["stops"][k]["xy"])) for k in (i, j))
                        length, shape = shape.length, LineString([*substring(shape, 0, at[i]).coords, *substring(l, a, b).coords, *substring(shape, at[j], shape.length).coords])
                        log(f"  the MVG shape is too long from {trip['stops'][i]['name']} to {trip['stops'][j]['name']}: {length:.0f} m cut to {shape.length:.0f} m")
                        best = 1e9, None
                        break
                    best = min(best, (0.0, r), key=lambda t: t[0])
                    log(f"  the MVG shape makes a detour, using the OSM route of {l.length:.0f} instead of {shape.length:.0f} m")
        if best[0] > 1e8 and fast and not variant:       # OSM does not know the line either: take the way of another line there
            i, j = max(0, fast[0] - 1), min(len(at) - 1, fast[-1] + 2)
            ways = []
            for r in elements:
                if r["type"] == "relation" and (l := stitch(r)) is not None:
                    a, b = (l.project(Point(trip["stops"][k]["xy"])) for k in (i, j))
                    if a < b and all(substring(l, a, b).distance(Point(p["xy"])) < 30 for p in trip["stops"][i:j + 1]):
                        ways.append((b - a, r["tags"]["ref"], substring(l, a, b)))
            if ways:
                length, ref, piece = min(ways, key=lambda w: w[0])
                log(f"  the MVG shape makes a detour from {trip['stops'][i]['name']} to {trip['stops'][j]['name']}: {at[j] - at[i]:.0f} m, {length:.0f} m by the way of line {ref}")
                shape = LineString([*substring(shape, 0, at[i]).coords, *piece.coords, *substring(shape, at[j], shape.length).coords])
    legs = []                                                # (points, tags, along the way)
    if best[0] < 5:
        parts = [m for m in best[1]["members"] if m["type"] == "way" and not m["role"] and m.get("geometry")]
        ends = [[TO_UTM.transform(p["lon"], p["lat"]) for p in m["geometry"]] for m in parts]
        last = None
        for i, (m, pts) in enumerate(zip(parts, ends)):
            ahead = i + 1 < len(ends) and min(math.dist(pts[0], q) for q in (ends[i + 1][0], ends[i + 1][-1])) < 1
            forward = not (ahead if last is None else math.dist(pts[-1], last) < math.dist(pts[0], last))
            legs.append((pts if forward else pts[::-1], tags.get(m["ref"], {}), forward))
            last = legs[-1][0][-1]
        log(f"  OSM roads follow the MVG shape, mean deviation {best[0]:.2f} m")
    else:
        legs = match_roads(shape, line)

    # middle of the road: points every metre with the direction there, and the choice of lanes
    mid, way, tunnels = [], [], []
    for pts, t, forward in legs:
        n, w, fore, back = lanes_of(t)
        mine, half = max(1, fore if forward else back), n * w / 2
        info = half - w / 2, half - mine * w + w / 2, t.get("bridge", "no") != "no"
        if t.get("tunnel") == "yes":
            tunnels.append(LineString(pts))
        for a, b in zip(pts, pts[1:]):
            d, k = math.dist(a, b), max(1, round(math.dist(a, b)))
            for j in range(k if d > .01 else 0):
                f = (j + .5) / k
                mid.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, (b[0] - a[0]) / d, (b[1] - a[1]) / d, d / k))
                way.append(info)
    mid, way = np.array(mid), np.array(way, float)
    s, n = np.cumsum(mid[:, 4]) - mid[:, 4] / 2, len(mid)
    stops = trip["stops"]
    at = [s[i] for i in along(mid[:, :2], [p["xy"] for p in stops], 40)]

    # lane, as a distance to the right of the middle; time to change it is needed before left turns and behind stops
    want = way[:, 0].copy()
    angle = np.arctan2(mid[:, 3], mid[:, 2])
    bend = lambda i: (angle[min(n - 1, i + 14)] - angle[max(0, i - 14)] + math.pi) % (2 * math.pi) - math.pi
    turns = np.array([bend(i) for i in range(n)])
    for run in np.split(np.flatnonzero(turns > .9), np.flatnonzero(np.diff(np.flatnonzero(turns > .9)) > 1) + 1):
        if len(run):
            corner = run[len(run) // 2]
            a = max([s[corner] - 50] + [q + 22 for q in at if q < s[corner] + 5])
            before = (s >= a) & (s < s[corner])
            want[before] = way[before, 1]
    offset = gauss(want, 7)
    xy = mid[:, :2] + np.column_stack([mid[:, 3], -mid[:, 2]]) * offset[:, None]
    xy = drivable(xy, MINI_RADIUS if line in MINI else BUS_RADIUS)
    full = LineString(xy)
    k = int(full.length // TRACK_STEP)
    xy = np.array([full.interpolate(i * TRACK_STEP).coords[0] for i in range(k + 1)])
    line = LineString(xy)
    fine = np.array([line.interpolate(d).coords[0] for d in np.arange(0, line.length, .5)])
    pos = [float(i) / 2 for i in along(fine, [p["xy"] for p in stops], 80)]
    # the bus stands behind the start of its path and before the end of it with its whole length
    pos[0], pos[-1] = max(pos[0], 0.1), min(pos[-1], line.length - .1)
    if any(q - p < 20 for p, q in zip(pos, pos[1:])):
        sys.exit(f"stops of bus to {trip['headsign']} are not in order along the road: {[round(p) for p in pos]}")
    over = [Point(p[:2]) for p, i in zip(mid, way) if i[2]]
    decks = unary_union(over).buffer(45)
    shapely.prepare(decks)
    off = [math.dist(line.interpolate(v).coords[0], p["xy"]) for v, p in zip(pos, stops)]
    log(f"  lane found, stops at most {max(off):.0f} m from it, tightest bend {1 / max(1e-6, curvature(xy, 2).max()):.1f} m")
    return {"xy": xy, "stops": stops, "s": pos, "turn": None, "bus": True, "on": shapely.distance(unary_union(over), shapely.points(xy)) < 9 if over else np.zeros(len(xy), bool), "bridge": shapely.contains_xy(decks, xy[:, 0], xy[:, 1]),
            "below": shapely.distance(unary_union(tunnels), shapely.points(xy)) < 12 if tunnels else np.zeros(len(xy), bool), "tunnels": tunnels}


def bus_lane(args):
    """bus_path() for a worker process; its messages come out together."""
    trip, line, d = args
    text = io.StringIO()
    with contextlib.redirect_stdout(text):
        path = bus_path(trip, line, d.endswith("b"))
    print(f"line {line} direction {d} to {trip['headsign']}\n{text.getvalue()}", end="", flush=True)
    return path


def with_ends(shape, stops, routes, line):
    """MVG's shape sometimes stops short of the first or last stop: add what is missing from an OSM route of the line."""
    for i in (0, -1):
        end, stop = Point(shape.coords[i]), Point(stops[i]["xy"])
        if shape.distance(stop) < 100:
            continue
        find = lambda routes: [(b - a, l, a, b) for l in routes if l.distance(end) < 15 and l.distance(stop) < 30
                for a, b in [sorted((l.project(end), l.project(stop)))] if (l.project(stop) > l.project(end)) == (i == -1) and b - a < 1500]
        more = find(routes)
        if not more:                                         # routes of other companies (X80)
            y, x = TO_GEO.transform(*stops[i]["xy"])[::-1]
            more = find([l for r in overpass(f'[out:json][timeout:60];relation(around:60,{y:.5f},{x:.5f})["route"="bus"]["ref"="{line}"];out geom;', f"end{line}")
                         if (l := stitch(r)) is not None])
        if not more:
            log(f"  the MVG shape ends {end.distance(stop):.0f} m from {stops[i]['name']}, and OSM does not know the way")
            continue
        _, l, a, b = min(more, key=lambda m: m[0])
        extra = list(substring(l, a, b).coords)
        shape = LineString([*shape.coords, *extra[1:]] if i else [*extra[:-1], *shape.coords])
        log(f"  the MVG shape lacks {b - a:.0f} m at {stops[i]['name']}, taken from OSM")
    return shape


def on_roads(shape, routes):
    """Where MVG does not know the road, its shape is a straight line across country (132, 159): there take the way of the line in OSM."""
    p = np.array(shape.coords)
    for i in np.flatnonzero(np.hypot(*np.diff(p, axis=0).T) > 400)[::-1]:       # from the end, so that the numbers before stay right
        ways = []
        for l in routes:
            near = shapely.dwithin(l, shapely.points(p), 5)
            a, b = np.flatnonzero(near[:i + 1]), np.flatnonzero(near[i + 1:])
            if len(a) and len(b):
                a, b = a[-1], i + 1 + b[0]
                u, v = l.project(Point(p[a])), l.project(Point(p[b]))
                direct = LineString(p[a:b + 1]).length
                if direct < 1.02 * (v - u) and v - u < 2.5 * direct and max(l.distance(Point(q)) for q in p[a:b + 1]) < 60:
                    ways.append((v - u, a, b, l, u))
        if ways:
            length, a, b, l, u = min(ways, key=lambda w: w[0])
            log(f"  the MVG shape goes {math.dist(p[i], p[i + 1]):.0f} m across country, {length:.0f} m by the way of the line in OSM")
            p = np.concatenate([p[:a], np.array(substring(l, u, u + length).coords), p[b + 1:]])
    return LineString(p)


def match_roads(shape, line):
    """For routes that OSM does not know: the MVG shape itself, cut into pieces, each with the tags of the road below it."""
    p = [TO_GEO.transform(*c) for c in shape.simplify(5).coords]
    ways = []
    for i in range(0, len(p) - 1, 60):                       # long lists of points are too much for one query
        spots = ",".join(f"{y:.5f},{x:.5f}" for x, y in p[i:i + 61])
        ways += overpass(f'[out:json][timeout:60];way(around:12,{spots})["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|'
                         'unclassified|living_street|service|busway|pedestrian)(_link)?$"];out geom;', f"roads{line}")
    lines = [LineString([TO_UTM.transform(q["lon"], q["lat"]) for q in w["geometry"]]) for w in ways]
    tree, legs, found, last = STRtree(lines), [], 0, None
    at = np.append(np.arange(0, shape.length, 4), shape.length)
    xy = [shape.interpolate(v).coords[0] for v in at]
    for a, b in zip(xy, xy[1:]):
        if math.dist(a, b) < .01:
            continue
        m, u = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), np.subtract(b, a) / math.dist(a, b)
        best = None
        for i in tree.query(m, predicate="dwithin", distance=6):
            s = lines[i].project(m)
            v = np.subtract(lines[i].interpolate(s + 1).coords[0], lines[i].interpolate(max(0, s - 1)).coords[0])
            c = float(u @ v) / (np.hypot(*v) or 1)
            cost = lines[i].distance(m) + 6 * (1 - abs(c)) + (.5 if last is not None and i != last[0] else 0)
            if abs(c) > .7 and (best is None or cost < best[0]):
                best = cost, i, c > 0
        found += best is not None
        last = best[1:] if best else last or (0, True)
        if legs and legs[-1][3] == last:
            legs[-1][0].append(b)
        else:
            legs.append(([a, b], ways[last[0]]["tags"], last[1], last))
    log(f"  no OSM route: MVG shape matched to roads, {100 * found / (len(xy) - 1):.0f} % found")
    return [l[:3] for l in legs]


def along(line, points, gap):
    """For points in the order of a line that may pass a place twice: index of the nearest place on the line for each.

    Two of them are at least `gap` points apart."""
    d = np.array([np.hypot(*(line - p).T) for p in points])
    cost, back = d[0] ** 2, []
    for row in d[1:]:
        low = np.minimum.accumulate(cost)
        first = np.where(cost == low, np.arange(len(cost)), 0)
        back.append(np.concatenate([np.zeros(gap, int), np.maximum.accumulate(first)[:-gap]]))
        cost = np.concatenate([np.full(gap, 1e12), low[:-gap]]) + row ** 2
    out = [int(cost.argmin())]
    for b in back[::-1]:
        out.append(int(b[out[-1]]))
    return out[::-1]


def curvature(xy, k):
    """1 / radius at each point, from the points k before and behind."""
    p = np.pad(xy, ((k, k), (0, 0)), mode="edge")
    a, b, c = p[:-2 * k], xy, p[2 * k:]
    area = np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0])
    out = 2 * area / np.maximum(1e-3, np.hypot(*(b - a).T) * np.hypot(*(c - b).T) * np.hypot(*(c - a).T))
    out[:k] = out[-k:] = 0
    return out


def drivable(xy, radius=BUS_RADIUS):
    """Take out the loops an inner lane makes at corners, then widen bends until a bus gets round."""
    a, d = xy[:-1], np.diff(xy, axis=0)
    jump = np.zeros(len(xy), int)                            # piece i crosses the piece this many further on
    cross = lambda p, q: p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]
    for k in range(2, 26):
        p, q, w = d[:-k], d[k:], a[k:] - a[:-k]
        den = cross(p, q)
        with np.errstate(divide="ignore", invalid="ignore"):
            t, u = cross(w, q) / den, cross(w, p) / den
        jump[:len(p)][(t >= 0) & (t <= 1) & (u >= 0) & (u <= 1)] = k
    i, keep = 0, []
    while i < len(xy):
        keep.append(xy[i])
        i += jump[i] + 1
    line = LineString(keep)
    xy = np.array([line.interpolate(d).coords[0] for d in np.arange(0, line.length, 1)])
    start = xy.copy()
    for _ in range(1500):
        tight = curvature(xy, 3) > 1 / radius
        tight &= np.hypot(*(xy - start).T) < 6          # where there is no room, a tighter bend has to do
        if not tight.any():
            break
        soft = np.convolve(tight, np.ones(5), "same") > 0
        soft[:2] = soft[-2:] = False
        mean = xy.copy()
        mean[1:-1] = (xy[:-2] + 2 * xy[1:-1] + xy[2:]) / 4
        xy[soft] = mean[soft]
    return gauss(xy, 1.5)


def widened(paths, r, exact=.05):
    """The area within r of any of the paths. One by one: buffering all of them at once takes many minutes, as they nearly coincide."""
    return unary_union([LineString(p).simplify(exact).buffer(r) for p in paths])


def road_marks(osm, paths, cars):
    """Kerbs, lane lines and stop lines of the roads near a bus line, and the asphalt a bus needs: [(kind, width, line)]"""
    near, out = prep(widened(paths, 120, 5)), []
    arms = collections.defaultdict(list)
    for pts, width, _ in osm["drive"]:
        if width > 4:
            for i, p in enumerate(pts):
                arms[p] += [width] * ((i > 0) + (i < len(pts) - 1))
    junctions = [Point(p).buffer(max(w) / 2 + 3) for p, w in arms.items() if len(w) > 2 and near.contains(Point(p))]
    tree = STRtree(junctions)
    for l, t in osm["lanes"]:
        if not near.intersects(l):
            continue
        out.append(("kerb", road_width(t) + .5, l))
        n, w, fore, back = lanes_of(t)
        if t["highway"].replace("_link", "") not in ("primary", "secondary", "tertiary", "trunk") or l.length < 3:
            continue
        cut = unary_union([junctions[i] for i in tree.query(l.buffer(n * w / 2))])
        for i in range(1, n):
            # lanes along the way are on its right; negative distances are to the right
            d = i * w - n * w / 2
            piece = l.offset_curve(d) if abs(d) > .05 else l
            middle = bool(fore and back) and i == fore
            out += [("marking" if middle and n > 3 else "dashes", .2, p) for g in [piece.difference(cut)]
                    for p in getattr(g, "geoms", [g]) if p.geom_type == "LineString" and p.length > 3]
    for x, y, deg, half, one in cars:
        if near.contains(Point(x, y)):
            d = math.radians(deg)
            a, b = -half + .3 if one else .2, half - .3
            out.append(("marking", .4, LineString([(x + math.sin(d) * o, y - math.cos(d) * o) for o in (a, b)])))
    done = Polygon()                                         # many lines share a lane
    for path in paths:
        l = LineString(path).simplify(.05)
        new = l.difference(done)
        done = done.union(l.buffer(.4))
        for part in getattr(new, "geoms", [new]):
            if part.length > 1:
                out += [("kerb", 4.1, part), ("road", 3.6, part)]
    return out


# ---------------------------------------------------------------- bridges

class Bridges:
    """Everything where the ground is not simply the terrain model.

    decks   surfaces drawn above the terrain: bridges, and the lids over underpasses
    floors  strips below bridges and in underpasses where the terrain is replaced
    Both are (polygon, axes); an axis is a line with the heights at its two ends."""

    def __init__(self, osm, structures, terrain, buses=()):
        self.terrain = terrain
        self.decks, self.carries, self.lids, floors = [], [], {}, []
        self.tracks = unary_union([l for l, _ in osm["tram"]])
        self._fill_holes([l for l, _ in osm["tram"]])
        for p in buses:              # trenches of pedestrian underpasses across the whole road
            h = terrain.h(p["xy"][:, 0], p["xy"][:, 1])
            k = int(12 / TRACK_STEP)
            view = lambda a, g, pad: g(np.lib.stride_tricks.sliding_window_view(np.pad(a, k, constant_values=pad), 2 * k + 1), axis=1)
            hole = view(view(h, np.max, -np.inf), np.min, np.inf) - h
            deep = np.flatnonzero((hole > .4) & (hole < 3) & ~p["bridge"])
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
        for (x, y), on, low in zip(p["xy"], p["bridge"], p["below"]):
            if on and (d := self.road(x, y)) is not None or not low and (d := self.lid(x, y)) is not None:
                out.append((d, True))
                continue
            z, d = float(self.terrain.h(x, y)), self.at(x, y)
            deck = d is not None and 0 < d - z < 3.5         # beside a tram on its deck above a trench, the bus uses that deck too
            out.append((d if deck else z, deck))
        return np.array([h for h, _ in out]), np.array([f for _, f in out], bool)

    def _ease(self, p, h, fixed, foreign, points, level, tree):
        """Where ground meets a bridge, a lid or a dug-out road too steeply, spread the difference over the ground before it.

        h, fixed: from drive(); points, level: where all buses drive; other roads at another height are left alone. Returns what was changed."""
        out = []
        steep = np.flatnonzero(np.abs(np.gradient(gauss(h, 2.0), TRACK_STEP)) > .08)
        for run in np.split(steep, np.flatnonzero(np.diff(steep) > 40) + 1) if len(steep) else []:
            i, j = max(0, run[0] - 40), min(len(h), run[-1] + 41)
            a, f, n = h[i:j], fixed[i:j], np.arange(j - i)
            if not np.isfinite(a).all():
                continue
            near = np.lib.stride_tricks.sliding_window_view
            full = near(np.pad(near(np.pad(a, 4, mode="edge"), 9).max(1), 4, mode="edge"), 9).min(1)
            old, a = a, np.where(f | (full - a < .3), a, full)                 # first fill what is only a narrow gap, such as a canal
            far = np.abs(np.subtract.outer(n, n)) * .065 * TRACK_STEP
            new = ((a[None] - far).max(1) + (a[None] + far).min(1)) / 2
            if f.any():
                low, high = (a[f][None] - far[:, f]).max(1), (a[f][None] + far[:, f]).min(1)
                new = np.where(low > high, (low + high) / 2, np.clip(new, low, high))
            change = np.flatnonzero((np.abs(new - old) > .03) & ~f)
            for part in np.split(change, np.flatnonzero(np.diff(change) > 3) + 1) if len(change) else []:
                k, m = max(0, part[0] - 1), min(len(n) - 1, part[-1] + 1)
                piece = LineString(p["xy"][i + k:i + m + 1])
                area = piece.buffer(6)
                area = area.difference(unary_union([self.decks[q][0] for q in self.tree.query(area)] if self.tree else []))
                wish = lambda q: float(np.interp(piece.project(q) / TRACK_STEP, np.arange(m - k + 1), new[k:m + 1]))
                other = [points[q].buffer(5) for q in tree.query(area, predicate="dwithin", distance=5) if foreign(q) and abs(level[q] - wish(points[q])) > 2]
                area = area.difference(unary_union(other))
                if area.is_empty:
                    continue
                self._reshape(area, lambda x, y, old: wish(Point(x, y)))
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
                        t.g[b, a] = max(t.g[b, a], full[k])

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
            if np.abs(np.diff(new)).max() > .07 * TRACK_STEP:
                far = np.abs(np.subtract.outer(np.arange(len(new)), np.arange(len(new)))) * .07 * TRACK_STEP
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
                axis = self._axis(line)
                if not axis or any(d.intersects(line) for i, (d, _) in enumerate(self.decks) if self.carries[i]):
                    log(f"  bus bridge left as it is at {xy[len(xy) // 2].round()}")
                    continue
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

    def _axis(self, l, up=True, lanes=()):
        """Extend a line at both ends to where the ground is even: (line, start height, end height).

        up: look for the ground a bridge rests on, otherwise for that of a road below.
        lanes: paths of buses; a road below may be found only along one of them, where it bends just outside the tunnel."""
        def firm(p, q):
            d = (p - q) / (np.linalg.norm(p - q) or 1)
            best, height = search([p + d * k for k in range(41)])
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
                if (h[k] - h[best] if up else h[best] - h[k]) > 1:
                    best = k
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


# ---------------------------------------------------------------- buildings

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


def cut(corners, looks, limit=120):
    """Halve triangles at their longest edge until no edge exceeds limit metres."""
    todo = list(zip(corners, looks))
    while todo:
        c, k = todo.pop()
        e = [np.linalg.norm(c[i] - c[(i + 1) % 3]) for i in range(3)]
        i = int(np.argmax(e))
        if e[i] <= limit:
            yield c, k
            continue
        j, o = (i + 1) % 3, (i + 2) % 3
        mid, tone = (c[i] + c[j]) / 2, k[i]
        todo += [(np.array([c[i], mid, c[o]]), np.array([k[i], tone, k[o]])), (np.array([mid, c[j], c[o]]), np.array([tone, k[j], k[o]]))]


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


def read_buildings(args):
    """Return {chunk: [(vertices, triangles, attributes)]} for one LoD2 tile.

    Bridges are also part of LoD2, as solid blocks with the road running through
    them. Those are left out where we have a deck; those across the rails become a
    slab. Any other building across the rails is opened up to CLEARANCE above them."""
    path, wanted, ox, oy, decks, tracks, rail_points = args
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
        if not big:
            keep, where = np.unique(tri, return_inverse=True)
            out[home(v)].append((v[keep], where.reshape(-1, 3), a[keep]))
            continue
        pieces = collections.defaultdict(list)       # huge structures (station roofs) are cut up
        for corners, look in cut(v[tri], a[tri]):
            pieces[home(corners)].append((corners, look))
        for key, l in pieces.items():
            if key in wanted:
                out[key].append((np.concatenate([c for c, _ in l]), np.arange(3 * len(l)).reshape(-1, 3), np.concatenate([k for _, k in l])))
    return dict(out)


# ---------------------------------------------------------------- street name signs

SIGN_REACH = 60      # crossings this close to a tram line get a sign, m


def crossings(named, lines):
    """Places where streets of different names meet: [(centre, {names})]."""
    at = collections.defaultdict(set)
    for l, name, _ in named:
        for p in l.coords:
            at[p].add(name)
    shapely.prepare(lines)
    found = []
    for p, names in sorted(at.items()):
        if len(names) < 2 or not lines.dwithin(Point(p), SIGN_REACH):
            continue
        for c in found:                              # streets with two carriageways meet several times
            if math.dist(c[0], p) < 30:
                c[1].update(names)
                break
        else:
            found.append((p, set(names)))
    return found


def nearby(args):
    """From one building tile: the outlines near the crossings, and (outline, corners of its walls) of the houses near the shops."""
    path, crossings_, reach, places, reach2 = args
    all_ = [(base, v, kind) for _, code, base, v, _, kind in parse_tile(path) if not code.startswith("53001")]
    if not all_:
        return [], []
    near = lambda points, reach: np.unique(STRtree(shapely.points(points)).query([b for b, _, _ in all_], predicate="dwithin", distance=reach)[0])
    return ([all_[i][0] for i in near(crossings_, reach)],
            [(all_[i][0], all_[i][1][all_[i][2] == 0]) for i in near(places, reach2) if not all_[i][0].is_empty])


def street_signs(osm, found, walls, trees, decks, lanes):
    """Choose a corner for each sign: [(x, y, [(name, direction of the street in degrees)])].

    OSM does not say where signs stand. The post goes next to the kerbs of the streets it names, clear of
    roads, rails, buildings and trees."""
    blocked = [(l, w / 2 + .5) for k, w, l in osm["lines"] if k in ("road", "cycleway")] + [(l, 2.4) for l, _ in osm["tram"]] + [(l, 2.4) for l in getattr(lanes, "geoms", [lanes]) if not l.is_empty]
    blocked += [(g, .4) for g in walls] + [(g, 1) for k, g in osm["areas"] if k == "water"] + [(g, 1) for g in decks]
    tree, keep = STRtree([g for g, _ in blocked]), np.array([d for _, d in blocked])
    shapes, streets = np.array([g for g, _ in blocked]), STRtree([l for l, _, _ in osm["named"]])
    shapely.prepare(shapes)
    trunks = STRtree(shapely.points(trees))
    angle, radius = np.meshgrid(np.radians(np.arange(0, 360, 10)), np.arange(3, 31))
    out = []
    for (x, y), names in found:
        spots = shapely.points(x + (radius * np.cos(angle)).ravel(), y + (radius * np.sin(angle)).ravel())
        for i in tree.query(Point(x, y), predicate="dwithin", distance=33 + keep.max()):
            spots = spots[~shapely.dwithin(shapes[i], spots, keep[i])]
        if not len(spots):
            continue
        close = [osm["named"][i] for i in streets.query(Point(x, y).buffer(45)) if osm["named"][i][1] in names]
        kerb = {n: np.min([shapely.distance(l, spots) - w / 2 for l, m, w in close if m == n], axis=0) for n in sorted(names)}
        cost = sum(np.minimum(k, 15) for k in kerb.values()) + .05 * shapely.distance(Point(x, y), spots)
        cost[np.unique(trunks.query(spots, predicate="dwithin", distance=1.5)[0])] += 4
        i = int(cost.argmin())
        plates = []
        for n in sorted(sorted(names), key=lambda n: kerb[n][i])[:4]:        # the same order in every build
            if kerb[n][i] < 9:
                l = min((l for l, m, _ in close if m == n), key=lambda l: l.distance(spots[i]))
                s = l.project(spots[i])
                (ax, ay), (bx, by) = (l.interpolate(max(0, min(l.length, s + d))).coords[0] for d in (-3, 3))
                plates.append((n, round(math.degrees(math.atan2(by - ay, bx - ax))) % 180))
        if len(plates) > 1:
            out.append((spots[i].x, spots[i].y, plates))
    return out


# ---------------------------------------------------------------- shop names

SHOP_REACH = 70      # facades this close to a tram line get names, m
SHOP_HIGH = .95      # height of a name board, m; larger than real ones, to be read across the street
# what is shown, and as which kind (colour in web/src/shopsigns.ts). Offices and surgeries are left out: too many, of
# little use for orientation, and often the names of private persons.
SHOP_KINDS = {"shop": 0, "craft": 0,
              **dict.fromkeys("restaurant fast_food cafe bar pub biergarten ice_cream food_court nightclub".split(), 1),
              **dict.fromkeys("pharmacy hospital clinic".split(), 2),
              **dict.fromkeys("hotel hostel guest_house museum gallery cinema theatre arts_centre concert_hall".split(), 3),
              **dict.fromkeys("bank post_office library school university college kindergarten townhall courthouse police fire_station "
                              "place_of_worship community_centre marketplace fitness_centre sports_centre".split(), 4)}
LANDMARKS = set("hospital museum theatre cinema concert_hall library school university college townhall courthouse police fire_station "
                "place_of_worship hotel department_store mall".split())
GLYPHS = Path(__file__).resolve().parent.parent / "web/src/signfont.json"


def shops():
    """Named shops, restaurants and the like at street level: [(point, name, kind, landmark)]."""
    q = f"""[out:json][timeout:100][bbox:{CITY}];(nwr["name"]["shop"];nwr["name"]["craft"];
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


# ---------------------------------------------------------------- traffic lights

TRAM_FRONT = 16.7    # from the middle to the front of the tram (TRAM_LENGTH / 2 in web/src/tram.ts), m


def signal_nodes():
    """Traffic lights on the map: [(x, y, tags)], cars and pedestrians."""
    nodes = overpass(f'[out:json][timeout:60];(node({CITY})["highway"="traffic_signals"];node({CITY})["crossing"="traffic_signals"];);out;', "signals")
    xy = zip(*TO_UTM.transform([n["lon"] for n in nodes], [n["lat"] for n in nodes]))
    return [(x, y, n["tags"]) for (x, y), n in zip(xy, nodes)]


def car_lights(nodes, drive):
    """Where cars meet a light: [(x, y, direction of travel in degrees, half road width, one-way)] at the stop line.

    A node on a junction stands for all roads arriving there, one on a single road for that road."""
    key = lambda p: (round(p[0], 2), round(p[1], 2))
    on = collections.defaultdict(list)
    for pts, width, one in drive:
        for i, p in enumerate(pts):
            on[key(p)].append((pts, i, width, one))
    out = []
    for x, y, t in nodes:
        arms = []
        for pts, i, width, one in on.get(key((x, y)), []):
            if i > 0 and one >= 0:
                arms.append((pts[i::-1], width, one, "forward"))       # seen from the node, against the traffic
            if i < len(pts) - 1 and one <= 0:
                arms.append((pts[i:], width, one, "backward"))
        ways = on.get(key((x, y)), [])
        junction = sum((i > 0) + (i < len(p) - 1) for p, i, _, _ in ways) > 2
        only = t.get("traffic_signals:direction", t.get("direction"))
        if not junction and only in ("forward", "backward"):
            arms = [a for a in arms if a[3] == only] or arms
        elif not junction and len(arms) == 2:
            # two-way road without a direction: the light belongs to the traffic that is heading for the junction
            side = [min((s for s in range(1, 36) for p in [LineString(a[0]).interpolate(s)]
                         if len(on.get(near_key(p, a[0], key), [])) > 1), default=99) for a in arms]
            if min(side) < 99 and abs(side[0] - side[1]) > 5:
                arms = [arms[int(side[0] < side[1])]]
        back = max((w for _, w, _, _ in ways), default=0) / 2 + 3 if junction else 0
        for pts, width, one, _ in arms:
            l = LineString(pts)
            if l.length < 4:
                continue
            s = min(back, l.length - 2)
            p, q = l.interpolate(s), l.interpolate(s + 2)
            out.append((p.x, p.y, math.degrees(math.atan2(p.y - q.y, p.x - q.x)), width / 2, one))
    return out


def near_key(p, pts, key):
    """Key of the way's point closest to p."""
    return key(min(pts, key=lambda q: math.dist(q, (p.x, p.y))))


def tram_signals(path, stops, nodes, cars, tracks, walls, surface, covered, to_front=TRAM_FRONT):
    """Signals along one ride, see TrafficLight in web/src/lights.ts. Positions are absolute.

    Lights close together form one crossing; a stop in between separates them."""
    line = LineString(path)
    pts = shapely.points([(x, y) for x, y, _ in nodes])
    far = shapely.distance(line, pts)
    ok = np.array([d < (14 if t.get("highway") == "traffic_signals" else 6) for d, (_, _, t) in zip(far, nodes)]) & ~shapely.intersects(covered, pts)
    at = sorted(float(s) for s in shapely.line_locate_point(line, pts[ok]))
    fronts = [s + to_front for s in stops]
    groups = []
    for s in at:
        if groups and s - groups[-1][-1] < 28 and not any(groups[-1][-1] < f <= s for f in fronts):
            groups[-1].append(s)
        else:
            groups.append([s])
    stand = shapely.points([c[:2] for c in cars])
    beside = [(cars[i], float(line.project(stand[i]))) for i in np.flatnonzero(shapely.dwithin(line, stand, 32))]
    out, heading = [], lambda s: math.atan2(*(np.subtract(line.interpolate(s + 1).coords[0], line.interpolate(s - 1).coords[0]))[::-1])
    turn = lambda a, b: (b - a + math.pi) % (2 * math.pi) - math.pi
    clear = lambda x, y, d: not tracks.dwithin(Point(x, y), d) and not len(walls.query(Point(x, y), predicate="dwithin", distance=.3))
    for i, g in enumerate(groups):
        stop = max((f for f in fronts if f <= g[0]), default=-99)
        s = max(g[0] - 3, stop + 2)                    # never behind the front of a waiting tram
        if s < to_front + 5 or g[-1] + 8 > line.length:
            continue
        a, (x, y) = heading(s), line.interpolate(s).coords[0]
        spots = [(x + math.sin(a) * o, y - math.cos(a) * o) for o in (2.1, 2.5, 3, 3.5, 4, -2.1, -2.5, -3)]
        spot = next((p for p in spots if clear(*p, 1.9)), None)
        if spot is None:
            continue
        end, bend = g[-1] + 6, turn(a, heading(min(line.length - 1, g[-1] + 12)))
        lights = []
        lo, hi = (groups[i - 1][-1] + g[0]) / 2 if i else -99, (g[-1] + groups[i + 1][0]) / 2 if i < len(groups) - 1 else 1e9
        for (cx, cy, deg, half, _), c in beside:
            if not max(lo, g[0] - 28) <= c <= min(hi, g[-1] + 28):
                continue
            d = math.radians(deg)
            place = next((q for o in (.7, 1.2, 1.8, 2.5) if clear(*(q := (cx + math.sin(d) * (half + o), cy - math.cos(d) * (half + o))), 1.9)), None)
            if place is None or any(math.dist(place, l[:2]) < 7 and abs(turn(d, math.radians(l[3]))) < .6 for l in lights):
                continue
            z = surface(*place)
            if math.isfinite(z):
                lights.append((*place, z, round(deg) % 360, int(abs(math.cos(d - heading(min(max(c, 1), line.length - 1)))) > .75)))
        out.append({"s": round(s, 1), "end": round(end, 1), "turn": 0 if abs(bend) < .45 else 1 if bend > 0 else -1,
                    "at": (*spot, surface(*spot)), "cars": lights})
    return out


# ---------------------------------------------------------------- chunk files

def write_chunk(path, header, sections):
    """gzip( 'TSC1' | u32 json length | json | padding | sections, 4-byte aligned )

    json["sections"][name] = [offset from the start of the data part, byte length]
    """
    data, table = b"", {}
    for name, arr in sections.items():
        raw = arr.tobytes()
        table[name] = [len(data), len(raw)]
        data += raw + b"\0" * (-len(raw) % 4)
    head = json.dumps({**header, "sections": table}, separators=(",", ":"), ensure_ascii=False).encode()
    head += b" " * (-len(head) % 4)
    blob = gzip.compress(b"TSC1" + struct.pack("<I", len(head)) + head + data, 9, mtime=0)
    path.write_bytes(blob)
    return len(blob)


def rel(points, cx, cy, base):
    p = np.asarray(points, float).reshape(-1, 3) - (cx * CHUNK, cy * CHUNK, base)
    q = np.round(p * Q)
    if np.abs(q).max(initial=0) > 32767:
        raise ValueError(f"chunk {cx},{cy}: geometry reaches too far outside its chunk")
    return q.astype("<i2")


def polygons(g):
    return [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon" and p.area > .5]


def flat_mesh(poly):
    rings = [np.array(r.coords)[:-1] for r in (shapely.geometry.polygon.orient(poly).exterior, *poly.interiors)]
    v = np.concatenate(rings)
    t = earcut.triangulate_float64(v, np.cumsum([len(r) for r in rings]).astype(np.uint32)).reshape(-1, 3)
    if len(t):
        a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
        cw = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]) < 0
        t[cw] = t[cw][:, ::-1]
    return v, t


def ground_layers(shapes, tree, cx, cy, ox, oy):
    """Coloured areas and strokes in decimetres relative to the chunk's NW corner."""
    x0, y1 = cx * CHUNK, (cy + 1) * CHUNK
    frame = box(x0 - 16, cy * CHUNK - 16, x0 + CHUNK + 16, y1 + 16)
    enc = lambda c: [int(round(v * 10)) for x, y in c for v in (x - x0, y1 - y)]
    out = []
    for i in sorted(tree.query(frame, predicate="intersects")):
        order, kind, width, g = shapes[i]
        g = g.intersection(frame)
        for part in getattr(g, "geoms", [g]):
            if part.geom_type == "LineString" and width:
                out.append((order, [KINDS.index(kind), int(width * 10), enc(part.simplify(.05).coords)]))
            elif part.geom_type == "Polygon" and not width:
                part = part.simplify(.1)
                out.append((order, [KINDS.index(kind), 0, *[enc(r.coords) for r in (part.exterior, *part.interiors)]]))
    return [e for _, e in sorted(out, key=lambda t: t[0])]


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--route", action="append", help="LINE or LINE:FROM:TO, repeatable (default: all day, night and bus lines)")
    ap.add_argument("--radius", type=float, default=650, help="how far beside the track the city is built, in m")
    args = ap.parse_args()
    routes = [r.split(":") for r in (args.route or [*DAY_LINES, *NIGHT_LINES, *BUS_LINES])]
    if any(len(r) not in (1, 3) for r in routes):
        ap.error("--route must look like 19 or 19:Karlsplatz:Max-Weber-Platz")

    log("timetable")
    gtfs = load_gtfs({r[0] for r in routes})
    relations = overpass(f'[out:json][timeout:60];relation({CITY})["route"="tram"];out geom;', "routes")
    paths, ways = [], {}
    wanted = [(line, d) for line, d in sorted(gtfs) if line in BUS_LINES]
    with cf.ProcessPoolExecutor(4) as ex:                    # finding the lanes takes long, and each line stands alone
        for key, way in zip(wanted, ex.map(bus_lane, [(gtfs[k], *k) for k in wanted])):
            ways[key] = way
    for r in routes:
        for (line, d), trip in sorted(gtfs.items()):
            if line == r[0]:
                log(f"line {line} direction {d} to {trip['headsign']}")
                if line in BUS_LINES:
                    if r[1:]:
                        ap.error("bus lines are only built in full")
                    paths.append((line, d, trip, ways[line, d]))
                    continue
                own = [x for x in relations if x["tags"].get("ref") == line]
                paths.append((line, d, trip, make_path(trip, own, *(r[1:] or (None, None)), relations)))

    paths.sort(key=lambda p: len(p[1]))                       # variants last: tests and #line= count the rides
    add_loops([p for p in paths if not p[3].get("bus")])
    buses = [p for *_, p in paths if p.get("bus")]
    lanes = unary_union([LineString(p["xy"]).simplify(.02) for p in buses])          # empty without buses

    corridor = unary_union([LineString(p["xy"]).buffer(args.radius) for *_, p in paths])
    x0, y0, x1, y1 = corridor.bounds
    # origin on the chunk grid, near the middle, so that coordinates stay small
    ox, oy = round((x0 + x1) / 2 / 1000) * 1000, round((y0 + y1) / 2 / 1000) * 1000
    near = prep(corridor)
    chunks = [(cx, cy) for cx in range(math.floor((x0 - ox) / CHUNK), math.ceil((x1 - ox) / CHUNK))
              for cy in range(math.floor((y0 - oy) / CHUNK), math.ceil((y1 - oy) / CHUNK))
              if near.intersects(box(ox + cx * CHUNK, oy + cy * CHUNK, ox + (cx + 1) * CHUNK, oy + (cy + 1) * CHUNK))]
    ax = [ox + min(c[0] for c in chunks) * CHUNK, oy + min(c[1] for c in chunks) * CHUNK,
          ox + (max(c[0] for c in chunks) + 1) * CHUNK, oy + (max(c[1] for c in chunks) + 1) * CHUNK]
    area = (ax[0] - 50, ax[1] - 50, ax[2] + 50, ax[3] + 50)
    log(f"{len(chunks)} chunks, {len(chunks) * CHUNK ** 2 / 1e6:.1f} km2")

    terrain = Terrain(area, [(ox + cx * CHUNK, oy + cy * CHUNK) for cx, cy in chunks])
    log("terrain ready")
    osm = load_osm(area, corridor.buffer(CHUNK * 1.5), [l for p in buses for l in p["tunnels"]])
    osm["tram"] = curved_tracks(osm["tram"])
    tiles = sorted({(int((ox + (cx + d) * CHUNK) // 2000 * 2), int((oy + (cy + e) * CHUNK) // 2000 * 2))
                    for cx, cy in chunks for d in (0, 1) for e in (0, 1)})
    with cf.ThreadPoolExecutor(2) as ex:
        files = list(ex.map(lambda t: download(f"{BAYERN}/lod2/citygml/{t[0]}_{t[1]}.gml", RAW / f"lod2/{t[0]}_{t[1]}.gml"), tiles))
    log(f"reading {len(files)} building tiles")
    with cf.ProcessPoolExecutor(4) as ex:
        structures = [x for part in ex.map(tile_bridges, files) for x in part]
    bridges = Bridges(osm, structures, terrain, buses)
    log(f"map ready: {len(osm['lines'])} ways, {len(osm['areas'])} areas, {len(bridges.decks)} decks, {len(bridges.floors)} levelled strips")

    def surface(x, y):
        d = bridges.at(x, y)
        return float(terrain.h(x, y)) if d is None else d

    def heights(p):
        """Of the ground along a path; buses also use the bridges of roads."""
        if not p.get("bus"):
            return np.array([surface(x, y) for x, y in p["xy"]])
        return bridges.drive(p)[0]

    # buildings
    buildings, wanted = collections.defaultdict(list), set(chunks)
    decks = unary_union([d[0] for d in bridges.decks])
    tracks = unary_union([l.buffer(1) for l, _ in osm["tram"]] + [widened([p["xy"] for p in buses], 1)])
    rail_points = np.array([(x, y, surface(x, y)) for l, _ in osm["tram"] for x, y in l.segmentize(3).coords]
                           + [(x, y, z) for p in buses for (x, y), z in zip(p["xy"], heights(p))])
    rail_points = rail_points[np.isfinite(rail_points[:, 2])]
    with cf.ProcessPoolExecutor(4) as ex:
        for part in ex.map(read_buildings, [(f, wanted, ox, oy, decks, tracks, rail_points) for f in files]):
            for k, v in part.items():
                buildings[k] += v
    log(f"{sum(map(len, buildings.values()))} buildings")

    # ground colours, shifted to local coordinates and sorted into paint order
    shift = lambda g: shapely.transform(g, lambda c: c - (ox, oy))
    shapes = [(KINDS.index(k), k, 0, shift(g)) for k, g in osm["areas"]] + [(KINDS.index(k), k, w, shift(l)) for k, w, l in osm["lines"]]
    for l, t in osm["tram"]:
        k = "grasstrack" if t.get("surface") in ("grass", "ground") or t.get("tram:track") == "grass" else "track"
        shapes.append((KINDS.index(k), k, 2.7, shift(l)))
    shapely.prepare(lanes)
    signals = signal_nodes()
    cars = car_lights([n for n in signals if n[2].get("highway") == "traffic_signals"], osm["drive"])
    if buses:
        shapes += [(KINDS.index(k), k, w, shift(l)) for k, w, l in road_marks(osm, [p["xy"] for p in buses], cars)]
    tree = STRtree([s[3] for s in shapes])

    # rails: heights every few metres, split where they cross into another chunk
    rails = collections.defaultdict(list)
    for l, _ in osm["tram"]:
        n = max(1, math.ceil(l.length / TRACK_STEP))
        ds = np.linspace(0, l.length, n + 1)
        pts = [(p.x - ox, p.y - oy, surface(p.x, p.y)) for p in (l.interpolate(d) for d in ds)]
        last = None
        for a, b in zip(pts, pts[1:]):
            key = (int((a[0] + b[0]) / 2 // CHUNK), int((a[1] + b[1]) / 2 // CHUNK))
            if key != last:
                rails[key].append([a])
            rails[key][-1].append(b)
            last = key

    # trees
    rnd = random.Random(1)
    spots = []
    for x, y, h in osm["trees"]:
        try:
            h = float(h.replace("m", ""))
        except (AttributeError, ValueError):
            h = rnd.uniform(8, 15)
        spots.append((x, y, min(35, max(3, h))))
    for l in osm["rows"]:
        spots += [(*l.interpolate(d).coords[0], rnd.uniform(9, 14)) for d in np.arange(0, l.length, 9)]
    for k, g in osm["areas"]:
        if k == "wood":
            g = g.intersection(box(*area))
            if g.is_empty:
                continue
            a, b, c, d = g.bounds
            inside = prep(g)
            for _ in range(int((c - a) * (d - b) / 70)):
                x, y = rnd.uniform(a, c), rnd.uniform(b, d)
                if inside.contains(Point(x, y)):
                    spots.append((x, y, rnd.uniform(9, 19)))
    keepout = unary_union([l.buffer(2.6) for l, _ in osm["tram"]] + [widened([p["xy"] for p in buses], 2.6)] + [d[0] for d in bridges.decks]
                          + [g for k, g in osm["areas"] if k == "water"])
    shapely.prepare(keepout)
    pts = np.array(spots).reshape(-1, 3)
    pts = pts[~shapely.contains_xy(keepout, pts[:, 0], pts[:, 1])]
    trees = collections.defaultdict(list)
    for (x, y, h), z in zip(pts, terrain.h(pts[:, 0], pts[:, 1])):
        if not math.isfinite(z):
            continue
        trees[int((x - ox) // CHUNK), int((y - oy) // CHUNK)].append((x - ox, y - oy, z, h))
    log(f"{len(pts)} trees")

    # traffic lights and street name signs
    ways = unary_union([LineString(p["xy"]).simplify(.3) for *_, p in paths])
    shapely.prepare(ways)
    found = crossings(osm["named"], ways)
    nodes = [n for n in signals if ways.dwithin(Point(n[:2]), 60)]        # much faster than the distance: only looks nearby
    places = [p for p in shops() if ways.dwithin(Point(p[0]), SHOP_REACH + 45)]
    with cf.ProcessPoolExecutor(4) as ex:
        walls, houses = (sum(x, []) for x in zip(*ex.map(nearby, [(f, [c for c, _ in found] + [n[:2] for n in nodes], 45, [p[0] for p in places], 25) for f in files])))
    log(f"{len(walls)} buildings near crossings")
    covered, wall_tree = unary_union([bridges.decks[i][0] for i in bridges.lids]), STRtree(walls)
    rails_all = unary_union([l for l, _ in osm["tram"]])
    shapely.prepare(rails_all)
    everything = unary_union([rails_all, lanes])
    shapely.prepare(everything)
    lights = [tram_signals(p["xy"], p["s"] + [p["turn"]] * bool(p.get("turn")), nodes, cars, everything if p.get("bus") else rails_all,
                           wall_tree, surface, covered, (MINI_FRONT if l in MINI else SOLO_FRONT if l in SOLO else BUS_FRONT) if p.get("bus") else TRAM_FRONT) for l, _, _, p in paths]
    log(f"traffic lights: {sum(map(len, lights))} for trams, {sum(len(l['cars']) for r in lights for l in r)} for cars, counted per ride")
    posts = np.array([q[:2] for r in lights for l in r for q in (l["at"], *l["cars"])]).reshape(-1, 2)
    signs = collections.defaultdict(list)
    for x, y, plates in street_signs(osm, found, walls, np.concatenate([pts[:, :2], posts]), [d[0] for d in bridges.decks], lanes):
        cx, cy = int((x - ox) // CHUNK), int((y - oy) // CHUNK)
        signs[cx, cy].append((x - ox - cx * CHUNK, y - oy - cy * CHUNK, surface(x, y), plates))
    log(f"{sum(map(len, signs.values()))} street name signs at {len(found)} crossings")
    boards, n = collections.defaultdict(list), 0
    for x, y, z, *rest in shop_signs(places, houses, osm["named"], ways, surface):
        cx, cy = int((x - ox) // CHUNK), int((y - oy) // CHUNK)
        if (cx, cy) in wanted and math.isfinite(z) and not lanes.dwithin(Point(x, y), 2.5):
            boards[cx, cy].append((x - ox - cx * CHUNK, y - oy - cy * CHUNK, z, *rest))
            n += 1
    log(f"{n} shop names of {len(places)} places near the lines, at most {max(map(len, boards.values()), default=0)} in a chunk")

    # write
    new = OUT.with_name("data.new")        # swapped in at the end, so a failed run changes nothing
    shutil.rmtree(new, ignore_errors=True)
    new.mkdir(parents=True)
    listing, total, tris = [], 0, 0
    for cx, cy in chunks:
        ux, uy = ox + cx * CHUNK, oy + cy * CHUNK
        grid = terrain.block(ux, uy)
        base = math.floor(grid.min()) - 1
        cm = np.round((grid - base) * 100).astype(np.int32)
        delta = np.diff(cm, axis=1, prepend=0)
        delta[1:, 0] = np.diff(cm[:, 0])
        sec = {"terrain": delta.astype("<i2")}

        if b := buildings.get((cx, cy)):
            off = np.cumsum([0] + [len(v) for v, _, _ in b])
            idx = np.concatenate([t + o for (_, t, _), o in zip(b, off)])
            sec["bpos"] = rel(np.concatenate([v for v, _, _ in b]), cx, cy, base)
            sec["bidx"] = idx.astype("<u4").ravel()
            sec["battr"] = np.concatenate([a for _, _, a in b])
            tris += len(idx)

        runs = rails.get((cx, cy), [])
        if runs:
            sec["rail"] = rel([p for r in runs for p in r], cx, cy, base)
        if t := trees.get((cx, cy)):
            a = np.array(t)
            sec["trees"] = np.column_stack([rel(a[:, :3], cx, cy, base), np.round(a[:, 3] * Q).astype("<i2")]).astype("<i2")

        # bridge decks, cut into small pieces so they can follow their height profile
        frame = box(ux, uy, ux + CHUNK, uy + CHUNK)
        dv, di, edges, n = [], [], [], 0
        for i, (poly, _) in enumerate(bridges.decks):
            if not poly.intersects(frame):
                continue
            for p in polygons(poly.intersection(frame)):
                a, b_, c, d = p.bounds
                for gx in np.arange(a, c, 5):
                    for gy in np.arange(b_, d, 5):
                        for q in polygons(p.intersection(box(gx, gy, gx + 5, gy + 5))):
                            v, t = flat_mesh(q)
                            if len(t):
                                dv += [(x - ox, y - oy, bridges.height(i, x, y)) for x, y in v]
                                di.append(t + n); n += len(v)
            for p in polygons(poly):
                ring = shapely.geometry.polygon.orient(p).exterior.segmentize(4)
                for a, b_ in zip(ring.coords, ring.coords[1:]):
                    mx, my = (a[0] + b_[0]) / 2, (a[1] + b_[1]) / 2
                    if ux <= mx < ux + CHUNK and uy <= my < uy + CHUNK:
                        ln = math.dist(a, b_) or 1
                        side = mx + (b_[1] - a[1]) / ln * 3, my - (b_[0] - a[0]) / ln * 3
                        # open side: gets a parapet, unless another deck runs alongside
                        if bridges.height(i, mx, my) - float(terrain.h(*side)) > 1.2 and not bridges.deck_near(i, *side):
                            edges += [(x - ox, y - oy, bridges.height(i, x, y)) for x, y in (a, b_)]
        if dv:
            sec["dpos"], sec["didx"] = rel(dv, cx, cy, base), np.concatenate(di).astype("<u4").ravel()
        if edges:
            sec["dedge"] = rel(edges, cx, cy, base)

        head = {"base": base, "runs": [len(r) for r in runs], "ground": ground_layers(shapes, tree, cx, cy, ox, oy)}
        if s := signs.get((cx, cy)):
            head["signs"] = [[round(x, 2), round(y, 2), round(z - base, 2), plates] for x, y, z, plates in s]
        if s := boards.get((cx, cy)):
            head["shops"] = [[round(x, 2), round(y, 2), round(z - base, 2), a, round(w, 2), name, kind] for x, y, z, a, w, name, kind in s]
        size = write_chunk(new / f"c_{cx}_{cy}.bin", head, sec)
        listing.append([cx, cy, size])
        total += size

    lines = []
    local = lambda q: [round(q[0] - ox, 2), round(q[1] - oy, 2), round(q[2], 2), *q[3:]]
    for (line, d, trip, p), crossing in zip(paths, lights):
        z = gauss(heights(p), 2.0)
        first = p["stops"][0]["dep"]
        name = f"line_{line}_{d}.json"
        info = {"line": line, "color": trip["color"], "headsign": trip["headsign"], "file": name,
                "from": p["stops"][0]["name"], "to": p["stops"][-1]["name"], "minutes": round((p["stops"][-1]["arr"] - first) / 60),
                **({"bus": True} if p.get("bus") else {}), **({"solo": True} if line in SOLO else {"mini": True} if line in MINI else {}),
                "stops": [s["name"] for s in p["stops"]],
                "at": [[round(float(x - ox)), round(float(y - oy))] for x, y in (p["xy"][round(q / TRACK_STEP)] for q in p["s"][:len(p["stops"])])]}
        body = {**{k: v for k, v in info.items() if k != "at"}, "step": TRACK_STEP,
                "path": [round(float(v), 2) for (x, y), h in zip(p["xy"], z) for v in (x - ox, y - oy, h)],
                "stops": [{"name": s["name"], "s": round(q, 1), "arr": s["arr"], "dep": s["dep"]} for s, q in zip(p["stops"], p["s"])],
                **({"turn": round(p["turn"], 1)} if p.get("turn") else {}),
                "lights": [{**l, "at": local(l["at"]), "cars": [local(c) for c in l["cars"]]} for l in crossing]}
        plan = f"times_{line}_{d}.json"
        info["times"] = plan
        info["cells"] = cells(body["path"])
        first = trip["stops"].index(p["stops"][0])
        (new / plan).write_text(json.dumps(timetable(trip, first, len(p["stops"])), separators=(",", ":")))
        (new / name).write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")))
        lines.append(info)
    version = hashlib.sha1(b"".join(f.read_bytes() for f in sorted(new.glob("*")))).hexdigest()[:10]
    (new / "index.json").write_text(json.dumps({"version": version, "origin": [ox, oy], "chunk": CHUNK, "cell": CELL, "grid": GRID, "q": Q, "kinds": KINDS,
                                                "lines": lines, "chunks": listing}, ensure_ascii=False, separators=(",", ":")))
    shutil.rmtree(OUT, ignore_errors=True)
    new.rename(OUT)
    log(f"wrote {len(listing)} chunks, {total / 1e6:.2f} MB, {tris} building triangles; largest chunk {max(c[2] for c in listing) / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
