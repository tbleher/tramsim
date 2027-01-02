# Known limitations

What is missing, simplified or invented, so that it can be picked up later. Remove an entry when it is solved.
Ideas for more open data are in [ideas.md](ideas.md).

## Trams and timetable

- **Two places where short trips do not turn round**: line 20 at Hochschule München, where trams arrive on one track and leave on the other, and line 25 at
  Großhesseloher Brücke. They appear and vanish there.
- **Which tram takes which trip is guessed** at the ends of the lines: the one that arrived last leaves next. A tram that
  finds the place taken, or would wait more than 25 minutes, vanishes after arriving.
- **Diversions are left out**, both from the departures on offer and from the other trams and the displays.
- **Trams and buses on a part of the route appear and vanish on the line** at their first and last stop, for example trams of
  line 25 at Großhesseloher Brücke. In reality they turn round there, and some use another platform of the stop.
- **A few trips really go further**: some of line 160 between Waldfriedhof or Gräfelfing and Allach. Signs and displays show the real destination, but in the game
  they end or begin where they leave the built route.
- **No live data**: delays and cancellations are not shown. Findings and open questions are in [live-mode.md](live-mode.md).
- **Nights around public holidays**: the night after a holiday has its real timetable, but the night before one is that of the
  weekday, without the extra night trams. Around a holiday, other trams follow an ordinary weekday.
- **A typical week, not the calendar.** Each line uses its own regular week with the most trips, because building sites
  change the timetable. A line can be offered on days when it does not run at present (line 29, for example). Christmas
  and New Year use the times of an ordinary public holiday.
- **Other trams are not exactly on time.** One that would touch another tram runs up to 150 s earlier or later for the
  whole ride, or is left out if nothing fits. Nobody waits at junctions.
- **Only two types of trams.** One's own can be the P 3.16 with trailer or the Avenio; all others are the P type, though today mostly low-floor trams run. The Avenio is
  3.45 m longer than the planning of the traffic assumes; the usual gap between trams covers that.
- **Distant trams are simple shapes** without line number, driver or pantograph (beyond 110 m).
- **Drivers do not move**, and the uniform follows a general idea of it, not a reference.
- Some side tracks have kinks.

## Buses

- **The lane is a guess** from the number of lanes: bus lanes, turning lanes and bays at stops are not used. The bus can stand
  on a lane where it really has a bay.
- **Four of the 97 bus lines are missing**: E162, E183, E185 and E220 are left out for now: they have only a few trips each.
- **Only 56 regional buses are built**: those with at least about half of their way in the city that the other lines had already, and 704, 721, 725 and X732, which go far beyond it. About 35 others only touch it, among them
  706, where nearly every one of the 14 trips a day has another course. Of those that
  would fit, 702 and the lines with a V or W at the end (such as 211V and 270V) are left out, school buses with few trips, and 8500, which only runs on request. The colours of these buses are invented, and their length follows the same rule as for the city buses.
- **Some regional buses go further in reality**: 271 to Ascholding and Dietramszell (here only to Großdingharting), a few trips of 962 to the school in Gauting. The four trips a day of 906 that go by way of
  Gauting, and the four that begin or end there, are left out. So are the school trips of 704 and 721 with courses of their own.
- **Line O7 (Giesing to the MVG Museum) runs every Sunday here**, really only on the second and fourth Sunday
  of a month. OSM names a club for old buses as one of its operators, so other buses may run there.
- **Each line has one length of bus**: 18 m where buses come every 10 minutes at busy times, 12 m where they come every 20 minutes
  at best (134, 136, 140, 144, 149, 157, 159, 165, 167, 170, 171, 174, 176, 178,
  182, 186 to 191, 194, 196, 198, 199, X80, O7, the night buses and all regional ones but 212, 220, 231, 233, 264, 266, 719, 720, 722, 726, 830 and X200), 8 m on lines 135 and 158.
- **Line 162 to Moosach** begins 34 m from its first stop, Eichelhäherstraße.
- **Buses appear at the first stop and vanish at the last**, on every trip: unlike the trams they never turn round.
- **Some buses run up to two and a half minutes late, night buses up to three**, because their timetable is too tight: night buses and lines 135, 164, 181, 188 and 189,
  and a little on others. N80 and N81 get about ten minutes late: here they stop at all of their more than 50 stops, really only on request.
  For the same reason 704, 721 and 725 get five to eight minutes late on their way through the country.
- **Indicators go by the shape of the way**, because the data does not say where roads meet: a very tight bend of a road counts as a turn, and a
  slight turn without a traffic light is not signalled. Vehicles more than 110 m away show none.
- **Some turns are tighter than a real bus can drive**: at Odeonsplatz (lines 100 and 153), and at a few corners of lines 136, 151, 160, 162, 163, 164, 167, 211, 212, 220, 233, 258, 260, 265, 268, 269, 719, 726, 851, 853, 856, 858, 967, X201, X850, N41 and N272, some of them where the bus turns round on the spot.
- **Each ride loads the routes and timetables of all lines near it** for the other vehicles, about 2.3 MB, up to 5 MB on long rides through
  the middle of the city. What has been loaded is used again for the next rides.
