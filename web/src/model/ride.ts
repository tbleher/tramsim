// Where is the tram at time t? Pure maths, no rendering, so it can be tested alone.

import type { TrafficLight } from './lights.ts'

export interface Stop { name: string; s: number; arr: number; dep: number }
export interface LineData {
  line: string; color: string; headsign: string; step: number
  bus?: boolean             // drives on the road; without it: a tram
  mini?: boolean            // a very small bus of 8 m
  solo?: boolean            // a bus of 12 m without a joint
  regional?: boolean        // a bus of the MVV regional lines, in other colours
  path: number[]            // x, y, height triples in local metres
  stops: Stop[]
  beyond?: boolean          // the vehicle goes on from the last stop, outside the built route
  turn?: number             // end of the turning loop: the first stop of the opposite direction, m along the path
  fast?: [number, number, number][]      // where a bus may drive faster than in town: from, to (m along the path), km/h
  lights?: TrafficLight[]
  lamps?: number[]          // street lamps beside the path that are on the map: s, x, y, z of each
}
export interface State {
  s: number                 // metres along the path, middle of the tram
  v: number                 // m/s
  stop: number              // stop being served, or the next one while moving
  standing: boolean
  turning: boolean          // past the last stop, in the turning loop or at its end
  done: boolean
}

const ACCEL = 1.0, BRAKE = 1.1, V_MAX = 50 / 3.6, LATERAL = 0.9, V_MIN = 2.5
const V_COUNTRY = 80 / 3.6, FAR = 2000        // buses between two stops further apart than this, if they would be late with V_MAX and the map has no limits there
const DWELL = 20            // planned time with open doors, s
const MIN_DWELL = 12        // when late
const SHORT_DWELL = 8, LATE = 120       // on the way through the country, when later than this: few people get on there
const LATERAL_FAST = 2, WIDE = 20       // m/s2 in the bends of roads where one may drive faster; judged over more metres, so that kinks of the map are no bends
const V_LOOP = 5            // m/s on average in a turning loop
const AFTER_LOOP = 5        // s the ride goes on after the loop

interface Leg { t0: number; t1: number; s0: number; times: Float64Array; v: Float64Array; ds: number }

/** A line in space, by distance along it. */
export class Track {
  readonly length: number
  private path: number[]    // x, y, height triples
  private cum: Float64Array

  constructor(path: number[]) {
    const n = path.length / 3
    this.path = path
    this.cum = new Float64Array(n)
    for (let i = 1; i < n; i++)
      this.cum[i] = this.cum[i - 1] + Math.hypot(path[3 * i] - path[3 * i - 3], path[3 * i + 1] - path[3 * i - 2])
    this.length = this.cum[n - 1]
  }

  /** Position on the track in local metres (x east, y north, z up). */
  point(s: number): { x: number; y: number; z: number } {
    const c = this.cum, p = this.path
    let lo = 0, hi = c.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m }
    const f = (s - c[lo]) / (c[hi] - c[lo])         // beyond the ends this extrapolates
    const at = (k: number) => p[3 * lo + k] + (p[3 * hi + k] - p[3 * lo + k]) * f
    return { x: at(0), y: at(1), z: at(2) }
  }
}

export class Ride extends Track {
  readonly data: LineData
  readonly start: number    // clock time (s after midnight) at t = 0
  readonly duration: number
  readonly arrivals: number[] = []
  readonly departures: number[] = []
  private legs: Leg[] = []

  constructor(data: LineData) {
    super(data.path)
    this.data = data

    const stops = data.stops
    this.start = stops[0].dep - DWELL
    this.arrivals.push(0)
    this.departures.push(DWELL)
    for (let i = 1; i < stops.length; i++) {
      const t0 = this.departures[i - 1]
      const leg = this.plan(stops[i - 1].s, stops[i].s, t0, stops[i].arr - this.start - DWELL - t0)
      this.legs.push(leg)
      this.arrivals.push(leg.t1)
      const due = stops[i].dep - this.start, short = data.fast?.length && leg.t1 + MIN_DWELL - due > LATE
      this.departures.push(Math.max(leg.t1 + (short ? SHORT_DWELL : MIN_DWELL), due))
    }
    const end = stops[stops.length - 1].s, empty = this.departures[stops.length - 1]      // when all have got off
    if (data.turn) this.legs.push(this.plan(end, data.turn, empty, (data.turn - end) / V_LOOP + 5))
    this.duration = data.turn ? this.legs[this.legs.length - 1].t1 + AFTER_LOOP : empty
  }

