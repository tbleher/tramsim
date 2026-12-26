# Idea: live mode

Show the trams with their current delays, next to the present timetable mode. Not built. Findings of 2026-12-26.

## Data source

The departure monitor of mvg.de uses an undocumented JSON interface:

    https://www.mvg.de/api/bgw-pt/v3/locations?query=Karlsplatz&locationTypes=STATION
    https://www.mvg.de/api/bgw-pt/v3/departures?globalId=de:09162:1&limit=40&transportTypes=TRAM

- It answers with `access-control-allow-origin: *`, so the page can ask it directly and our server stays static.
- Per departure: `label` (line), `destination`, `plannedDepartureTime` and `realtimeDepartureTime` (ms), `realtime`
  (false: only the timetable), `delayInMinutes` (missing without live data), `cancelled`, `stopPointGlobalId`, `tripId`.
- `tripId` is not the `trip_id` of the GTFS feed: 0 of 23 matched. Match by line, destination and planned time.
- No positions of vehicles there, and no public GTFS-Realtime feed found. Since March 2026 MVG gives live data to Google
  Maps, but we found no public access to that. MVV offers a documented interface (TRIAS); not examined, its terms could
  not be read (the PDF link returned a web page).

## Coverage: the open question

Measured once, on 2026-12-26 (public holiday) around 10:15, next departures of trams:

| Station | with live time |
|---|---|
| Hauptbahnhof | 0 of 14 |
| Max-Weber-Platz | 0 of 16 |
| Romanplatz | 1 of 20 |
| Sendlinger Tor | 1 of 12 |
| Ostbahnhof | 0 of 6 |
| Karlsplatz | 1 of 23 |

All three were 1 minute late. Even trams due within two minutes mostly had none, while some U-Bahn trains and buses had
live times. The holiday may be the reason. **Measure again on a normal working day before building anything.**

## Terms of use

The [legal notice of mvg.de](https://www.mvg.de/impressum.html) says that processing their data needs explicit consent;
moderate private, non-commercial use is tolerated, data mining is not, and this can be withdrawn. A public game is a grey
area: ask MVG first (redaktion@mvg.de). The interface can also change at any time.

## If it is built

- A choice "Live" that starts now, falling back to the timetable where there is no live time or no answer.
- Positions must be estimated: delay at the next stops, applied to the planned run of the tram.
- Today every tram is a pure function of the ride time, planned once before the ride (`web/src/traffic.ts`), and so are
  the traffic lights and departure displays. Live delays change during the ride, so this needs re-planning with smooth
  corrections. Skipping ahead and time lapse make no sense in live mode.
- Ask rarely: only stations near the tram, about every 30 s or slower, and not at all while the page is hidden.
- Credit MVG as the source and update `web/public/lizenzen.html`; mention there that the browser contacts mvg.de.
