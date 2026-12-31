// The other trams around a ride. Pure maths: everything is planned before the ride, nothing reacts during it.
//
// All trams follow the timetable, which is only good to half a minute, so some would touch where lines share or
// cross tracks. Such a tram runs a little earlier or later all day; the passenger's own tram never changes.
import { Ride, Track, type LineData } from './ride.ts'
import { lastStop, tripOf, tripsAround, withTrip, type Timetable } from './timetable.ts'

export const TRAM_LENGTH = 33.4, BUS_LENGTH = 18.1, SOLO_LENGTH = 12, MINI_LENGTH = 8
export type Size = 'tram' | 'bus' | 'solo' | 'mini'
type Sized = { bus?: boolean; solo?: boolean; mini?: boolean }
const LENGTHS: Record<Size, number> = { tram: TRAM_LENGTH, bus: BUS_LENGTH, solo: SOLO_LENGTH, mini: MINI_LENGTH }
export const sizeOf = (data: Sized): Size => data.mini ? 'mini' : data.solo ? 'solo' : data.bus ? 'bus' : 'tram'
export const lengthOf = (data: Sized | Size) => LENGTHS[typeof data === 'string' ? data : sizeOf(data)]
export const SIGHT = 650            // m; the haze hides everything further away
const TICK = 2                      // s between the moments that are compared
export const GAP = 5                       // m kept free before and behind a tram
const WIDTH = 2.3, WIDE = 2.45       // m; tracks closer than this cannot be used by two trams at once; with a bus
const NEAR = 300                    // m; closer than this no two trams may touch
const SHIFTS = [0, ...Array.from({ length: 15 }, (_, i) => [10 * (i + 1), -10 * (i + 1)]).flat()]
const LAYOVER = 25 * 60             // s; a tram that would wait longer for its next trip goes elsewhere
export const STEP = .5              // s between samples of a run

export interface LineFiles { data: LineData; table: Timetable }
/** One way of driving a line: distance along the track every STEP seconds. */
export interface Run { line: number; headsign: string; s: Float32Array }
/** start: clock time of the run's first sample; since: from when it already waits at the first stop. */
export interface OtherTram { run: number; start: number; since?: number }
export interface Traffic {
  runs: Run[]; trams: OtherTram[]
  passes: [from: number, to: number][][]                            // per traffic light of the ride, in ride time
  dropped: number; shifted: number
  shifts: [line: number, start: number, profile: number, by: number][]               // trams that do not run at their planned time
  punctual: Record<string, number[]>                                // "line profile": how late a run leaves each stop, s
}

/** Distance along the track at a moment, or NaN if the tram is not in service. */
export function whereabouts(run: Run, start: number, clock: number, since = start): number {
  const u = (clock - start) / STEP, i = Math.floor(u)
  if (u < 0) return clock >= since ? run.s[0] : NaN
  if (i + 1 >= run.s.length) return NaN
  return run.s[i] + (run.s[i + 1] - run.s[i]) * (u - i)
}

/** Points along the middle of a vehicle, as offsets from its centre. */
const body = (length: number) => Array.from({ length: Math.ceil((length + 2 * GAP) / 2) + 1 }, (_, i) => i * 2 - (length + 2 * GAP) / 2)
const BODIES: Record<Size, number[]> = { tram: body(TRAM_LENGTH), bus: body(BUS_LENGTH), solo: body(SOLO_LENGTH), mini: body(MINI_LENGTH) }
const REACH = TRAM_LENGTH + 2 * GAP + WIDE

