"""The timetables (GTFS) of MVG and, for the regional buses, MVV: stops, typical weeks, trips and variants of a line."""
import collections, csv, datetime, io, sys, zipfile

import numpy as np

from .config import BRANCHES, BUS_LINES, ENDS, GTFS_URL, RAW, REGIONAL_LINES, REGIONAL_URL, SWAPPED, TO_UTM, VARIANTS, log
from .downloads import download


def secs(t):
    h, m, s = map(int, t.split(":"))
    return h * 3600 + m * 60 + s


def rows_of(path):
    z = zipfile.ZipFile(path)
    return lambda n: csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig"))


def load_gtfs(lines):
    """The lines wanted from both timetables, see read_feed()."""
    regional = set(lines) & set(REGIONAL_LINES)
    mvg = RAW / "gtfs/mvg.zip"
    out = read_feed(download(GTFS_URL, mvg), set(lines) - regional) if set(lines) - regional else {}
    if regional:
        out.update(read_feed(download(REGIONAL_URL, RAW / "gtfs/mvv.zip"), regional, common_names(rows_of(download(GTFS_URL, mvg)))))
    return out


def common_names(rows):
    """What MVG calls a stop, by the number of the platform and that of the whole stop. MVV uses the same numbers, but some other names."""
    names, places = {}, collections.defaultdict(set)
    for s in rows("stops.txt"):
        names[s["stop_id"]] = s["stop_name"]
        places[":".join(s["stop_id"].split(":")[:3])].add(s["stop_name"])
    return {**{k: min(v) for k, v in places.items() if len(v) == 1}, **names}


