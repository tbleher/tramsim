# Idea: live mode

Show the trams with their current delays, next to the present timetable mode. Not built. Findings of 2026-12-26.

## Summary

Usable delays of trams exist and can be read by the page itself. What is missing is the permission of MVV or MVG for a
public game. The official interface (TRIAS) is not open yet.

## Sources

| | MVV widget | MVG website | MVV TRIAS |
|---|---|---|---|
| Purpose | departure monitor for other websites | mvg.de itself, undocumented | documented standard (VDV 431) |
| State | works | works | "demnächst verfügbar", closed beta |
| Delays | yes | yes | not known |
| Read from another site (CORS) | yes | yes | not known |
| Positions of trams | no | no | not known |

No public GTFS-Realtime feed was found. Since March 2026 MVG gives live data to Google Maps, without public access that
we know of.

### MVV widget (preferred)

Made with the [Baukasten](https://www.mvv-muenchen.de/service-hilfe/mvv-content-fuer-entwickler/baukasten-fuer-haltestellen-abfahrtsmonitore/).
Its script (`/fileadmin/mediapool/mvv-monitor/`) asks for JSON; these queries are not documented:

    https://www.mvv-muenchen.de/?eID=departuresFinder&action=available_lines&stop_id=de:09162:1
    https://www.mvv-muenchen.de/?eID=departuresFinder&action=get_departures&stop_id=de:09162:1&requested_timestamp=UNIX&lines=BASE64

`lines` is the base64 of `&line=<stateless>` for each wanted line, `stateless` (URL-encoded) coming from the first query.
At most 40 departures, each with `line.number`, `direction`, `departureDate`, `departurePlanned`, `departureLive`
(HH:MM, no digits if unknown) and `inTime`. Whole minutes only. The widget itself refreshes every 2 to 5 minutes.

### MVG website

    https://www.mvg.de/api/bgw-pt/v3/departures?globalId=de:09162:1&limit=40&transportTypes=TRAM

Per departure: `label`, `destination`, `plannedDepartureTime`, `realtimeDepartureTime` (ms), `realtime`, `delayInMinutes`,
`cancelled`. `tripId` is not the `trip_id` of the GTFS feed (0 of 23 matched): match by line, destination and planned time.

### TRIAS

The [MVV developer page](https://www.mvv-muenchen.de/service-hilfe/mvv-content-fuer-entwickler/) announces it for places,
connections and departure boards. The server named in search results, `trias.mvv-muenchen.de`, has no DNS entry, and the
terms of use (PDF) are gone (404). How to join the beta is not said; one would have to ask MVV. TRIAS needs a key: in a
static page everybody could read it, so ask whether that is allowed.

## Measurements

On 2026-12-26 (public holiday), 10:15 to 10:20, trams at Hauptbahnhof, Max-Weber-Platz, Romanplatz, Sendlinger Tor,
Ostbahnhof and Karlsplatz:

- MVV gave a live time for 223 of 240 departures, MVG marked 14 of 140 as `realtime`.
- Both agree: whenever MVG had a live time, MVV had the same delay. In a closer look at five of the stations no tram that
  MVG marked was on time, so MVG seems to mark only trams that are early or late. The rest is not "unknown" but "0".
- Delays were -1 to 3 minutes, change from minute to minute, and exist mainly for the next 20 minutes.
- Trams due in more than about an hour have no live time.
- **Open**: whether 0 always means "seen to be on time", or also "no signal, timetable assumed". Compare again on a busy
  working day.

## Terms of use

- MVV: the developer page calls its offers free of charge within their terms, and the widget is meant for other websites.
  But the [legal notice](https://www.mvv-muenchen.de/footer/impressum/index.html) forbids public use of the contents
  without written consent, and drawing our own trams from the widget's data is not the widget. Ask MVV.
- MVG: the [legal notice](https://www.mvg.de/impressum.html) tolerates moderate private, non-commercial use without
  consent, not data mining, and may withdraw this. Contact: redaktion@mvg.de.

## If it is built

- A choice "Live" that starts now, falling back to the timetable where there is no live time or no answer.
- Positions must be estimated: delay at the next stops, applied to the planned run of the tram.
- Today every tram is a pure function of the ride time, planned once before the ride (`web/src/model/traffic.ts`), and so are
  the traffic lights and departure displays. Live delays change during the ride, so this needs re-planning with smooth
  corrections. Skipping ahead and time lapse make no sense in live mode.
- Ask rarely: only stations near the tram, no more often than the widget (every 2 minutes) unless agreed otherwise, and
  not at all while the page is hidden.
- Credit the source and update `web/public/lizenzen.html`; mention there that the browser contacts mvv-muenchen.de (or mvg.de).