/** Track points at every metre, for speed. */
class Rail {
  readonly x: Float64Array; readonly y: Float64Array
  readonly bus: boolean; readonly size: Size
  constructor(track: Track, data: Sized = {}) {
    this.bus = !!data.bus
    this.size = sizeOf(data)
    const n = Math.ceil(track.length) + 81
    this.x = new Float64Array(n); this.y = new Float64Array(n)
    for (let i = 0; i < n; i++) { const p = track.point(i - 40); this.x[i] = p.x; this.y[i] = p.y }
  }
  index(s: number) { return Math.max(0, Math.min(this.x.length - 1, Math.round(s + 40))) }
}
/** Do two vehicles touch? */
export function touching(a: Rail, sa: number, b: Rail, sb: number): boolean {
  const ia = a.index(sa), ib = b.index(sb), width = a.bus || b.bus ? WIDE * WIDE : WIDTH * WIDTH
  if (Math.abs(a.x[ia] - b.x[ib]) > REACH || Math.abs(a.y[ia] - b.y[ib]) > REACH) return false
  for (const u of BODIES[a.size]) {
    const i = a.index(sa + u), x = a.x[i], y = a.y[i]
    for (const v of BODIES[b.size]) {
      const j = b.index(sb + v), dx = x - b.x[j], dy = y - b.y[j]
      if (dx * dx + dy * dy < width) return true
    }
  }
  return false
}
export { Rail }
const made = new WeakMap<LineData, { track: Track; rail: Rail }>()
/** Track and rail of a line, made only once: there are many lines, and every ride needs them all. */
export function railOf(data: LineData) {
  let r = made.get(data)
  if (!r) { const track = new Track(data.path); made.set(data, r = { track, rail: new Rail(track, data) }) }
  return r
}

/** Indices of the lines that may come into sight during a ride, by the squares of `cell` metres they run through. Never too few. */
export function linesNear(lines: { cells: number[] }[], cell: number, mine: number, stand?: Stand): number[] {
  const reach = Math.ceil(SIGHT / cell), seen = new Set<string>()
  const own = [...lines[mine].cells, ...stand ? [Math.floor(stand.x / cell), Math.floor(stand.y / cell)] : []]
  for (let i = 0; i < own.length; i += 2) for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++)
    if (Math.hypot(Math.max(0, Math.abs(a) - 1), Math.max(0, Math.abs(b) - 1)) * cell <= SIGHT) seen.add(`${own[i] + a} ${own[i + 1] + b}`)
  return lines.flatMap(({ cells }, line) => cells.some((x, i) => i % 2 === 0 && seen.has(`${x} ${cells[i + 1]}`)) ? [line] : [])
}

/** Where a passenger waits for the tram until a moment of the ride, before travelling with it. */
export interface Stand { x: number; y: number; until: number }

