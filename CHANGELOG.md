# Changelog

The newest day first. "Rides" are the directions and variants of the lines; "chunks" the 250 m squares of the city.

## 2027-01-02

- The page can be installed as an app, with an icon of its own and without the browser's bars ("Als App installieren" on the start page). It still needs a connection.
- A page that stays open says when there is a new version, and the start page offers to load it.
- On phones with a notch or a home bar nothing lies below them any more.

## 2027-01-01

- On phones the controls take two rows instead of four or five, one in landscape: larger buttons, "Nächster Halt" on the left, "Aussteigen" on the right, and map, sound, Street View and error reports behind three dots.
- The modern tram: no more line through the destination on its sides, and in bends one no longer looks into it above the bellows.

## 2026-12-31

- A modern tram to choose on the start page: the low-floor Avenio of four sections, besides the classic P type. The other trams stay classic.
- Numbers on the houses beside the lines: about 96,000 blue plates, from OpenStreetMap.
- Fields, orchards, allotments, heaths, wetlands and quarries have their colours instead of bare sandy ground, in every season others: rape in blossom in spring, stubble and ploughed soil in autumn. What grows where is mostly invented.
- 4 more regional buses, far into the country: 704 Dachau – Aichach with a branch to Altomünster, 721 Dachau – Odelzhausen – Ebersried or Stockach, 725 Dachau – Freising, and X732 Pasing – Dasing on the motorway.
- X204 no longer climbs a hump of up to 6 m in Giesing where the road goes through a tunnel.
- Late buses drive as fast as the road allows, up to 80 km/h, 100 on motorways.
- The data build needs half the memory (at most 4.8 GB for the 162 lines before these four instead of about 9; 6.4 GB with them, as the area is larger) and no longer slows down for lack of it. Its result is the same.

## 2026-12-30

- 21 more regional buses: 258, 259, 261, 265, 266, 268 and X208 in the Würm valley, 720, 722, 724 and 726 in Dachau, 211, 212, 217, 220, X200 and X204 in the southeast,
  231 to Ismaning, 294 to Garching-Hochbrück, 860 and 862 between Freiham, Olching and Fürstenfeldbruck.
- 8 more regional buses: 270 Höllriegelskreuth – Solln, 271 to Großdingharting, 906 and 967 around Planegg and Krailling, 962 Gauting – Fürstenried West,
  X201 Dachau – Garching, X205 Arabellapark – Garching and X206 Feldmoching – Lohhof.
- Twelve rides of older bus lines, among them 139, 140, 175 and 190, end at the platform of their stop instead of 30 to 50 m before it. Line 135 climbs its hill at Hinterbrühl more like the real one.
- A free camera for debugging, hidden behind `#frei` in the address: search for a line or stop, fly anywhere, and copy a link to exactly this view.
- Lines 14 and N19 run on their rails between Am Knie and Westbad; they used to run up to 12 m beside them.
- Wires fade with distance as thin wires do, and the invented lamps above the track with their wires are only there in the dark.
- The vehicles sound more real: rumble and rattle come from recordings of a Munich tram and a city bus, the motor is much quieter and less clean.

## 2026-12-29

- The stops are announced, with the changes on a connection.
- Sound: motor, wheels, squealing bends, doors, bell, brakes and indicators, and other vehicles passing by. Button "Ton" or key T switches it off.
- Windows on the houses also by day, one row per storey, with the number of storeys from OpenStreetMap where it knows it. Windows are no longer cut at the corners; garages and churches have none.
- Memorials, works of art and fountains from OpenStreetMap near the lines, as simple bodies with a board that says what they are. Fountains are off in winter.
- Entrances of the underground: openings with stairs and escalators, lifts, and masts with the U.
- Changing: one walks from one platform to the next, round houses and over crossings, while the old vehicle leaves. "Weg überspringen" skips it.
- One no longer waits inside a hedge or right behind a shelter, but at the nearest free spot of the platform.

## 2026-12-28

- Colours of walls and roofs from OpenStreetMap where it knows them.
- Hedges, fences, walls, noise barriers and guard rails from OpenStreetMap near the lines.
- Street lamps, shelters, benches, waste baskets, post boxes, bicycle stands and bollards from OpenStreetMap near the lines, zebra crossings and dashed fords on the road.
  Invented lamps only where none are mapped.
- "↶ 10 s" (or the left arrow key) goes back in the ride; a click on a stop of the large map jumps there, on a connection also to another vehicle.
- "Nächster Halt" pressed twice goes two stops on; it used to go back a little.
- Large map: a click on the small one shows the whole route in a large window, with start, changes, destination, other stops, districts, rivers and parks. The small map always shows
  the surroundings and names the next change.
- "Fehler melden" during a ride: sends a text, a picture and the details of the moment by mail, with a link that brings the same moment back.
- Buses drive up to 80 km/h between far stops; roads below bridges and between two tunnels no longer rise (Offenbachstraße, Verdistraße),
  and there are no steps where roads meet bridges.
