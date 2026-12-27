# Contributing

Reports of mistakes and ideas are welcome as issues. For a wrong place in the city please say where it is: line, stop, and what is wrong. If a street, tree or shop is missing
or outdated, it can often be corrected in [OpenStreetMap](https://www.openstreetmap.org), and everybody gains from it.

## Setting up

See "Run it on your computer" in the [README](README.md). A short piece of one tram line is enough for most work on the page.

## Before a pull request

    cd web && npm test && npm run build

- Text on the page is German; code, comments and documentation are English.
- The game consists of static files only. Nothing may need a program on the server.
- What depends on the time stays a pure function of it, without drawing, in `web/src/model/`, and has a test. See [docs/architecture.md](docs/architecture.md).
- When you change the look, add a picture of before and after (`npm run screenshot`).
- When you change the data build, say whether the files in `web/public/data/` change. If they should not, compare their checksums.
- Do not add photos, logos or coats of arms, and no data without a clear licence.
- Add a line to [CHANGELOG.md](CHANGELOG.md), and update the documentation, also [docs/limitations.md](docs/limitations.md).

Contributions are published under the [MIT License](LICENSE).
