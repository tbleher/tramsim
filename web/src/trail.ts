// How a bus follows its lane: only the front axle is steered along it, the other axles are pulled and cut the corner.
// Pure maths; the places depend on the distance alone, so skipping and going back work as on rails.
import type { Track } from './ride.ts'

export const NOSE = 2.7             // m from the front to the front axle
export const WHEELBASE = 5.3        // front to middle axle
export const HITCH = 1.6            // middle axle to the joint behind it
export const DRAWBAR = 5.1          // joint to rear axle
export const SOLO_BASE = 5.9        // front to rear axle of the 12 m bus, which has no joint
export const MINI_BASE = 3.6        // the same of the 8 m bus
const STEP = .25, BEFORE = 40, AFTER = 20

export class Trail {
  private middle: Float64Array
  private rear: Float64Array
  private track: Track
  private base: number

  /** base: front to middle axle; for a bus without a joint `middle` is its rear axle, and `rear` means nothing. */
  constructor(track: Track, base = WHEELBASE) {
    this.track = track
    this.base = base
    const n = Math.ceil((track.length + BEFORE + AFTER) / STEP) + 1
    this.middle = new Float64Array(2 * n); this.rear = new Float64Array(2 * n)
    const a = track.point(-BEFORE), b = track.point(-BEFORE + 1), l = Math.hypot(b.x - a.x, b.y - a.y), dx = (b.x - a.x) / l, dy = (b.y - a.y) / l
    let mx = a.x - dx * base, my = a.y - dy * base, back = base + HITCH + DRAWBAR, rx = a.x - dx * back, ry = a.y - dy * back
    for (let i = 0; i < n; i++) {
      const p = track.point(i * STEP - BEFORE)
      const d = Math.hypot(p.x - mx, p.y - my), ux = (p.x - mx) / d, uy = (p.y - my) / d
      mx = p.x - ux * base; my = p.y - uy * base
      const jx = mx - ux * HITCH, jy = my - uy * HITCH, e = Math.hypot(jx - rx, jy - ry)
      rx = jx - (jx - rx) / e * DRAWBAR; ry = jy - (jy - ry) / e * DRAWBAR
      this.middle.set([mx, my], 2 * i); this.rear.set([rx, ry], 2 * i)
    }
  }

  /** The three axles when the middle of a bus of this length is at s. */
  axles(s: number, length: number) {
    const at = s + length / 2 - NOSE, u = Math.max(0, Math.min(this.middle.length / 2 - 1.001, (at + BEFORE) / STEP)), i = Math.floor(u), f = u - i
    const pick = (a: Float64Array, behind: number) => ({
      x: a[2 * i] + (a[2 * i + 2] - a[2 * i]) * f, y: a[2 * i + 1] + (a[2 * i + 3] - a[2 * i + 1]) * f, z: this.track.point(at - behind).z,
    })
    return { front: this.track.point(at), middle: pick(this.middle, this.base), rear: pick(this.rear, this.base + HITCH + DRAWBAR) }
  }
}
