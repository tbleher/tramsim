// Departures for each kind of day, and which one fits the clock.
import type { LineData } from './ride.ts'

export const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag', 'Feiertag']
export interface Timetable {
  profiles: number[][]                                  // arrival and departure at every stop served, s after the first departure
  first?: number[]                                      // for each profile the stop of the route where it begins; 0 without this
  beyond?: (string | 0)[]                               // for each profile the destination, if the vehicle leaves the built route and goes on
  lists: [departure: number, profile: number][][]       // s after midnight; beyond 24 h for trips after midnight
  days: number[]                                        // for each of DAYS an index into lists
}
/** Stops are counted along the route everywhere; a trip may serve only a part of them, from `first` on. */
export interface Trip { times: number[]; start: number; first: number; beyond?: string }

export const tripOf = (t: Timetable, profile: number, start: number): Trip =>
  ({ start, times: t.profiles[profile], first: t.first?.[profile] ?? 0, beyond: t.beyond?.[profile] || undefined })
export function trips(t: Timetable, day: number): Trip[] {
  return t.lists[t.days[day]].map(([start, p]) => tripOf(t, p, start))
}
/** The last stop a trip serves on the built route. */
export const lastStop = (t: Trip) => t.first + t.times.length / 2 - 1
export const serves = (t: Trip, stop: number) => stop >= t.first && stop <= lastStop(t)
/** What the vehicle has on its sign. */
export const destination = (line: { headsign: string; stops: string[] }, t: Trip) =>
  t.beyond ?? (lastStop(t) === line.stops.length - 1 ? line.headsign : line.stops[lastStop(t)])
/** Trips of a day with those of the night before and of the next morning, all on the clock of that day, in order.
 *  Which weekday a holiday falls on is not known: ordinary weekdays are taken around it. */
export function tripsAround(t: Timetable, day: number): Trip[] {
  const before = day === 7 ? 0 : (day + 6) % 7, after = day === 7 ? 0 : (day + 1) % 7
  return [
    ...trips(t, before).filter(x => x.start >= 86400).map(x => ({ ...x, start: x.start - 86400 })),
    ...trips(t, day),
    ...trips(t, after).map(x => ({ ...x, start: x.start + 86400 })),
  ]
}
/** Departure at a stop, s after midnight of the day the trip belongs to. */
export const departure = (t: Trip, stop: number) => t.start + t.times[2 * (stop - t.first) + 1]
export const arrival = (t: Trip, stop: number) => t.start + t.times[2 * (stop - t.first)]

/** The line with the times of one trip, and only the stops it serves. */
export function withTrip(data: LineData, t: Trip): LineData {
  const whole = lastStop(t) === data.stops.length - 1 && !t.beyond
  return { ...data, headsign: destination({ headsign: data.headsign, stops: data.stops.map(s => s.name) }, t), beyond: !!t.beyond, turn: whole ? data.turn : undefined,
    stops: data.stops.slice(t.first, lastStop(t) + 1).map((s, i) => ({ ...s, arr: t.start + t.times[2 * i], dep: t.start + t.times[2 * i + 1] })) }
}

/** For each stop of a line its place in a variant that leaves some of them out, or -1. */
export function sameStops(all: string[], some: string[]): number[] {
  let next = 0
  return all.map(name => name === some[next] ? next++ : -1)
}

/** Name of the night in which a trip after midnight runs, '' for all others. */
export const nightOf = (time: number, day: number) => time < 86400 ? '' : day === 7 ? 'Nacht danach' : `Nacht auf ${DAYS[(day + 1) % 7]}`

const DAWN = 4.5 * 3600             // s; the first day trams leave now, the last night trams are on their way
/** Kind of day and time in Munich. The time before DAWN belongs to the day before, as in the timetable. */
export function munichNow(now = new Date()): { day: number; time: number; date: Date } {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    .formatToParts(now).map(p => [p.type, Number(p.value)]))
  const night = (part.hour * 60 + part.minute) * 60 < DAWN, date = new Date(Date.UTC(part.year, part.month - 1, part.day - (night ? 1 : 0)))
  return { date, day: isHoliday(date) ? 7 : (date.getUTCDay() + 6) % 7, time: (part.hour + (night ? 24 : 0)) * 3600 + part.minute * 60 + part.second }
}

/** Public holidays in Munich; the date is read in UTC. */
export function isHoliday(date: Date): boolean {
  const y = date.getUTCFullYear(), key = `${date.getUTCMonth() + 1}-${date.getUTCDate()}`
  if (['1-1', '1-6', '5-1', '8-15', '10-3', '11-1', '12-25', '12-26'].includes(key)) return true
  // Easter Sunday (Gauss, in the form of Meeus)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114
  const easter = Date.UTC(y, Math.floor(n / 31) - 1, n % 31 + 1)
  return [-2, 1, 39, 50, 60].includes((date.getTime() - easter) / 864e5)
}
