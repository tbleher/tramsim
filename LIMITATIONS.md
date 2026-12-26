# Known limitations

What is missing, simplified or invented, so that it can be picked up later. Remove an entry when it is solved.

## Trams and timetable

- **Two ends without a turning loop**: line 14 at Willibaldplatz and line 16 at Effnerplatz. No loop is mapped within
  reach (the timetable follows a building site there), so trams still appear and vanish at these stops.
- **Which tram takes which trip is guessed** at the ends of the lines: the one that arrived last leaves next. A tram that
  finds the place taken, or would wait more than 25 minutes, vanishes after arriving.
- **Only trips along the full, usual route.** Short runs and diversions are left out, both from the departures on offer
  and from the other trams. This matters most on line 25, where many trips turn back at Großhesseloher Brücke.
  The departure displays do not list them either.
- **No live data**: delays and cancellations are not shown. Findings and open questions are in `LIVE_MODE.md`.
- **Nights around public holidays**: the night after a holiday has its real timetable, but the night before one is that of the
  weekday, without the extra night trams. Around a holiday, other trams follow an ordinary weekday.
- **A typical week, not the calendar.** Each line uses its own regular week with the most trips, because building sites
  change the timetable. A line can be offered on days when it does not run at present (line 29, for example). Christmas
  and New Year use the times of an ordinary public holiday.
- **Other trams are not exactly on time.** One that would touch another tram runs up to 150 s earlier or later for the
  whole ride, or is left out if nothing fits. Nobody waits at junctions.
- **Only one type of vehicle.** All trams are the blue P 3.16 with trailer; today mostly low-floor trams run.
- **Distant trams are simple shapes** without line number, driver or pantograph (beyond 110 m).
- **Drivers do not move**, and the uniform follows a general idea of it, not a reference.
- Some side tracks have kinks.

## Buses

- **The lane is a guess** from the number of lanes: bus lanes, turning lanes and bays at stops are not used. The bus can stand
  on a lane where it really has a bay.
- **Only the buses of lines 50 to 64 and 100** are on the road, and only on trips along the full route.
- **Buses appear at the first stop and vanish at the last.**
- **The U-turn at Odeonsplatz is tighter than a real bus can drive**, and its rear runs over the traffic island.
- **Each ride loads the timetables of all lines** for the other vehicles, about 2.6 MB (0.9 MB without buses).
- **A bus always has green**, also where a tram crosses at the same moment.
- **The ride ends at the last stop**, without turning round. Only trips along the full route are offered; on line 100 about
  half of the trips on weekdays are shorter.
- **Lane markings only near the bus route**, simplified: no arrows, no zebra crossings, no markings in side streets.

## Connections

- **Only trams and buses of the game**: no U-Bahn, no S-Bahn, and only trips along the full route. Real connections are often
  faster, and in the evening some lines have long gaps (line 55 on weekdays from 20:14 to 0:15).
- **Only stops**, no addresses or places, and at most three changes.
- **Walks are not shown**: the passenger jumps to the next platform, and the clock moves on by the estimated time. The walk is
  estimated from the distance as the crow flies, so a river or a railway in between is not noticed.
- **At a change some other trams and buses may jump**, because the traffic is planned anew.

## Traffic lights and signs

- **No pedestrian lights**, on purpose so far.
- **Only crossings along the ridden line have lights.** Those on other lines nearby stay empty.
- **Lights ignore trams that cross our way**; they follow our tram and others in our direction or against it.
- **Departure displays** stand at a fixed distance from the track at every platform; whether and where a stop really has
  one is not in the data. Some may touch a building or a tree.
- **Positions are guessed.** OpenStreetMap knows where lights and street names are, not where the posts stand; switching
  times are invented. At large squares a post may stand in an odd place.

## City and light

- **Buildings have no textures**, and the lit windows at night are a regular grid; the data has none.
- **Shop names hang where a shop is mapped, not where its real sign is**: on the nearest free facade, all in the same
  style and larger than real ones. Shops deep inside a building or without a wall nearby (kiosks), and where no room is
  left, have none. Offices, surgeries, and names in other scripts are left out.
- **Street lamps are invented**: one every 32 m above the track, none in the side streets.
- **Seasons are simple**: which trees stay green in winter is a guess (12 %), because the data has no species, and there is no
  snow. The timetable is the same in every season.
- No weather, no cars, no pedestrians, no sound.

## Technical

- **Only tested in Chrome on a computer**, not in Firefox or Safari and not on phones.
- On integrated graphics about 40 fps at 1080p with 85 % of the resolution, less in dense areas; about 53 fps at 720p.
- The outside camera can clip into buildings.
- `#line=` in the address counts rides, so its meaning changes when lines are added.
