// The moment of a ride as a link, so that whoever reads a report sees the same picture again. Pure, without the page.
// This is enough because everything is a function of the ride and the clock, the other vehicles included.
import { lastStop, tripsAround, type Timetable, type Trip } from './timetable.ts'

const VIEWS = ['cab', 'seat', 'outside'] as const
export interface Moment {
  file: string                                          // of the ride; numbers in the index change with new lines
  day: number
  trip?: { start: number; first: number; last: number } // without it the ride of the file itself
  stand?: number                                        // the stop, along the whole route, where the passenger waited for this vehicle: the traffic keeps clear of it
  t: number
  view: typeof VIEWS[number]
  look: [yaw: number, pitch: number, zoom: number]
  fov: number
  date: string                                          // 2027-06-21, for sun and trees
  light?: number                                        // hour, if the light does not follow the clock
  modern?: boolean                                      // the passenger chose the modern tram
}

const round = (x: number, digits: number) => String(Number(x.toFixed(digits)))

export function toHash(m: Moment): string {
  const p: Record<string, string> = { ride: m.file.replace(/\.json$/, ''), day: String(m.day) }
  if (m.trip) p.trip = [m.trip.start, m.trip.first, m.trip.last].join('_')
  if (m.stand !== undefined) p.stand = String(m.stand)
  Object.assign(p, { t: round(m.t, 2), view: m.view, look: m.look.map(x => round(x, 3)).join('_'), fov: round(m.fov, 1), date: m.date })
  if (m.light) p.light = String(m.light)
  if (m.modern) p.tram = 'avenio'
  return '#' + new URLSearchParams(p)
}

/** null if the link does not name a moment. */
export function fromHash(hash: string): Moment | null {
  const p = new URLSearchParams(hash.replace(/^#/, '')), numbers = (key: string) => (p.get(key) ?? '').split('_').map(x => x === '' ? NaN : Number(x))
  const file = p.get('ride') ?? '', [day] = numbers('day'), [t] = numbers('t'), [fov] = numbers('fov'), look = numbers('look'), trip = numbers('trip'), [stand] = numbers('stand')
  const view = VIEWS.find(v => v === p.get('view'))
  if (!/^line_\w+$/.test(file) || !view || ![day, t, fov, ...look].every(Number.isFinite) || look.length !== 3) return null
  return {
    file: `${file}.json`, day, t, view, fov, look: look as Moment['look'], date: p.get('date') ?? '',
    ...trip.length === 3 && trip.every(Number.isFinite) ? { trip: { start: trip[0], first: trip[1], last: trip[2] } } : {},
    ...Number.isFinite(stand) ? { stand } : {},
    ...Number(p.get('light')) ? { light: Number(p.get('light')) } : {},
    ...p.get('tram') === 'avenio' ? { modern: true } : {},
  }
}

export const nameTrip = (t: Trip) => ({ start: t.start, first: t.first, last: lastStop(t) })
/** The trip of a link in the timetable; undefined if that has changed since. */
export const findTrip = (table: Timetable, day: number, { start, first, last }: NonNullable<Moment['trip']>) =>
  tripsAround(table, day).find(t => t.start === start && t.first === first && lastStop(t) === last)
