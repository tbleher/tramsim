// Which trams and buses lead from one stop to another? Pure maths on the timetables, no rendering.
//
// The search goes round by round (RAPTOR): the first round finds what one vehicle reaches, the second what two reach, and so on.
import type { Index } from './format.ts'
import { arrival, departure, lastStop, serves, trips, type Timetable, type Trip } from './timetable.ts'

const VEHICLES = 4                  // at most, so three changes
const CHANGE = 60                   // s to get off and on again, besides the walk
const WALK = 300, WALK_SAME = 450   // m as the crow flies between stops with different names and with the same name
const DETOUR = 1.3, PACE = 1.2      // way on the streets compared with the crow's; m/s
const WINDOW = 3600                 // s; departures this long after the first possible one are compared
const WORTH = 180                   // s a further change has to save
const MOST = 5, ALIKE = 3           // connections offered, and those with the same lines among them

export interface Leg {
  line: number                      // index of the ride
  trip: Trip
  from: number; to: number          // stops of the route, see Trip
  walk: number                      // m on foot to its first stop, from where the last vehicle or the passenger stopped
}
export interface Journey {
  legs: Leg[]
  walk: number                      // m on foot after the last vehicle
  leave: number; arrive: number     // s after midnight, with the walks at both ends
}

export const walkTime = (m: number) => m / PACE

interface Place { name: string; x: number; y: number; calls: [route: number, stop: number][] }
/** A part of a line, or all of it: only trips that end alike can be compared by which one comes first. */
interface Route { line: number; first: number; last: number }
interface Label { time: number; line: number; trip: Trip; from: number; to: number; foot: number }      // foot: place left on foot, or -1

export class Network {
  readonly names: string[]
  private places: Place[] = []
  private placeOf: number[][]                                   // for each ride and stop
  private feet: [place: number, metres: number][][]             // ways on foot from each place, the shortest first
  private day = -1
  private boards: { times: number[]; trips: Trip[] }[][] = []   // departures of the day, for each route and stop of the line
  private routes: Route[] = []
  private lines: Index['lines']
  private tables: Timetable[]

  constructor(lines: Index['lines'], tables: Timetable[]) {
    this.lines = lines
    this.tables = tables
    lines.forEach((_, line) => tables[line].profiles.forEach((times, k) => {
      const first = tables[line].first?.[k] ?? 0, last = first + times.length / 2 - 1
      if (!this.routes.some(r => r.line === line && r.first === first && r.last === last)) this.routes.push({ line, first, last })
    }))
    this.placeOf = lines.map((l, line) => l.stops.map((name, stop) => {
      const [x, y] = l.at[stop]
      let i = this.places.findIndex(p => p.name === name && Math.hypot(p.x - x, p.y - y) < 5)
      if (i < 0) i = this.places.push({ name, x, y, calls: [] }) - 1
      this.routes.forEach((r, k) => { if (r.line === line && stop >= r.first && stop <= r.last) this.places[i].calls.push([k, stop]) })
      return i
    }))
    this.feet = this.places.map((p, i) => this.places.flatMap((q, k): [number, number][] => {
      const d = Math.hypot(p.x - q.x, p.y - q.y)
      return k !== i && d < (p.name === q.name ? WALK_SAME : WALK) ? [[k, Math.round(d * DETOUR)]] : []
    }).sort((a, b) => a[1] - b[1]))
    this.names = [...new Set(lines.flatMap(l => l.stops))].sort((a, b) => a.localeCompare(b, 'de'))
  }

  /** The best connections leaving at or after a time (s after midnight; beyond 24 h in the night after the day). */
  find(from: string, to: string, day: number, time: number): Journey[] {
    if (from === to) return []
    this.setDay(day)
    // the stop itself and those a short walk away; one can choose the platform, so that is no walk
    const start = new Map<number, number>()
    this.places.forEach((p, i) => { if (p.name === from) start.set(i, 0) })
    for (const i of [...start.keys()]) for (const [k, m] of this.feet[i])
      if (this.places[k].name !== from && this.places[k].name !== to) start.set(k, Math.min(m, start.get(k) ?? Infinity))

    const first = this.search(start, to, time)
    if (!first.length) return []
    const leaving = new Set<number>()
    const last = Math.min(...first.map(j => j.leave)) + WINDOW
    for (const [i, m] of start) for (const [route, stop] of this.places[i].calls)
      for (const d of this.boards[route][stop].times) if (d - walkTime(m) >= time && d - walkTime(m) <= last) leaving.add(d - walkTime(m))
    const all = [...leaving].sort((a, b) => a - b).flatMap(t => this.search(start, to, t))
    const changes = (j: Journey) => j.legs.length
    const better = (a: Journey, b: Journey) => a.leave >= b.leave && changes(a) <= changes(b) && a.arrive <= b.arrive + WORTH * (changes(b) - changes(a))
    const kept: Journey[] = []
    for (const j of all.sort((a, b) => a.arrive - b.arrive || changes(a) - changes(b) || onFoot(a) - onFoot(b) || b.leave - a.leave))
      if (!all.some(o => better(o, j) && !better(j, o)) && !kept.some(o => better(o, j))) kept.push(j)
    const quickest = Math.min(...kept.map(j => j.arrive - j.leave))
    const route = (j: Journey) => j.legs.map(({ line }) => this.lines[line].line + this.lines[line].to).join()
    return kept.filter((j, i) => j.arrive - j.leave <= 2 * quickest + 900 && kept.slice(0, i).filter(k => route(k) === route(j)).length < ALIKE).slice(0, MOST)
  }

