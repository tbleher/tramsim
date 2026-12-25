# Tram simulation Munich

Ride a Munich tram line through a 3D city in the browser. Three.js client in `web/`, Python data pipeline in
`tools/`. See `README.md` for setup, deployment and file overview.

## Working rules

- **Commit automatically after each change**, without asking. Run the checks below first. Do not push unless asked.
- **Keep this file up to date**: record every significant change here (features, architecture, data, decisions).
- All text in the user interface is **German**. Code, comments and documentation are English.
- The server only serves static files. Never add anything that needs a running program there.
- Do not commit `raw/`, `web/public/data/` or `web/dist/` (large, generated).

## Checks

    cd web && npm test && npm run build

The tests also check the built data: timing, slopes, chunk files, and that nothing blocks the tram. They skip those
parts if no data was built. After changes to rendering, also look at screenshots in Chrome.

## Decisions and things to know

- Coordinates: UTM32 (EPSG:25832) minus an origin; x east, y north, z height. three.js uses (x, z, -y).
- The chunk format is defined twice: `write_chunk()` in `tools/build_data.py` and `web/src/format.ts`. Change both,
  and rebuild the data.
- Chunks are gzip files unpacked in the page, so the web server needs no configuration.
- The tram's position is a pure function of time (`web/src/ride.ts`), planned from the timetable.
- The track comes from the OSM route relation, checked against the MVG shape, smoothed with a spline.
- Bridges and underpasses (`Bridges` in `tools/build_data.py`). DGM1 has no bridges and LoD2 models them as solid
  blocks (function code 53001).
  - Tram on the bridge: own deck between the abutments, LoD2 block removed. OSM sometimes tags only a tunnel for what
    passes below; then the LoD2 footprint is used.
  - Bridge above the tram: no own deck, LoD2 block thinned to a slab, ground below levelled.
  - Tram in an underpass (`tunnel=yes`): DGM1 shows the embankment on top, so it is dug out and gets a lid.
  - Other buildings across the track are opened up to a clear height.
- Chunk positions are int16 at 1/64 m, so nothing may reach more than 512 m out of its chunk; huge roofs are cut up.
- Parsed LoD2 tiles are cached as `raw/lod2/*.pickle`; raise `PARSER` when changing `parse_tile()`.
- The build writes to `web/public/data.new` and swaps at the end. Check its exit code, not only its output.
- The terrain is processed tile by tile and OSM is queried in strips, to keep memory and queries small.
- The tram is a Munich P 3.16 with p 3.17 trailer (`web/src/ptype.ts`), modelled in code from published dimensions and
  photos. No photo, logo or coat of arms is copied; keep it that way. The body is a surface in (u, y), u running round the
  outline, with real window openings. Avoid three's `ShapeGeometry` on it: it drops points along curved parts.
- Downloads are checked for full length; a short file must never stay in the `raw/` cache.
- The code is MIT licensed (`LICENSE`); `web/src/signfont.json` (SIL OFL) and the city data are not covered by it.
- Licences, checked 2026-12-25: LoD2, DGM1 and the MVG feed are CC BY 4.0, OpenStreetMap is ODbL (share-alike). The
  footer wording "(Daten verändert)" and the links are required; keep them, and `web/public/lizenzen.html`, up to date
  when adding a data source or library. Details in `README.md`.

## Status and history

- 2026-12-25: Prototype: line 19, Karlsplatz to Max-Weber-Platz, with streaming, three views and 3D stop signs.
- 2026-12-25: UI in German, choice of boarding stop, full line 19 (Pasing to St.-Veit-Straße, both directions,
  431 chunks, 17.5 MB). Added the test that nothing blocks the tram.
- 2026-12-25: Licences checked, credits completed, licence page added. Code put under the MIT License.
- 2026-12-25: Tram remodelled as the Munich P type with trailer, cab and interior.
- 2026-12-25: Street View button: a plain link with position and viewing direction, no API key, pauses the ride.

Known limits: about 30 fps at 1080p on integrated graphics in dense areas; the outside camera can clip into buildings;
some side tracks have kinks; only tested in Chrome; only line 19 has been built.
