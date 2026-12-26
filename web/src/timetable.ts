// Departures for each kind of day, and which one fits the clock.
import type { LineData } from './ride.ts'

export const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag', 'Feiertag']
export interface Timetable {
  profiles: number[][]                                  // arrival and departure at every stop, s after the first departure
  lists: [departure: number, profile: number][][]       // s after midnight; beyond 24 h for trips after midnight
  days: number[]                                        // for each of DAYS an index into lists
}
export interface Trip { times: number[]; start: number }

export function trips(t: Timetable, day: number): Trip[] {
  return t.lists[t.days[day]].map(([start, p]) => ({ start, times: t.profiles[p] }))
}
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
export const departure = (t: Trip, stop: number) => t.start + t.times[2 * stop + 1]

/** The line with the times of one trip. */
export function withTrip(data: LineData, t: Trip): LineData {
  return { ...data, stops: data.stops.map((s, i) => ({ ...s, arr: t.start + t.times[2 * i], dep: t.start + t.times[2 * i + 1] })) }
}

/** Index of the first trip leaving the stop at or after a time; the first of the day if none is left. */
export function nextTrip(list: Trip[], stop: number, time: number): number {
  return Math.max(0, list.findIndex(t => departure(t, stop) >= time))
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
