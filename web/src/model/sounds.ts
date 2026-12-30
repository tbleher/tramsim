// What is to be heard of a vehicle? Pure maths from the ride, so going back, skipping and pausing work. `scene/sound.ts` makes the sounds.
// Rumble and rattle are recordings of real rides, cut by tools/make_sounds.py; how loud they are at which speed follows those rides, whose speed is guessed.
import type { Ride, Track } from './ride.ts'

export interface Levels {
  still: number             // 0..1 each: the recordings of standing, driving slowly and driving fast
  slow: number
  fast: number
  pace: number              // how fast the recordings are played, 1 as recorded
  motor: number             // 0..1
  pitch: number             // Hz of the motor
  squeal: number            // 0..1: wheels in tight bends
}
export type Cue = 'open' | 'chime' | 'close' | 'bell' | 'hiss'
export interface Timed { t: number; cue: Cue | 'announce'; stop?: number }     // stop: the one that is announced

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const TOP = 14                          // m/s at which rolling is as loud as it gets
const HUM = 42, LOWEST = 24             // Hz per m/s of the tram's gears, and when it starts to move
const GEARS = [13, 23, 35, 50, 68, 95]  // km/h at which an automatic gearbox changes up
const IDLE = 620, SHIFT = 1850          // revolutions per minute

/** Revolutions per minute of a bus engine with six gears. */
export function revs(v: number): number {
  const kmh = Math.abs(v) * 3.6, top = GEARS.find(g => kmh <= g) ?? GEARS[GEARS.length - 1]
  return Math.max(IDLE, SHIFT * Math.min(1, kmh / top))
}

/** v: speed in m/s, a: acceleration in m/s², bend: 0..1 from `Bends`. */
export function levels(bus: boolean, v: number, a: number, bend = 0): Levels {
  const x = clamp(v / TOP), pull = clamp(a), brake = clamp(-a), moving = clamp(v / 1.5)
  // From slow to fast with the same power in between. In the recordings a tram is about 14 dB louder when fast than when standing, a bus 9 dB.
  const mix = clamp((v - 4) / 7) * Math.PI / 2, loud = bus ? .4 + .6 * x : .3 + .7 * x ** 1.2
  const common = { still: bus ? .35 : .2, slow: moving * loud * Math.cos(mix), fast: moving * loud * Math.sin(mix), pace: .88 + .2 * x }
  if (bus) return { ...common, motor: .3 + .15 * x + .5 * pull, pitch: revs(v) / 60 * 3, squeal: 0 }       // six cylinders fire three times a turn
  return { ...common, motor: moving * (.18 + .25 * x + .5 * pull + .3 * brake), pitch: LOWEST + HUM * v, squeal: bend * clamp((v - .8) / 3) }
}

const STEP = 2, REACH = 4               // m between samples; heading over this much on either side
const WIDE = 1 / 45, TIGHT = 1 / 20     // 1/m: bends begin to squeal, and squeal fully

/** How much a tram squeals along its way: a bend counts as long as any part of the tram is in it. */
export class Bends {
  private strength: Float32Array
  constructor(track: Track, length: number) {
    const n = Math.ceil(track.length / STEP) + 1, own = new Float32Array(n), reach = Math.round(length / 2 / STEP)
    const heading = (s: number) => { const a = track.point(s - REACH), b = track.point(s + REACH); return Math.atan2(b.y - a.y, b.x - a.x) }
    let before = heading(-STEP)
    for (let i = 0; i < n; i++) {
      const h = heading(i * STEP), d = Math.abs(Math.atan2(Math.sin(h - before), Math.cos(h - before))) / STEP
      before = h
      own[i] = clamp((d - WIDE) / (TIGHT - WIDE))
    }
    this.strength = own.map((_, i) => { let m = 0; for (let k = Math.max(0, i - reach); k <= Math.min(n - 1, i + reach); k++) m = Math.max(m, own[k]); return m })
  }
  at(s: number): number { return this.strength[Math.max(0, Math.min(this.strength.length - 1, Math.round(s / STEP)))] }
}

const EARLY = 22, LEFT = 4              // s: a stop is announced so long before the arrival, but not sooner than this after leaving
const RING = 3                          // the bell rings at every third departure

/** Doors, signals and brakes of a ride, in order. */
export function cues(ride: Ride): Timed[] {
  const out: Timed[] = [], last = ride.data.stops.length - 1, bus = !!ride.data.bus
  for (let i = 0; i <= last; i++) {
    const arr = ride.arrivals[i], dep = ride.departures[i]
    if (i) {
      out.push({ t: Math.max(ride.departures[i - 1] + LEFT, arr - EARLY), cue: 'announce', stop: i })
      if (bus) out.push({ t: arr + .1, cue: 'hiss' })
      out.push({ t: arr + .8, cue: 'open' })
    }
    if (i === last && !ride.data.turn) break                    // the doors stay open
    out.push({ t: dep - 3.6, cue: 'chime' }, { t: dep - 2, cue: 'close' })
    if (!bus && i % RING === 0) out.push({ t: dep - .3, cue: 'bell' })
  }
  return out
}
/** What happens in a short piece of the ride; nothing after a jump or when going back. */
export const between = (list: Timed[], from: number, to: number) => to - from > 1 ? [] : list.filter(c => c.t > from && c.t <= to)

/** How loud something is at a distance in m, 1 when beside it. */
export const fading = (d: number) => 1 / (1 + (Math.max(0, d) / 9) ** 1.6)
