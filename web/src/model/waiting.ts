// Where the passenger waits on a platform: beside the doors at the front, but not right behind a hedge, a wall or a shelter. Pure.

/** Something that stands on the ground as seen from above: a line and how far it reaches to both sides, in m. */
export type Obstacle = [x1: number, y1: number, x2: number, y2: number, r: number]
export interface Spot { x: number; y: number }

const ROOM = 1, VIEW = 6              // m around the passenger, and m of free view to where the vehicle comes from
/** Tried in this order. Displays stand 3 m further on, so one goes back rather than on. */
const ALONG = [0, 1, -1, 2, -2, -3, -4, -5, -6, -7, -8, -10, -12], BESIDE = [0, .6]

export function distance([x1, y1, x2, y2, r]: Obstacle, x: number, y: number): number {
  const dx = x2 - x1, dy = y2 - y1, k = Math.min(1, Math.max(0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - x1 - dx * k, y - y1 - dy * k) - r
}

/** Things of a chunk (see scene/furniture.ts: x, y, z, kind, degrees, a, b) that take room; x east, y south. */
export function thingsInTheWay(t: ArrayLike<number>): Obstacle[] {
  const out: Obstacle[] = []
  for (let i = 0; i < t.length; i += 7) {
    const x = t[i], y = t[i + 2], kind = t[i + 3], turn = t[i + 4] * Math.PI / 180, a = t[i + 5], b = t[i + 6]
    if (kind === 1) continue                             // a lamp hung up above the street
    if (kind === 9 || kind === 10) { const u = Math.cos(turn) * a / 2, v = -Math.sin(turn) * a / 2; out.push([x - u, y - v, x + u, y + v, b / 2 + .2]); continue }      // stairs of the underground
    if (kind === 11) { out.push([x, y, x, y, 1.1]); continue }                    // a lift
    const stands = kind === 7, half = kind === 2 || kind === 3 || stands ? a / 2 : 0, r = kind === 2 ? b / 2 : kind === 3 ? .25 : stands ? .4 : .1
    const u = (stands ? Math.cos(turn) : Math.sin(turn)) * half, v = (stands ? -Math.sin(turn) : Math.cos(turn)) * half
    out.push([x - u, y - v, x + u, y + v, r])
  }
  return out
}

/** How free a spot is, 1 is enough: room around it, and a view towards `to`. */
export function freedom(at: Spot, to: Spot, obstacles: Obstacle[]): number {
  const l = Math.hypot(to.x - at.x, to.y - at.y) || 1, x = (to.x - at.x) / l, y = (to.y - at.y) / l
  let free = 1
  for (const o of obstacles) for (let d = 0; d <= VIEW && free > -1; d++) free = Math.min(free, (distance(o, at.x + x * d, at.y + y * d) + (d ? ROOM / 2 : 0)) / ROOM)
  return free
}

/** The nearest free spot; place: where one stands so many metres further on and further from the track. */
export function waitingSpot<T extends Spot>(place: (along: number, beside: number) => T, to: Spot, obstacles: Obstacle[]): T {
  let best = place(0, 0), most = -Infinity
  for (const beside of BESIDE) for (const along of ALONG) {
    const p = place(along, beside), free = freedom(p, to, obstacles)
    if (free >= 1) return p
    if (free > most + .05) { best = p; most = free }
  }
  return best
}