export function planTraffic(files: LineFiles[], mine: number, ride: Ride, day: number, stand?: Stand): Traffic {
  const rails = files.map(f => railOf(f.data).rail)
  const ticks = Math.floor(ride.duration / TICK) + 1, own = Float64Array.from({ length: ticks }, (_, i) => ride.at(i * TICK).s)
  const punctual: Traffic['punctual'] = {}, shifts: Traffic['shifts'] = []
  const runs: Run[] = [], known = new Map<string, number>()
  const lists = files.map(({ table }) => tripsAround(table, day).map(t => [t.start, table.profiles.indexOf(t.times)] as const))
  const runOf = (line: number, profile: number) => {
    const key = `${line} ${profile}`
    let k = known.get(key)
    if (k === undefined) {
      const { data, table } = files[line], r = new Ride(withTrip(data, tripOf(table, profile, 0)))
      known.set(key, k = runs.length)
      punctual[key] = r.departures.map((d, i) => Math.max(0, d + r.start - r.data.stops[i].dep))
      runs.push({ line, headsign: r.data.headsign, s: Float32Array.from({ length: Math.floor(r.duration / STEP) + 1 }, (_, i) => r.at(i * STEP).s) })
    }
    return k
  }

  const isOurs = (line: number, departure: number, profile: number) => line === mine && Math.abs(departure - ride.data.stops[0].dep) < 60
    && files[line].data.stops[files[line].table.first?.[profile] ?? 0].s === ride.data.stops[0].s
  for (const [start, profile] of lists[mine]) if (isOurs(mine, start, profile)) runOf(mine, profile)      // the displays need our own delay too
  /** The ticks at which a tram can be seen, with its place. */
  const sightings = (run: Run, start: number) => {
    const list: [tick: number, s: number, distance: number][] = [], rail = rails[run.line], me = rails[mine]
    const from = Math.max(0, Math.ceil((start - ride.start) / TICK)), to = Math.min(ticks - 1, Math.floor((start + run.s.length * STEP - ride.start) / TICK))
    for (let k = from; k <= to; k++) {
      const s = whereabouts(run, start, ride.start + k * TICK)
      if (Number.isNaN(s)) continue
      const i = rail.index(s), j = me.index(own[k])
      let d = Math.hypot(rail.x[i] - me.x[j], rail.y[i] - me.y[j])
      if (stand && k * TICK < stand.until) d = Math.min(d, Math.hypot(rail.x[i] - stand.x, rail.y[i] - stand.y))
      if (d < SIGHT) list.push([k, s, d])
    }
    return list
  }

  const wanted: { departure: number; profile: number; run: number; start: number; nearest: number }[] = []
  files.forEach(({ table }, line) => {
    for (const [departure, profile] of lists[line]) {
      const start = departure - (ride.data.stops[0].dep - ride.start)              // trams wait before they leave
      if (start > ride.start + ride.duration + 200 || start + table.profiles[profile].at(-1)! + 400 < ride.start) continue
      if (isOurs(line, departure, profile)) continue
      const run = runOf(line, profile), seen = sightings(runs[run], start)
      if (seen.length) wanted.push({ departure, profile, run, start, nearest: Math.min(...seen.map(x => x[2])) })
    }
  })
  // those we come closest to choose first
  wanted.sort((a, b) => a.nearest - b.nearest)
  const taken: { line: number; s: number }[][] = Array.from({ length: ticks }, () => [])
  const trams: OtherTram[] = [], placed = new Map<string, OtherTram>(), left = new Set<string>()
  let dropped = 0, shifted = 0
  for (const w of wanted) {
    const run = runs[w.run], rail = rails[run.line]
    // near ours also between the ticks: a short touch must not slip through
    const between = (k: number, shift: number) => {
      const s = whereabouts(run, w.start + shift, ride.start + (k + .5) * TICK)
      return !Number.isNaN(s) && touching(rail, s, rails[mine], ride.at((k + .5) * TICK).s)
    }
    const fits = (seen: [number, number, number][], strict: boolean, shift: number) => seen.every(([k, s, d]) => !touching(rail, s, rails[mine], own[k])
      && !(d < 80 && between(k, shift))
      && (!strict && d > NEAR || taken[k].every(o => !touching(rail, s, rails[o.line], o.s))))
    let done = false
    for (const strict of [true, false]) {
      for (const shift of SHIFTS) {
        const seen = sightings(run, w.start + shift)
        if (!fits(seen, strict, shift)) continue
        const tram: OtherTram = { run: w.run, start: w.start + shift }
        trams.push(tram)
        placed.set(`${w.run} ${w.departure}`, tram)
        for (const [k, s] of seen) taken[k].push({ line: run.line, s })
        if (shift) { shifted++; shifts.push([run.line, w.departure, w.profile, shift]) }
        done = true
        break
      }
      if (done) break
    }
    if (!done) { dropped++; left.add(`${w.run} ${w.departure}`) }
  }

  // Between arriving and leaving again trams wait at the first stop. The timetable does not say which tram takes which
  // trip: here the one that came last, so that no two have to stand at the same place.
  const wait = ride.data.stops[0].dep - ride.start, end = (k: number, start: number) => start + (runs[k].s.length - 1) * STEP
  files.forEach(({ data }, line) => {
    if (data.bus) return                                // buses do not turn round yet
    const from = follows(files, line)
    if (from < 0) return
    const s = data.stops[0].s, i = rails[line].index(s), me = rails[mine]
    const seen = stand && Math.hypot(rails[line].x[i] - stand.x, rails[line].y[i] - stand.y) < SIGHT
    if (!seen && !own.some(q => { const j = me.index(q); return Math.hypot(rails[line].x[i] - me.x[j], rails[line].y[i] - me.y[j]) < SIGHT })) return
    const near = (t: number) => t > ride.start - 2 * LAYOVER && t < ride.start + ride.duration + 2 * LAYOVER
    const arrivals = lists[from].flatMap(([departure, profile]) => {
      const trip = tripOf(files[from].table, profile, departure)
      if (!near(departure + trip.times.at(-1)!) || trip.beyond || lastStop(trip) < files[from].data.stops.length - 1) return []
      const tram = placed.get(`${runOf(from, profile)} ${departure}`)
      return [end(runOf(from, profile), tram ? tram.start : departure - wait)]
    }).sort((a, b) => a - b)
    let before = -Infinity
    for (const [departure, profile] of lists[line]) {
      if (files[line].table.first?.[profile]) continue           // begins further on
      const key = near(departure - wait) ? `${runOf(line, profile)} ${departure}` : '', tram = placed.get(key), start = tram?.start ?? departure - wait, last = before
      before = start
      if (!near(start) || left.has(key) || isOurs(line, departure, profile)) continue
      const came = arrivals.filter(a => a <= start && a > last && start - a < LAYOVER).at(-1)
      if (came === undefined) continue
      let since = start
      const stands: number[] = []
      for (let k = Math.min(ticks - 1, Math.floor((start - ride.start) / TICK)); k >= 0 && ride.start + k * TICK >= came; k--) {
        if (touching(rails[line], s, me, own[k]) || taken[k].some(o => touching(rails[line], s, rails[o.line], o.s))) break
        since = ride.start + k * TICK
        stands.push(k)
      }
      if (!stands.length) continue
      if (since - came < TICK || since === ride.start) since = came
      for (const k of stands) taken[k].push({ line, s })
      if (tram) tram.since = since
      else trams.push({ run: runOf(line, profile), start, since })
    }
  })
  return { runs, trams, dropped, shifted, shifts, punctual, passes: passes(ride, rails, mine, runs, trams) }
}

