// What do the traffic lights show at time t? Pure maths like ride.ts.
//
// The tram keeps to its timetable, so the lights follow the tram: they turn in its favour as it comes near,
// and return to their own cycle once its end has cleared the crossing.
import type { Ride } from './ride.ts'

/** One crossing of a ride. Lengths in metres along the path, positions in local metres. */
export interface TrafficLight {
  s: number                                             // the tram's front has to wait here
  end: number                                           // crossing is clear once the tram's end is past this
  turn: -1 | 0 | 1                                      // the tram's way: right, straight on, left
  at: [x: number, y: number, z: number]                 // post of the tram signal
  cars: [x: number, y: number, z: number, heading: number, parallel: 0 | 1][]    // heading of the traffic, degrees from east
}
export type CarState = 'green' | 'yellow' | 'red' | 'redyellow'
export type TramState = 'stop' | 'go' | 'caution'
export interface Phase { tram: TramState; cross: CarState; along: CarState }

const EARLY = 8                     // s between "go" and the tram's front reaching the signal
const CLEAR = 5                     // yellow and all red before that
const PAUSE = 20                    // with less time between two trams the lights stay as they are
const GREEN_CROSS = 30, CYCLE = 62  // free cycle without a tram

/** Both directions without a tram; u runs from 0 to CYCLE. */
function free(u: number): { cross: CarState; along: CarState } {
  const g = GREEN_CROSS
  return {
    cross: u < g ? 'green' : u < g + 3 ? 'yellow' : u >= CYCLE - 1 ? 'redyellow' : 'red',
    along: u < g + 4 || u >= CYCLE - 2 ? 'red' : u < g + 5 ? 'redyellow' : u < CYCLE - 5 ? 'green' : 'yellow',
  }
}
const cycle = (u: number) => ((u % CYCLE) + CYCLE) % CYCLE

const offsetOf = (light: number) => light * 23       // crossings do not change in step

export class LightPlan {
  readonly lights: TrafficLight[]
  private windows: { from: number; to: number; phase: number }[][]      // phase of the free cycle at `from`

  /** passes: when other trams are on each crossing, in ride time. */
  constructor(lights: TrafficLight[], ride: Ride, tramLength: number, passes: [from: number, to: number][][] = []) {
    this.lights = lights
    this.windows = lights.map((l, i) => {
      const trams = [[timeAt(ride, l.s - tramLength / 2), timeAt(ride, l.end + tramLength / 2)], ...passes[i] ?? []]
        .map(([a, b]) => ({ from: a - EARLY - CLEAR, to: b, phase: 0 })).sort((a, b) => a.from - b.from)
      const list: typeof trams = []
      for (const w of trams) {
        const before = list[list.length - 1]
        if (before && w.from - before.to < PAUSE) { before.to = Math.max(before.to, w.to); continue }
        const phase = (t: number) => before ? cycle(CYCLE - 5 + t - before.to) : cycle(offsetOf(i) + t)
        // a side about to turn green, or green for a moment only, stays red instead
        for (const green of [CYCLE - 1, GREEN_CROSS + 4]) {
          const since = cycle(phase(w.from) - green)
          if (since < 6) w.from -= since + .1
        }
        list.push({ ...w, phase: phase(w.from) })
      }
      return list
    })
  }

  at(i: number, t: number): Phase {
    const w = this.windows[i].findLast(x => x.from <= t)
    if (!w) return { tram: 'stop', ...free(cycle(offsetOf(i) + t)) }
    if (t >= w.to) return { tram: t < w.to + 3 ? 'caution' : 'stop', ...free(cycle(CYCLE - 5 + t - w.to)) }
    const was = free(w.phase), since = t - w.from
    const lit = (s: CarState) => s === 'green' || s === 'yellow'
    const cross: CarState = since < 3 && lit(was.cross) ? 'yellow' : 'red'
    const along: CarState = was.along === 'green' ? 'green' : since < 3 && was.along === 'yellow' ? 'yellow'
      : since < CLEAR - 1 ? 'red' : since < CLEAR ? 'redyellow' : 'green'
    return { tram: since < CLEAR ? 'stop' : 'go', cross, along }
  }
}

/** First moment at which the middle of the tram has reached s. */
function timeAt(ride: Ride, s: number): number {
  let a = 0, b = ride.duration
  if (ride.at(b).s < s) return Infinity
  while (b - a > .01) {
    const m = (a + b) / 2
    if (ride.at(m).s < s) a = m; else b = m
  }
  return b
}
