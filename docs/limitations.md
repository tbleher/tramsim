# Known limitations

What is missing, simplified or invented, so that it can be picked up later. Remove an entry when it is solved.

## Trams and timetable

- **Two ends without a turning loop**: line 14 at Willibaldplatz and line 16 at Effnerplatz. No loop is mapped within
  reach (the timetable follows a building site there), so trams still appear and vanish at these stops.
- **Which tram takes which trip is guessed** at the ends of the lines: the one that arrived last leaves next. A tram that
  finds the place taken, or would wait more than 25 minutes, vanishes after arriving.
- **Diversions are left out**, both from the departures on offer and from the other trams and the displays.
- **Trams and buses on a part of the route appear and vanish on the line** at their first and last stop, for example trams of
  line 25 at Großhesseloher Brücke. In reality they turn round there, and some use another platform of the stop.
- **Some trips really go further**: most of line 55 to Putzbrunn, some of line 16 to St. Emmeram. Signs and displays show the real
  destination, but in the game these rides end where they leave the built route, at Waldheimplatz and Effnerplatz. In the
  opposite direction they begin where they join it.
- **No live data**: delays and cancellations are not shown. Findings and open questions are in [live-mode.md](live-mode.md).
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
- **Four of the 97 bus lines are missing**: E162, E183, E185 and E220 are left out for now: they have only a few trips each.
- **Only nine regional buses are built**, those with all their stops in the city that was there already (232, 233, 710, 830, 851, 854, 857, 858, 859). 18 more
  have at least half of their stops there, about 70 others only touch it. The colours of these buses are invented, and their length follows the same rule as for the city buses.
- **Line 233 only runs from Monday to Friday here**: on Saturdays it ends at another stop, Unterföhring station, which is not built.
- **Line O7 (Giesing to the MVG Museum) runs every Sunday here**, really only on the second and fourth Sunday
  of a month. OSM names a club for old buses as one of its operators, so other buses may run there.
- **Each line has one length of bus**: 18 m where buses come every 10 minutes at busy times, 12 m where they come every 20 minutes
  at best (134, 136, 140, 144, 149, 157, 159, 165, 167, 170, 171, 174, 176, 178,
  182, 186 to 191, 194, 196, 198, 199, 232, 710, 851, 854, 857 to 859, X80, O7 and the night buses), 8 m on lines 135 and 158.
- **Line 163 is only built between Allach and Dessauerstraße**; its trips to Krautheimstraße are cut short or missing,
  so that from Dessauerstraße only one or two are left on a Saturday or Sunday.
- **Buses appear at the first stop and vanish at the last**, on every trip: unlike the trams they never turn round.
- **Some buses run up to two and a half minutes late, night buses up to three**, because their timetable is too tight: night buses and lines 135, 164, 181, 188 and 189,
  and a little on others. N81 gets nearly ten minutes late: here it stops at all 53 stops, really only on request.
- **Indicators go by the shape of the way**, because the data does not say where roads meet: a very tight bend of a road counts as a turn, and a
  slight turn without a traffic light is not signalled. Vehicles more than 110 m away show none.
- **Some turns are tighter than a real bus can drive**: at Odeonsplatz (lines 100 and 153), and at a few corners of lines 136, 151, 163, 167, 851, 858 and N41.
- **Each ride loads the routes and timetables of all lines near it** for the other vehicles, about 2.3 MB, up to 5 MB on long rides through
  the middle of the city. What has been loaded is used again for the next rides.
- **A bus always has green**, also where a tram crosses at the same moment.
- **The ride ends at the last stop**, without turning round.
- **Lane markings only near the bus route**, simplified: no arrows, no zebra crossings, no markings in side streets.

## Connections

- **Only trams and buses of the game**: no U-Bahn, no S-Bahn. Real connections are often faster.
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

## Small map

- **The view of the whole route shows no streets, river or parks**, only the lines, and other lines run straight from stop to stop.
- **No names and no other vehicles** on the map.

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