  private setDay(day: number) {
    if (day === this.day) return
    this.day = day
    const all = this.tables.map(t => trips(t, day))
    this.boards = this.routes.map(({ line, first, last }) => {
      const list = all[line].filter(t => t.first === first && lastStop(t) === last)
      return this.lines[line].stops.map((_, stop) => {
        if (stop < first || stop >= last) return { times: [], trips: [] }       // nobody gets on at the end
        const sorted = [...list].sort((a, b) => departure(a, stop) - departure(b, stop))
        return { times: sorted.map(t => departure(t, stop)), trips: sorted }
      })
    })
  }

  /** For one time of leaving: the earliest arrival with one vehicle, with two, ... as far as more vehicles are faster. */
  private search(start: Map<number, number>, to: string, time: number): Journey[] {
    const n = this.places.length, best = new Float64Array(n).fill(Infinity), rounds: (Label | undefined)[][] = [], out: Journey[] = []
    let before = new Map<number, number>([...start].map(([i, m]) => [i, time + walkTime(m)])), goal = Infinity
    for (let round = 0; round < VEHICLES && before.size; round++) {
      const labels: (Label | undefined)[] = new Array(n), rides: number[] = [], routes = new Map<number, number>()
      for (const i of before.keys()) for (const [route, stop] of this.places[i].calls) routes.set(route, Math.min(stop, routes.get(route) ?? Infinity))
      for (const [route, first] of routes) {
        const { line, last } = this.routes[route]
        let trip: Trip | undefined, from = 0
        for (let stop = first; stop <= last; stop++) {
          const place = this.placeOf[line][stop], ready = before.get(place)
          if (trip) {
            const t = arrival(trip, stop)
            if (t < best[place] && t < goal) {
              if (!labels[place]) rides.push(place)
              labels[place] = { time: t, line, trip, from, to: stop, foot: -1 }
              best[place] = t
            }
          }
          if (ready === undefined || stop === last) continue
          const next = this.next(route, stop, ready + (round ? CHANGE : 0))
          if (next && (!trip || departure(next, stop) < departure(trip, stop))) { trip = next; from = stop }
        }
      }
      const byRide = rides.map(i => [i, labels[i]!] as const)
      for (const [i, l] of byRide) for (const [k, m] of this.feet[i]) {
        const t = l.time + walkTime(m)
        if (t < best[k] && t < goal) { labels[k] = { ...l, time: t, foot: i }; best[k] = t }
      }
      rounds.push(labels)
      before = new Map()
      let end = -1
      labels.forEach((l, i) => {
        if (!l) return
        before.set(i, l.time)
        if (this.places[i].name === to && l.time < goal) { goal = l.time; end = i }
      })
      if (end >= 0) out.push(this.trace(rounds, end, start))
    }
    return out
  }

  private next(route: number, stop: number, time: number): Trip | undefined {
    const { times, trips } = this.boards[route][stop]
    let lo = 0, hi = times.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < time) lo = m + 1; else hi = m }
    return trips[lo]
  }

  private trace(rounds: (Label | undefined)[][], end: number, start: Map<number, number>): Journey {
    const legs: Leg[] = []
    let place = end, walk = 0
    for (let r = rounds.length - 1; r >= 0; r--) {
      const l = rounds[r][place]!, metres = l.foot < 0 ? 0 : this.metres(l.foot, place)
      if (legs.length) legs[0].walk = metres; else walk = metres
      legs.unshift({ line: l.line, trip: l.trip, from: l.from, to: l.to, walk: 0 })
      place = this.placeOf[l.line][l.from]
    }
    legs[0].walk = start.get(place)!
    for (let i = 1; i < legs.length; i++) this.easier(legs[i - 1], legs[i])
    const last = legs[legs.length - 1]
    return { legs, walk, leave: departure(legs[0].trip, legs[0].from) - walkTime(legs[0].walk), arrive: arrival(last.trip, last.to) + walkTime(walk) }
  }
  private metres(a: number, b: number) { return a === b ? 0 : this.feet[a].find(f => f[0] === b)?.[1] ?? Infinity }

  /** Change between the same two vehicles where the walk is shortest. */
  private easier(a: Leg, b: Leg) {
    let walk = b.walk
    const { from: start } = a, { to: end } = b
    for (let i = start + 1; serves(a.trip, i); i++) for (let k = b.trip.first; k < end; k++) {
      const m = this.metres(this.placeOf[a.line][i], this.placeOf[b.line][k])
      if (m < walk && arrival(a.trip, i) + walkTime(m) + CHANGE <= departure(b.trip, k)) { walk = b.walk = m; a.to = i; b.from = k }
    }
  }
}
const onFoot = (j: Journey) => j.legs.reduce((sum, l) => sum + l.walk, j.walk)

/** The stop meant by what was typed: its name, or the first one that begins with it or contains it; umlauts may be spelt out. */
export function stopNamed(names: string[], typed: string): string | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/str\b\.?/g, 'strasse').replace(/[^a-z0-9]+/g, ' ').trim()
  const want = plain(typed), list = names.map(plain)
  if (!want) return undefined
  const i = [(s: string) => s === want, (s: string) => s.startsWith(want), (s: string) => (' ' + s).includes(' ' + want), (s: string) => s.includes(want)]
    .map(f => list.findIndex(f)).find(i => i >= 0)
  return i === undefined ? undefined : names[i]
}
