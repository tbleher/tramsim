// The way on foot from one platform to the next. Pure: the world gives a picture of how pleasant each square metre is to walk on.

/** Costs of a metre, written as bytes: 4 stands for 1, the best ground. Nothing is forbidden, so there always is a way. */
export const COSTS: Record<string, number> = {
  pavement: 8, sand: 8, grass: 12, wood: 20, garden: 26, pitch: 20, water: 160, railbed: 50, plaza: 4, sidewalk: 4, path: 4, road: 30, cycleway: 12, ford: 5, marking: 5,
  platform: 4, track: 34, grasstrack: 40, wheat: 24, barley: 24, maize: 24, rape: 24, clover: 16, heath: 14, orchard: 16,
}
export const WALL = 240, FENCE = 160, BEHIND_TRAM = 100
const BEST = 4

export interface Spot { x: number; y: number }
/** cost: one byte per square metre, row after row from north to south; x0, y1: its north-west corner. */
export interface Ground { cost: Uint8Array; w: number; h: number; x0: number; y1: number }

/** The cheapest way (A*), pulled straight where that costs nothing. */
export function findWay({ cost, w, h, x0, y1 }: Ground, from: Spot, to: Spot): Spot[] {
  const cell = (p: Spot) => Math.min(h - 1, Math.max(0, Math.floor(y1 - p.y))) * w + Math.min(w - 1, Math.max(0, Math.floor(p.x - x0)))
  const a = cell(from), b = cell(to), bx = b % w, by = Math.floor(b / w)
  const spent = new Float32Array(w * h).fill(Infinity), came = new Int32Array(w * h).fill(-1), done = new Uint8Array(w * h)
  const heap: number[] = [], rank: number[] = []
  const push = (c: number, r: number) => {
    let i = heap.length
    for (; i > 0; ) { const p = (i - 1) >> 1; if (rank[p] <= r) break; heap[i] = heap[p]; rank[i] = rank[p]; i = p }
    heap[i] = c; rank[i] = r
  }
  const pop = () => {
    const top = heap[0], c = heap.pop()!, r = rank.pop()!, n = heap.length
    if (n) {
      let i = 0
      for (;;) {
        let k = 2 * i + 1
        if (k >= n) break
        if (k + 1 < n && rank[k + 1] < rank[k]) k++
        if (rank[k] >= r) break
        heap[i] = heap[k]; rank[i] = rank[k]; i = k
      }
      heap[i] = c; rank[i] = r
    }
    return top
  }
  spent[a] = 0
  push(a, 0)
  while (heap.length) {
    const c = pop()
    if (done[c]) continue
    done[c] = 1
    if (c === b) break
    const x = c % w, y = (c - x) / w
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy, n = ny * w + nx
      if (!dx && !dy || nx < 0 || ny < 0 || nx >= w || ny >= h || done[n]) continue
      const s = spent[c] + (dx && dy ? Math.SQRT2 : 1) * (cost[c] + cost[n]) / 2
      if (s < spent[n]) { spent[n] = s; came[n] = c; push(n, s + BEST * Math.hypot(nx - bx, ny - by)) }
    }
  }
  const cells: Spot[] = []
  for (let c = came[b]; c !== a && c >= 0; c = came[c]) cells.push({ x: x0 + c % w + .5, y: y1 - Math.floor(c / w) - .5 })
  const p = [from, ...cells.reverse(), to]
  // Cells only allow eight directions: straight lines instead, as long as they are hardly dearer.
  const price = (u: Spot, v: Spot) => {
    const n = Math.max(1, Math.ceil(Math.hypot(v.x - u.x, v.y - u.y) * 2)), step = Math.hypot(v.x - u.x, v.y - u.y) / n
    let sum = 0
    for (let i = 0; i <= n; i++) sum += (i && i < n ? 1 : .5) * cost[cell({ x: u.x + (v.x - u.x) * i / n, y: u.y + (v.y - u.y) * i / n })]
    return sum * step
  }
  const total = [0]
  for (let i = 1; i < p.length; i++) total.push(total[i - 1] + price(p[i - 1], p[i]))
  const out = [from]
  for (let i = 0; i < p.length - 1; ) {
    let k = i + 1
    for (let j = i + 2; j < p.length && j < i + 80; j++) if (price(p[i], p[j]) <= (total[j] - total[i]) * 1.03 + .5) k = j
    out.push(p[k])
    i = k
  }
  return out
}

/** A way with rounded corners; everything on it is a function of the distance walked. */
export class Way {
  readonly points: Spot[]
  readonly length: number
  private s = [0]

  constructor(points: Spot[]) {
    let p = points
    for (let round = 0; round < 3; round++) p = p.flatMap((a, i) => {
      if (!i || i === p.length - 1) return [a]
      const cut = (b: Spot) => { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = Math.min(.25, 1.2 / d); return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k } }
      return [cut(p[i - 1]), cut(p[i + 1])]
    })
    this.points = p
    for (let i = 1; i < p.length; i++) this.s.push(this.s[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y))
    this.length = this.s[p.length - 1]
  }
  point(s: number): Spot {
    const { points: p } = this, last = p.length - 1
    if (s <= 0 || !last) return p[0]
    if (s >= this.length) return p[last]
    let lo = 0, hi = last
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.s[m] <= s) lo = m; else hi = m }
    const k = (s - this.s[lo]) / (this.s[hi] - this.s[lo] || 1)
    return { x: p[lo].x + (p[hi].x - p[lo].x) * k, y: p[lo].y + (p[hi].y - p[lo].y) * k }
  }
  /** Where one looks when walking there: some metres ahead. As the angle of the camera, 0 is north and left is positive. */
  heading(s: number): number {
    const a = this.point(Math.min(s, this.length - 1.5) - 1), b = this.point(Math.min(s, this.length - 1.5) + 4)
    return Math.atan2(a.x - b.x, b.y - a.y)
  }
  /** What is left of the way, for the map. */
  rest(s: number): Spot[] { return [this.point(s), ...this.points.filter((_, i) => this.s[i] > s)] }
}

const PACE = 1.4, HURRY = 4                // m/s; faster only if the next vehicle would be missed
/** How long the walk takes; left: s until one has to be there. */
export const walkSeconds = (length: number, left: number) => length / Math.min(HURRY, Math.max(PACE, length / Math.max(1, left)))

/** From angle a to b the shorter way round; k from 0 to 1. */
export function turned(a: number, b: number, k: number): number {
  const d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
  return a + d * k * k * (3 - 2 * k)
}