def read_feed(path, lines, called=None):
    """For each (line, direction): the trip on the most used shape nearest noon.

    A direction like "0b" is a variant: the trips between the same ends that leave out some of the stops. One like "0c" is a branch, with
    ends of its own (BRANCHES).
    called: names to use for stops in place of those in the timetable (for MVV)."""
    rows, z = rows_of(path), zipfile.ZipFile(path)
    kinds = lambda line: ("3",) if line in REGIONAL_LINES else ("700", "702") if line in BUS_LINES else ("0", "900")
    routes = {r["route_id"]: r for r in rows("routes.txt") if r["route_short_name"] in lines and r["route_type"] in kinds(r["route_short_name"])}
    missing = set(lines) - {r["route_short_name"] for r in routes.values()}
    if missing:
        sys.exit(f"No such line in the timetable: {', '.join(sorted(missing))}")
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
    for i, s in stops.items() if called else ():
        s["stop_name"] = called.get(i) or called.get(":".join(i.split(":")[:3])) or s["stop_name"]
    for a, b in () if called else SWAPPED:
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
    enough = lambda some, least=20: max(sum(n for s, n in collections.Counter(trips[t][3] for t in some).items() if s in day) for day in runs.values()) >= least
    for key, all_ in [(k, v) for k, v in usual.items() if k[0] not in BRANCHES]:       # where the trips that leave out stops are the most, the way with all stops is still the usual one (X200)
        more = collections.defaultdict(list)
        for t in times:
            if trips[t][0] == key and len(names[t]) > len(all_) and (names[t][0], names[t][-1]) == (all_[0], all_[-1]) and (rest := iter(names[t])) and all(n in rest for n in all_):
                more[tuple(names[t])].append(t)
        more = [v for v in more.values() if enough(v)]
        if more:
            course = max(more, key=lambda v: (len(names[v[0]]), len(v), names[v[0]]))
            shape_of[key], usual[key] = collections.Counter(trips[t][1] for t in course).most_common(1)[0][0], names[course[0]]
            log(f"line {key[0]} direction {key[1]}: whole route with {', '.join(n for n in usual[key] if n not in all_)}")
    for key, all_ in usual.items():
        fewer = [t for t in times if trips[t][0] == key and len(names[t]) < len(all_) and (names[t][0], names[t][-1]) == (all_[0], all_[-1])]
        fewer = [t for t in fewer if (rest := iter(all_)) and all(n in rest for n in names[t])]
        if not fewer:
            continue
        many, variant = key[0] in VARIANTS, key[1]
        for course, _ in collections.Counter(tuple(names[t]) for t in fewer).most_common(None if many else 1):
            own = [t for t in fewer if tuple(names[t]) == course]
            if not enough(own, 5 if many else 20):
                continue             # single trips stay left out
            variant += "b"           # 0b, 0bb, ...
            shape_of[key[0], variant] = collections.Counter(trips[t][1] for t in own).most_common(1)[0][0]
            for t in own:
                trips[t] = (key[0], variant), *trips[t][1:]
            log(f"line {key[0]} direction {key[1]}: variant without {', '.join(n for n in all_ if n not in course)}")
    for line, branches in BRANCHES.items():
        for key in [k for k in usual if k[0] == line]:
            for letter, ends in zip("cdef", branches):
                own = [t for t in times if trips[t][0] == key and {names[t][0], names[t][-1]} == ends
                       and not whole_trip(names[t], on_route(names[t], usual[key]))]
                if own:
                    course = collections.Counter(tuple(names[t]) for t in own).most_common(1)[0][0]
                    own = [t for t in own if tuple(names[t]) == course]
                    shape_of[line, key[1] + letter] = collections.Counter(trips[t][1] for t in own).most_common(1)[0][0]
                    for t in own:
                        trips[t] = (line, key[1] + letter), *trips[t][1:]
                    log(f"line {line} direction {key[1]}: branch from {course[0]} to {course[-1]}")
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
        lost = collections.Counter()
        for t, (key, *_) in trips.items():
            if key[0] == line and t not in whole:
                # the usual way comes before its variant, but a way that a trip does not leave before both
                fits = [(d, part) for d in ways if d[0] == key[1][0] and (part := on_route(names[t], ways[d]))]
                d, part = min(fits, key=lambda f: not whole_trip(names[t], f[1]), default=(None, None))
                if fits:
                    parts[d].append((t, part))
                if not whole_trip(names[t], part):
                    lost["cut short" if fits else "left out", names[t][0], names[t][-1]] += sum(trips[t][3] in runs[day] for day in dates[:7])
        for (what, a, b), n in lost.most_common():
            if n >= 10:
                log(f"line {line}: {n} trips a week {what}, {a} to {b}")
        for d, v in parts.items():
            out[line, d]["days"] = [sorted(((first, beyond, times[t][cut]) for t, (first, cut, beyond) in v if day and trips[t][3] in runs[next_ if t in late else day]),
                                           key=lambda x: (x[2][0][3], x[0]))
                                    for day, next_ in zip(dates, after)]
        count = lambda k, some: sum(some(len(x[2]) == len(ways[d]) and not x[1]) for d in fit for x in out[line, d]["days"][k])
        log(f"line {line}: week of {dates[0]}, holiday {dates[7]}, trips per day {[count(k, bool) for k in range(8)]}, "
            f"on a part of the route {[count(k, lambda x: not x) for k in range(8)]}")
    return out


def core(names):
    """Without the second platform of a stop at the ends, where some trips begin or end with two: (first, end)."""
    a, b = 0, len(names)
    while b - a > 1 and names[a] == names[a + 1]:
        a += 1
    while b - a > 1 and names[b - 1] == names[b - 2]:
        b -= 1
    return a, b


def whole_trip(names, part):
    """Whether what on_route() found is all of the trip."""
    return part is not None and part[1] == slice(*core(names))


def on_route(names, way):
    """The part of a route that a shorter trip serves: (first stop of the route, slice of its stops, where it goes from there).

    Also for trips that come from or go on to places outside the built route, which they join or leave near its end. None if it is on another way."""
    a, b = core(names)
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
    """All departures of a ride for the browser, see Timetable in web/src/model/timetable.ts; n stops from the first one on."""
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
