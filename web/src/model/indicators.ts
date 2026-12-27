// When does a vehicle use its indicators? Pure maths, from the way and the stops alone, so skipping works.
//
// The data does not say where roads meet. A bend that is both tight and long is taken for a turn at a crossing;
// a road that merely winds is wider or turns less.
import type { TrafficLight } from './lights.ts'
import type { Track } from './ride.ts'

export type Side = -1 | 0 | 1          // right, none, left; as in `turn` of the traffic lights
export interface Turn { from: number; to: number; side: Side; angle: number }

const STEP = 2, REACH = 4              // m between samples; heading over this much on either side
const TIGHT = 1 / 38                   // 1/m
const ENOUGH = 38                      // degrees
const APART = 8                        // m; bends the same way that are closer belong together
const AHEAD = 35                       // m before a turn
const TO_STOP = 30                     // m before a stop
const OFF = 14                         // m after it
export const SOON = 4                  // s; so long before it pulls out a bus signals
const BLINK = .68, LIT = .38           // s

/** The bends of a way, among them short ones, by distance. */
function bends(track: Track): Turn[] {
  const out: Turn[] = []
  const heading = (s: number) => { const a = track.point(s - REACH), b = track.point(s + REACH); return Math.atan2(b.y - a.y, b.x - a.x) }
  let before = heading(0)
  for (let s = STEP; s <= track.length; s += STEP) {
    const h = heading(s), d = Math.atan2(Math.sin(h - before), Math.cos(h - before)), side = Math.sign(d) as Side, last = out[out.length - 1]
    before = h
    if (Math.abs(d) / STEP < TIGHT) continue
    const angle = Math.abs(d) * 180 / Math.PI
    if (last && last.side === side && s - STEP - last.to <= APART) { last.to = s; last.angle += angle } else out.push({ from: s - STEP, to: s, side, angle })
  }
  return out
}

/** The places where a way turns off; at a traffic light also slight bends that count as a turn there. */
export function turns(track: Track, lights: TrafficLight[] = []): Turn[] {
  const all = bends(track).filter(b => b.angle >= 12)
  // a roundabout: right, round to the left, right; one signals only when leaving it
  const inside = new Set(all.flatMap((b, i) => {
    const a = all[i - 1], c = all[i + 1]
    return b.side > 0 && a?.side === -1 && c?.side === -1 && b.from - a.to < 15 && c.from - b.to < 15 ? [a, b] : []
  }))
  const found = all.filter(b => b.angle >= ENOUGH && !inside.has(b))
  for (const l of lights) if (l.turn && !found.some(b => b.to > l.s - 5 && b.from < l.end + 5)) found.push({ from: l.s, to: l.end, side: l.turn, angle: 0 })
  return found.sort((a, b) => a.from - b.from)
}

export class Indicators {
  readonly turns: Turn[]
  private stops: number[]
  private half: number

  /** stops: where a bus pulls in and out, middle of the vehicle; trams stay on their rails and signal only turns. */
  constructor(track: Track, length: number, stops: number[] = [], lights: TrafficLight[] = []) {
    this.turns = turns(track, lights)
    this.stops = stops
    this.half = length / 2
  }

  /** s: the vehicle's middle now, soon: `SOON` seconds later. */
  at(s: number, soon: number): Side {
    const k = this.stops.findIndex(x => Math.abs(x - s) < .5)
    if (k >= 0 && !(soon - s >= .5)) return 0                                 // passengers get on and off
    if (this.stops.some(x => s - x > -.5 && s - x < OFF)) return 1         // back into the traffic
    const front = s + this.half, turn = this.turns.find(t => front > t.from - AHEAD && s < t.to)
    if (turn) return turn.side
    return this.stops.some(x => x > s && x - s < TO_STOP) ? -1 : 0
  }
}

/** beat: seconds that count on steadily, also when the ride is played faster. */
export const lit = (beat: number) => ((beat % BLINK) + BLINK) % BLINK < LIT