- 14 more regional buses: 260, 264, 267, 269, 295, 701, 711, 719, 744, 853, 855, 856, X850 and N272
  (133 lines, 300 rides in all, 6853 chunks, 198 MB).
- Lines run to their real ends: 14 to Pasing, 16 to St. Emmeram, 29 to Moosach, 55 to Putzbrunn, 160 to Karlsfeld and Waldfriedhof, 172 to Am Hart, 180 to
  Berduxstraße, 182, 194, 195, N40, N41, N45 and N80. Lines that split have a ride for each branch, also 20, 25, 101, 141, 143, 162, 163, 164, 175, 191 and 233.
- Nine regional buses from the timetable of the MVV: 710 from Moosach to Dachau, 232 and 233 in Unterföhring, 830 and 854 in Puchheim, 851 and 857 to 859 in
  Germering, with a group "Regional" on the start page (238 rides in all, 5744 chunks, 176 MB).
- `npm run dev` finds the files of a new data build without a restart.

## 2026-12-27

- Source code on GitHub, linked from the page about the game.
- Repository prepared for publication: the data build is a package, the page's modules are in folders, documentation in `docs/`.
- Page about the game (`ueber.html`).
- Closed joints of bus and tram, wheel housings, no flickering floor, and indicators.
- Lines on the start page in groups, with a search by number.
- Title "Mit Bus und Tram durch München"; on phones the credits take one line and open with a tap; small map on at first.
- Uploads that cannot break the published game, and only the lines near the ride are loaded.
- The last 17: 157, 159, 183, 185, 186, 190, 192 to 196, X80, O7, N74 and N79 to N81 (218 rides in all, 5671 chunks, 175 MB).
  All bus lines but the four E lines are built.
- Lines 172 (Dachau), 174 and 176 (186 rides in all, 4839 chunks, 152 MB).
- 16 more: 139, 141, 145, 149, 164, 170, 171, 173, 175, 181, 188, 189, 191, 199, N71 and N75 (180 rides in all, 4554 chunks,
  146 MB). Planning the traffic and the build of lights and names are much faster.
- 17 more bus lines: 134, 136, 140, 143, 154, 160 to 162, 165, 166, 169, 180, 182, 187, 197, X36 and N40 (146 rides in all,
  3894 chunks, 130 MB).
- Bus lines 135 and 158 with a very small bus (113 rides in all, 3480 chunks, 120 MB).
- 24 more bus lines: 16 city lines and 8 night lines, with a shorter bus on the less frequent ones (110 rides in all,
  3405 chunks, 117 MB).
- Small map.

## 2026-12-26

- Trips over a part of the route, about 900 more on a weekday.
- Line 50 also runs on Sundays and holidays, on its shorter route (64 rides in all).
- Connections from stop to stop with changes.
- Other buses on the road, and bus lines 50 to 64 (62 rides in all, 2976 chunks,
  103.2 MB).
- Bus 100 as a local trial (36 rides in all), with lane markings along its route.
- Shop names are always on; the button "Läden" is gone.
- Seasons can be chosen: light, trees and grass.
- Night lines N17, N19, N20 and N27 (34 rides in all; no new chunks were needed, 59.8 MB).
- Names of shops, restaurants and public buildings on the facades, can be switched off.
- Trams drive through the turning loops and wait there for their next trip.
- Departure displays at all platforms near the ridden line.
- The resolution recovers after slow moments.
- Shadows reach as far as the view.
- Drivers in uniform.
- First published.

## 2026-12-25

- Other trams run to the timetable.
- Light follows the time of day and season: dusk, night, lit windows, street lamps, headlight.
- Choice of day (Monday to Sunday, Feiertag) and departure; the default is the next tram in Munich time.
- Tram signals and car traffic lights.
- Street name signs (687 posts, 1531 plates).
- Start page: choose the line, then direction and stop. All 13 day lines built (12, 14, 16 to 21, 23, 25, 27
  to 29: 26 rides, 1571 chunks, 59.3 MB).
- Lines 16, 17 and 18 added (8 rides, 931 chunks, 36.4 MB). Timetable step reads `stop_times.txt` in two
  passes (70 MB of memory instead of 6 GB). All 13 day lines are estimated at about 64 MB.
- Street View button: a plain link with position and viewing direction, no API key, pauses the ride.
- Tram remodelled as the Munich P type with trailer, cab and interior.
- Licences checked, credits completed, licence page added. Code put under the MIT License.
- UI in German, choice of boarding stop, full line 19 (Pasing to St.-Veit-Straße, both directions,
  431 chunks, 17.5 MB). Added the test that nothing blocks the tram.
- Prototype: line 19, Karlsplatz to Max-Weber-Platz, with streaming, three views and 3D stop signs.
