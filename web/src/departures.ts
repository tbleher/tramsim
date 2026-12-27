// What the departure displays at the stops show, and where they stand. Pure maths, planned together with the other trams.
import { Track, type Ride } from './ride.ts'
import { lengthOf, railOf, type LineFiles, type Traffic } from './traffic.ts'
import { departure, destination, lastStop, serves, tripsAround } from './timetable.ts'

const SAME = 30                     // m; stops of the same name and direction this close share their departures
const SPOT = 8                      // m; but trams that stop further apart than this get displays of their own
const REACH = 170                   // m from our track; platforms further away cannot be seen
const AFTER = 100 * 60              // s; departures this long after the end of the ride are still listed

export type Place = [x: number, y: number, z: number, heading: number]       // heading of the trams, radians from east
export interface Platform {
  name: string
  x: number; y: number
  ahead?: Place                     // before the front of a standing tram, across the track
  beside: [place: Place, side: 1 | -1][]     // facing the track; 1: stands on the right of it
  next: [time: number, line: number, to: string][]      // s after midnight, index of the line, destination; in order
}

export function planPlatforms(files: LineFiles[], mine: number, ride: Ride, day: number, traffic: Pick<Traffic, 'shifts' | 'punctual'>): Platform[] {
  const tracks = files.map(f => railOf(f.data).track), rails = files.map(f => railOf(f.data).rail), me = rails[mine]
  const heading = (t: Track, s: number) => { const a = t.point(s - 5), b = t.point(s + 5); return Math.atan2(b.y - a.y, b.x - a.x) }
  type Group = { name: string; line: number; s: number; x: number; y: number; a: number; calls: [line: number, stop: number][] }
  const groups: Group[] = []
  files.forEach(({ data }, line) => data.stops.forEach((stop, i) => {
    const p = tracks[line].point(stop.s), a = heading(tracks[line], stop.s)
    let far = true
    for (let k = 0; k < me.x.length && far; k += 25) far = Math.hypot(me.x[k] - p.x, me.y[k] - p.y) > REACH
    if (far) return
    const g = groups.find(g => g.name === stop.name && Math.hypot(g.x - p.x, g.y - p.y) < SPOT && Math.cos(g.a - a) > .7)
    if (g) g.calls.push([line, i])
    else groups.push({ name: stop.name, line, s: stop.s, x: p.x, y: p.y, a, calls: [[line, i]] })
  }))

  const lists = files.map(f => tripsAround(f.table, day)), shift = new Map(traffic.shifts.map(([l, start, profile, by]) => [`${l} ${start} ${profile}`, by]))
  const posts = (ride.data.lights ?? []).flatMap(l => [l.at, ...l.cars.map(c => [c[0], c[1], c[2]])])
  const out: Platform[] = []
  for (const g of groups) {
    const next: Platform['next'] = []
    const calls = groups.filter(o => o.name === g.name && Math.hypot(o.x - g.x, o.y - g.y) < SAME && Math.cos(o.a - g.a) > .7).flatMap(o => o.calls)
    for (const [line, stop] of calls) {
      const sign = { headsign: files[line].data.headsign, stops: files[line].data.stops.map(s => s.name) }
      for (const t of lists[line]) {
        if (!serves(t, stop) || stop === lastStop(t) && !t.beyond) continue     // passes elsewhere, or ends here
        const profile = files[line].table.profiles.indexOf(t.times), late = traffic.punctual[`${line} ${profile}`]?.[stop - t.first] ?? 0
        const time = departure(t, stop) + late + (shift.get(`${line} ${t.start} ${profile}`) ?? 0)
        if (time > ride.start && time < ride.start + ride.duration + AFTER) next.push([time, line, destination(sign, t)])
      }
    }
    if (!next.length) continue
    next.sort((a, b) => a[0] - b[0])

    // a free spot beside the platform track, clear of all rails and of the traffic lights
    const near: [number, number][] = []
    for (const r of rails) for (let i = 0; i < r.x.length; i++) {
      const d = Math.max(Math.abs(r.x[i] - g.x), Math.abs(r.y[i] - g.y))
      if (d < 60) near.push([r.x[i], r.y[i]])
      else i += Math.max(0, Math.floor(d - 60) - 1)       // points are 1 m apart: none nearer until there
    }
    const spot = (along: number[], half: number, side: 1 | -1): Place | null => {
      for (const off of [3.7, 4.2, 3.3, 4.8, 5.5, 3]) for (const d of along) {
        const p = tracks[g.line].point(g.s + d), a = heading(tracks[g.line], g.s + d), x = p.x + Math.sin(a) * off * side, y = p.y - Math.cos(a) * off * side
        if (near.every(q => Math.hypot(q[0] - x, q[1] - y) > 1.7 + half) && posts.every(q => Math.hypot(q[0] - x, q[1] - y) > .5 + half)) return [x, y, p.z, a]
      }
      return null
    }
    // right of the track where the doors are, else on the left; each display for itself
    const front = lengthOf(files[g.line].data) / 2, sides = [1, -1] as const
    const first = (along: number[], half: number) => { for (const side of sides) { const at = spot(along, half, side); if (at) return { at, side } } }
    const ahead = first([front + 4.5, front + 6, front + 7.5, front + 3, front + 9, front + 11], .95),
      // one for the seats of the tram that stands here, one further back for those of a tram on the opposite side
      beside = [first([8.5, 7, 10, 5, 12, 2], .1), first([-12, -10.5, -13.5, -9, -15], .1)].flatMap(b => b ? [[b.at, b.side] as [Place, 1 | -1]] : [])
    for (const p of [ahead?.at, ...beside.map(b => b[0])]) if (p) posts.push([p[0], p[1], p[2]])      // the next ones keep clear of these
    if (ahead || beside.length) out.push({ name: g.name, ahead: ahead?.at, beside, x: g.x, y: g.y, next })
  }
  return out
}

/** The next departures at a moment, in whole minutes. */
export function nextAt(p: Platform, clock: number, rows: number): { minutes: number; line: number; to: string }[] {
  const out: { minutes: number; line: number; to: string }[] = []
  for (const [time, line, to] of p.next) {
    if (time < clock) continue
    const minutes = Math.floor((time - clock) / 60)
    if (out.length === rows || minutes > 99) break
    out.push({ minutes, line, to })
  }
  return out
}

/** Plans made with only some of the lines: put in the places these have among all lines. */
export function renumber(near: number[], traffic: Traffic, platforms: Platform[]) {
  for (const run of traffic.runs) run.line = near[run.line]
  for (const shift of traffic.shifts) shift[0] = near[shift[0]]
  traffic.punctual = Object.fromEntries(Object.entries(traffic.punctual).map(([key, late]) => { const [line, profile] = key.split(' '); return [`${near[+line]} ${profile}`, late] }))
  for (const p of platforms) for (const n of p.next) n[1] = near[n[1]]
}
