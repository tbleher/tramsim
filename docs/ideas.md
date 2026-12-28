# Ideas: more open data

What else could make the city more real, looked up on 2026-12-28. Nothing here is built. What is missing or wrong today is in [limitations.md](limitations.md).

Numbers from OpenStreetMap (OSM) are for the rectangle 48.05–48.26 N, 11.36–11.72 E, not only for the surroundings of the lines.
Measure the frame rate after each step, above all on phones.

## First: one package from OSM

All of it can be seen on every ride, has simple shapes, and can be drawn as instances.

| What | OSM | Today |
|---|---|---|
| Street lamps | `highway=street_lamp`, 30,904 | invented, one every 32 m above the track. Mapped street by street: only 23 % of the way of the trams and 34 % of the buses has a mapped lamp within 30 m, so the invented ones have to stay elsewhere |
| Crossings | `highway=crossing`, 18,635 of all types; zebra stripes and islands by their other tags | none |
| Street furniture | `amenity=bench` 21,556, `waste_basket` 9,697, `bicycle_parking` 7,419, `post_box` 983; `barrier=bollard` 4,977 | none |
| Shelters at stops | `shelter` and `bench` at stops; most stops are areas, not points (in the centre 218 of 260 `highway=bus_stop`, shelter at 154), and those of trams are `public_transport=platform`; `amenity=shelter` 2,127, in the centre nearly all at stops and with their outline | none |

## Then

- **Hedges, fences, walls**: `barrier=hedge` 7,359, `fence` 9,202, `wall` 5,421, `retaining_wall` 911. Most useful in the suburbs, where houses stand on open ground.
- **Parked cars**: the city's data set `opendata_ruhver_parkseiten_line` has 14,371 sides of streets as lines, with the number of places (`angebot`) and the rule. Many
  objects to draw.
- **Colours and storeys of buildings**: of 295,723 buildings in OSM 119,202 have `building:levels`, 33,028 `roof:colour`, 17,410 `building:colour`, 6,068
  `building:material`. Windows at night could follow the storeys. They have to be matched with the LoD2 buildings.
- **Fields and allotments**: `landuse=farmland` 1,308, `allotments` 308, for the lines that leave the city.
- **Landmarks**: `amenity=fountain` 723, `tourism=artwork` 972, `historic=memorial` 1,027, `railway=subway_entrance` 636, `building:part` 9,783.
- **Masts of the overhead line**: `power=catenary_mast`, only 589, most would still be guessed.
- **Recycling points**: `awm_container_opendata`, 867 with the number of containers.
- **Names of streets explained**: `erlaeuterung_strassennamen`, 6,302, some with the text. Could be shown when passing.
- **Traffic lights**: `lsa_opendata`, 1,186 places, to check those from OSM.
- **Building sites**: `baustellen_4_weeks_opendata`, 4,136 entries with parking bans; out of date quickly.

The city's data sets are at `https://opendata.muenchen.de/dataset/<name>`, most as CSV and GeoJSON in the same coordinates as ours (EPSG:25832).

## Bigger

- **Heights of trees, and trees missing in OSM**: Bavaria's surface model of 20 cm, `https://download1.bayernwolke.de/a/dom20/DOM/32690_5334_20_DOM.tif`, about 48 MB per km².
- **Colours of roofs**: its aerial pictures of 20 cm, `https://download1.bayernwolke.de/a/dop20/data/32690_5334.tif`, about 73 MB per km².
  For the whole area both are tens of gigabytes to download; the game itself would hardly grow, as only heights and colours are kept.
- **Weather of today**: [Bright Sky](https://brightsky.dev/) gives the data of the German weather service as JSON without a key. The game has no rain, snow or clouds yet, and the
  browser of every player would ask another server, which it does not do now (say so in `ueber.html`). Whether a page may ask it directly (CORS) is not checked.

## Looked for and not found

An open register of trees or street lamps of the city, and open live data or numbers of passengers from MVG or MVV.

## Licences

- OSM is credited already.
- The city's data: Datenlizenz Deutschland – Namensnennung 2.0. Needs a credit of its own in the footer, in `lizenzen.html` and in the table in `README.md`.
- Bavaria's data: some products are CC BY-ND, which does not allow changed versions. Check the surface model and the aerial pictures before using them.
- Weather: terms of the Deutscher Wetterdienst, not checked.
