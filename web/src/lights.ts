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

export class LightPlan {
  readonly lights: TrafficLight[]
  private windows: { from: number; to: number; offset: number }[]

  constructor(lights: TrafficLight[], ride: Ride, tramLength: number) {
    this.lights = lights
    this.windows = lights.map((l, i) => {
      const offset = i * 23, to = timeAt(ride, l.end + tramLength / 2)
      let from = timeAt(ride, l.s - tramLength / 2) - EARLY - CLEAR
      const { cross, along } = free(cycle(offset + from))
      if (cross === 'redyellow' || along === 'redyellow') from -= 1      // must not fall back to red
      return { from, to, offset }
    })
  }

  at(i: number, t: number): Phase {
    const { from, to, offset } = this.windows[i]
    if (t >= to) return { tram: t < to + 3 ? 'caution' : 'stop', ...free(cycle(CYCLE - 5 + t - to)) }
    if (t < from) return { tram: 'stop', ...free(cycle(offset + t)) }
    const was = free(cycle(offset + from)), since = t - from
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