/** The line whose trams end where this one starts, or -1. */
export function follows(files: LineFiles[], line: number): number {
  const { data } = files[line], p = railOf(data).track.point(data.stops[0].s)
  return files.findIndex(({ data: o }, i) => {
    if (i === line || o.line !== data.line) return false
    const q = railOf(o).track.point(o.turn ?? o.stops[o.stops.length - 1].s)
    return Math.hypot(p.x - q.x, p.y - q.y) < 3
  })
}

/** When other trams going our way or towards us are on the crossings of the ride. */
function passes(ride: Ride, rails: Rail[], mine: number, runs: Run[], trams: OtherTram[]): [number, number][][] {
  const me = rails[mine], heading = (r: Rail, s: number) => { const i = r.index(s - 3), j = r.index(s + 3); return Math.atan2(r.y[j] - r.y[i], r.x[j] - r.x[i]) }
  return (ride.data.lights ?? []).map(l => {
    const middle = (l.s + l.end) / 2, half = (l.end - l.s) / 2, i = me.index(middle), a = heading(me, middle)
    // the part of every other line that runs over this crossing beside or on our track
    const spans = rails.map(r => {
      let best = 6, at = NaN
      for (let k = 0; k < r.x.length; k += 2) {
        const d = Math.hypot(r.x[k] - me.x[i], r.y[k] - me.y[i])
        if (d < best && Math.abs(Math.cos(heading(r, k - 40) - a)) > .8) { best = d; at = k - 40 }
        else if (d > best + 4) k += 2 * Math.floor((d - best) / 2) - 2       // points are 1 m apart: none nearer until there
      }
      return at
    })
    const out: [number, number][] = []
    for (const o of trams) {
      const run = runs[o.run], at = spans[run.line]
      if (Number.isNaN(at)) continue
      const reach = half + lengthOf(rails[run.line]) / 2, from = run.s.findIndex(s => s > at - reach)
      let to = from < 0 ? -1 : run.s.findIndex(s => s > at + reach)
      if (from < 0) continue
      if (to < 0) to = run.s.length
      const t0 = o.start + from * STEP - ride.start, t1 = o.start + to * STEP - ride.start
      if (t1 > 0 && t0 < ride.duration) out.push([t0, t1])
    }
    return out
  })
}