  /** Speed profile between two stops; cruises just fast enough to be on time. */
  private plan(s0: number, s1: number, t0: number, target: number): Leg {
    const n = Math.max(2, Math.ceil(s1 - s0)), ds = (s1 - s0) / n
    const limit = new Float64Array(n + 1)
    for (let i = 0; i <= n; i++) limit[i] = this.curveLimit(s0 + i * ds)
    let top: Float64Array | null = null            // limits of the road, where they are higher than V_MAX
    const run = (cap: number): Leg => {
      const v = limit.map((l, i) => Math.min(l, cap, top ? top[i] : cap))
      v[0] = v[n] = 0
      for (let i = 1; i <= n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * ACCEL * ds))
      for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * BRAKE * ds))
      const times = new Float64Array(n + 1)
      for (let i = 1; i <= n; i++) times[i] = times[i - 1] + 2 * ds / (v[i] + v[i - 1])
      return { t0, t1: t0 + times[n], s0, times, v, ds }
    }
    let lo = V_MIN, hi = V_MAX, best = run(hi)
    if (this.data.bus && best.t1 - t0 > target) {             // late: as fast as the road allows
      const fast = (this.data.fast ?? []).filter(([a, b]) => a < s1 && b > s0)
      if (fast.length) {
        top = new Float64Array(n + 1).fill(V_MAX)
        for (const [a, b, kmh] of fast)
          for (let i = Math.max(0, Math.ceil((a - s0) / ds)); i <= Math.min(n, (b - s0) / ds); i++) {
            top[i] = kmh / 3.6
            limit[i] = Math.max(limit[i], Math.sqrt(LATERAL_FAST * WIDE / this.turn(s0 + i * ds, WIDE)))
          }
        hi = Math.max(...fast.map(f => f[2])) / 3.6
      } else if (s1 - s0 > FAR) hi = V_COUNTRY
      best = run(hi)
    }
    if (best.t1 - t0 < target) {
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2
        if (run(mid).t1 - t0 > target) lo = mid; else hi = mid
      }
      best = run(hi)
    }
    return best
  }

  private curveLimit(s: number): number {
    return Math.max(V_MIN, Math.sqrt(LATERAL * 8 / this.turn(s, 8)))
  }

  /** How much the way turns here, from w metres before to w metres after, in radians. */
  private turn(s: number, w: number): number {
    const a = this.point(s - w), b = this.point(s), c = this.point(s + w)
    const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)
    return Math.max(1e-4, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))))
  }

  at(t: number): State {
    const last = this.data.stops.length - 1
    for (let i = 0; i <= last; i++) {
      const leg: Leg | undefined = this.legs[i], turning = i === last
      if (t < this.departures[i] || !leg)
        return { s: this.data.stops[i].s, v: 0, stop: i, standing: true, turning: false, done: turning && t >= this.duration }
      if (t >= leg.t1) {
        if (!turning) continue
        return { s: this.data.turn!, v: 0, stop: i, standing: true, turning, done: t >= this.duration }
      }
      const q = t - leg.t0
      let lo = 0, hi = leg.times.length - 1
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (leg.times[m] <= q) lo = m; else hi = m }
      const dt = leg.times[hi] - leg.times[lo], a = (leg.v[hi] - leg.v[lo]) / dt, u = q - leg.times[lo]
      return { s: leg.s0 + lo * leg.ds + leg.v[lo] * u + a * u * u / 2, v: leg.v[lo] + a * u, stop: turning ? i : i + 1, standing: false, turning, done: false }
    }
    throw new Error('unreachable')
  }
}