- **A bus always has green**, also where a tram crosses at the same moment.
- **The ride ends at the last stop**, without turning round.
- **Lane markings only near the bus route**, simplified: no arrows, no markings in side streets. Zebra crossings and dashed fords only where the map says that they are marked.

## Connections

- **The walk between two platforms stays above ground**: there are no underpasses, stairs or lifts, so in Moosach it leads across the railway. One does not wait for traffic, and no one reacts.
- **At the end of the walk other vehicles may jump**, as the traffic is planned anew for the next ride. A link in an error report leads to the vehicle before the walk.
- **Only trams and buses of the game**: no U-Bahn, no S-Bahn. Real connections are often faster.
- **Only stops**, no addresses or places, and at most three changes.
- **The time for a walk is estimated** when connections are searched: 1.3 times the distance as the crow flies, at 1.2 m/s. The walk itself may take a little longer or shorter.
- **At a change some other trams and buses may jump**, because the traffic is planned anew.

## Traffic lights and signs

- **No pedestrian lights**, on purpose so far.
- **Only crossings along the ridden line have lights.** Those on other lines nearby stay empty.
- **Lights ignore trams that cross our way**; they follow our tram and others in our direction or against it.
- **Departure displays** stand at a fixed distance from the track at every platform; whether and where a stop really has
  one is not in the data. Some may touch a building or a tree.
- **Positions are guessed.** OpenStreetMap knows where lights and street names are, not where the posts stand; switching
  times are invented. At large squares a post may stand in an odd place.

## Maps

- **No other vehicles** on either map.
- **The large map shows no streets**, and the other lines run straight from stop to stop. It cannot be zoomed, and where stops are close together only some are named.
- **Names, rivers and parks of the large map** are a copy from OpenStreetMap of 2026-12-28 (`tools/make_places.py`), not renewed with the city data.

## City and light

- **Most colours of buildings are invented**: OpenStreetMap knows them for a small part only. The known ones are toned down, reddish roofs towards tiles and green ones towards copper.
- **All windows are invented**: the data has none. They stand in even rows, one per storey, all of the same shape. The number of storeys is known from OpenStreetMap for a part of the buildings and
  guessed from the height for the others. There are no doors, balconies or shop windows.
- **Memorials, works of art and fountains are plain boxes and basins** of a usual size for their kind; what they really look like is not in the data. The boards beside them are ours, with the text
  of OpenStreetMap, which may be cut short or incomplete. Murals and plaques inside buildings are missing.
- **Entrances of the underground are all of one type**: an opening with a low wall, stairs, and a mast with a U. Roofs above them, and entrances inside buildings, are missing, as are stairs that
  the map has too close to a road. Width and railing are mostly guessed, and nobody can go down.
- **Shop names hang where a shop is mapped, not where its real sign is**: on the nearest free facade, all in the same
  style and larger than real ones. Shops deep inside a building or without a wall nearby (kiosks), and where no room is
  left, have none. Offices, surgeries, and names in other scripts are left out.
- **Where a house number hangs is guessed**: on the wall towards the street, larger than in reality. The numbers are those of OpenStreetMap, where some are missing; long lists are cut to the first one, and
  houses more than 90 m from a line have none.
- **Street lamps are partly invented**: OpenStreetMap has them street by street. Where the way of a ride has no mapped lamp for more than 52 m, invented ones hang above it, but only in the dark. Height and
  arm of the mapped ones are guessed where the map says nothing, and the arm always points to the nearest road.
- **Shelters and street furniture only as far as they are mapped**, all of one simple type each and within 70 m of a line. Shelters mapped as a point without outline are missing, as are
  all that would stand in the lane of a vehicle. Which way a bench looks is mostly guessed, and the bicycles are invented.
- **Hedges, fences and walls only as far as they are mapped**, within 90 m of a line. Most fences have no type in the data: then wire mesh, bars or pickets are drawn at random. Most
  heights are guessed. Gates are not drawn; where a road or path goes through there is a gap.
- **Crops are invented**: the map has the fields, but hardly ever what grows there, and often many fields as one area, which is then divided at random. They are flat colours: nothing stands on them, not even
  maize in summer or trees in orchards. Verges between field and road that the map does not have stay sandy.
- **Seasons are simple**: which trees stay green in winter is a guess (12 %), because the data has no species, and there is no
  snow. The timetable is the same in every season.
- No weather, no cars, no pedestrians.
- **The sounds are only partly real.** Rumble and rattle are recordings of a Munich tram and of a city bus, but which types these were, and how fast they went, is not known; each repeats after 11 to 18 s.
  Motor, squealing, doors, bell and signals are made up from noise and tones. Real buses here are partly electric. Which bends squeal is guessed from their radius, the bell rings at every third
  departure. There is no noise of the city.
- **The announcements are spoken by a computer voice**, not that of MVG, and it may say some names wrongly. A few abbreviations in the names of stops are not spelled out.

## Technical

- **Only tested in Chrome on a computer**, not in Firefox or Safari and not on phones. That includes installing it as an app.
- On integrated graphics about 40 fps at 1080p with 85 % of the resolution, less in dense areas; about 53 fps at 720p.
- The outside camera can clip into buildings.
- `#line=` in the address counts rides, so its meaning changes when lines are added.
