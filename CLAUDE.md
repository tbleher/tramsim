# Tram simulation Munich

Ride a Munich tram or bus through a 3D city in the browser. Three.js client in `web/`, Python data pipeline in `tools/`. See `README.md` for setup and
overview. How everything works, and why, is in the architecture notes, which belong to these instructions:

@docs/architecture.md

## Working rules

- **Commit automatically after each change**, without asking. Run the checks below first. Do not push unless asked.
- **Keep the documentation up to date**: record every significant change in `CHANGELOG.md`, and features, architecture, data and decisions in
  `docs/architecture.md` (changes to the files also in `docs/data-format.md`). Limitations go to `docs/limitations.md`: add new ones, remove those that
  are solved. `web/public/ueber.html` tells the users what is real and what is guessed; keep it true.
- All text in the user interface is **German**. Code, comments and documentation are English.
- The server only serves static files. Never add anything that needs a running program there. The one exception is `/fehlerbericht`, which other games use too.
- Do not commit `raw/`, `web/public/data/` or `web/dist/` (large, generated), nor `tools/deploy.env`.
- **Publish only when the user says so** (`tools/deploy_web.sh`, live at `https://spiele.fam-bleher.de/tram/`). It touches only that folder.
- No photo, logo or coat of arms is copied into the game; keep it that way.
- The footer wording "(Daten verändert)" and its links are required by the licences (on phones behind a line with the names of the sources, one tap
  away). Keep them, `web/public/lizenzen.html` and the table in `README.md` up to date when adding a data source or library.

## Checks

    cd web && npm test && npm run build

The tests also check the built data: timing, slopes, chunk files, and that nothing blocks the vehicles. They skip those parts if no data was built, or only
some lines. After changes to rendering, also look at screenshots in Chrome (`npm run screenshot`). After changes to the data build that should not change its
result, compare checksums of `web/public/data/` before and after.
