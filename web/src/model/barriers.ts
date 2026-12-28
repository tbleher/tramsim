// Shapes of hedges, fences and walls from the points of a chunk; pure, used by the chunk worker.
import type { Season } from './seasons.ts'

/** Kinds as in tools/tramdata/barriers.py. */
export const HEDGE = 0, WALL = 1, RETAINING = 2, BARS = 3, MESH = 4, PICKETS = 5, BOARDS = 6, RAIL = 7, GLASS = 8
/** Rows of the fence texture (scene/barriers.ts), one per see-through kind; it repeats every so many metres. */
export const ROWS = [BARS, MESH, PICKETS, GLASS], REPEAT = 2

export interface Barriers { solid?: Mesh; fence?: Mesh & { uv: Float32Array } }
interface Mesh { pos: Float32Array; normal: Float32Array; color: Float32Array }
type RGB = [number, number, number]

const GREEN: Record<Season, RGB[]> = {                    // linear colours; some hedges are of beech and turn brown
  spring: [[.17, .3, .08], [.11, .21, .07], [.22, .34, .1]],
  summer: [[.11, .22, .06], [.08, .17, .06], [.14, .25, .08]],
  autumn: [[.12, .2, .06], [.08, .16, .06], [.36, .2, .07]],
  winter: [[.09, .15, .07], [.07, .13, .06], [.25, .16, .09]],
}
const PLAIN: Partial<Record<number, RGB[]>> = {
  [WALL]: [[.52, .5, .45], [.45, .42, .37], [.6, .56, .48]], [RETAINING]: [[.4, .39, .36]], [BOARDS]: [[.28, .18, .1], [.22, .15, .09]], [RAIL]: [[.5, .53, .55]],
}
const POST: RGB = [.08, .1, .1]
const dice = (x: number, y: number) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v) }

/** points: x, y, z in 1/q m, z up; runs: number of points, kind, height and thickness in cm of each barrier. */
export function barriers(points: Int16Array, runs: number[], q: number, season: Season): Barriers {
  const solid = { pos: [] as number[], normal: [] as number[], color: [] as number[] }, fence = { pos: [] as number[], normal: [] as number[], color: [] as number[], uv: [] as number[] }
  /** Four corners, in turn. */
  const quad = (to: typeof solid, p: number[][], n: number[], low: RGB, high = low) => {
    for (const i of [0, 1, 2, 0, 2, 3]) { to.pos.push(p[i][0], p[i][1], p[i][2]); to.normal.push(n[0], n[1], n[2]); to.color.push(...(i < 2 ? low : high)) }
  }
  let at = 0
  for (let r = 0; r < runs.length; r += 4) {
    const [n, kind, h, w] = runs.slice(r, r + 4), high = h / 100, half = w / 200, row = ROWS.indexOf(kind)
    const p = Array.from({ length: n }, (_, i) => [points[3 * (at + i)] / q, points[3 * (at + i) + 2] / q, -points[3 * (at + i) + 1] / q])
    at += n
    const pick = dice(p[0][0], p[0][2]), shades = kind === HEDGE ? GREEN[season] : PLAIN[kind] ?? [POST], base = shades[Math.floor(pick * shades.length)]
    // sideways at each point, so that the pieces meet in the bends
    const side = p.map((_, i) => {
      const dir = (a: number[], b: number[]) => { const x = b[0] - a[0], z = b[2] - a[2], l = Math.hypot(x, z) || 1; return [-z / l, x / l] }
      const a = i ? dir(p[i - 1], p[i]) : undefined, b = i < n - 1 ? dir(p[i], p[i + 1]) : undefined
      if (!a || !b) return (a ?? b)!
      const x = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(x, z)
      if (l < .8) return b                                // a sharp corner
      const k = 2 / (l * l)
      return [x * k, z * k]
    })
    if (row >= 0) {
      let u = 0
      for (let i = 1; i < n; i++) {
        const a = p[i - 1], b = p[i], l = Math.hypot(b[0] - a[0], b[2] - a[2]), v = l + u, nx = -(b[2] - a[2]) / l, nz = (b[0] - a[0]) / l
        const low = (row + .04) / ROWS.length, top = (row + .96) / ROWS.length
        for (const [c, s, y, t] of [[a, u, 0, low], [b, v, 0, low], [b, v, high, top], [a, u, 0, low], [b, v, high, top], [a, u, high, top]] as [number[], number, number, number][]) {
          fence.pos.push(c[0], c[1] + y, c[2]); fence.normal.push(nx * .5, .85, nz * .5); fence.color.push(1, 1, 1); fence.uv.push(s / REPEAT, t)
        }
        u = v
      }
      continue
    }
    const deep = kind === RETAINING ? 3 : .4, foot = kind === RAIL ? .45 : -deep
    for (let i = 1; i < n; i++) {
      const a = p[i - 1], b = p[i], bumps = kind === HEDGE ? .16 : 0
      const ta = high + (dice(a[0], a[2]) - .5) * bumps, tb = high + (dice(b[0], b[2]) - .5) * bumps
      const c = (e: number[], s: number[], sign: number, y: number, k = 1) => [e[0] + s[0] * half * sign * k, e[1] + y, e[2] + s[1] * half * sign * k]
      const narrow = kind === HEDGE ? .8 : 1, dark = base.map(v => v * (kind === HEDGE ? .55 : .9)) as RGB, l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1
      const nx = -(b[2] - a[2]) / l, nz = (b[0] - a[0]) / l
      quad(solid, [c(a, side[i - 1], 1, foot), c(b, side[i], 1, foot), c(b, side[i], 1, tb, narrow), c(a, side[i - 1], 1, ta, narrow)], [nx, .1, nz], dark, base)
      quad(solid, [c(b, side[i], -1, foot), c(a, side[i - 1], -1, foot), c(a, side[i - 1], -1, ta, narrow), c(b, side[i], -1, tb, narrow)], [-nx, .1, -nz], dark, base)
      quad(solid, [c(a, side[i - 1], 1, ta, narrow), c(b, side[i], 1, tb, narrow), c(b, side[i], -1, tb, narrow), c(a, side[i - 1], -1, ta, narrow)], [0, 1, 0], base)
      for (const [e, s, t, dir, last] of [[a, side[0], ta, -1, i === 1], [b, side[n - 1], tb, 1, i === n - 1]] as [number[], number[], number, number, boolean][]) {
        if (last) quad(solid, [c(e, s, dir, foot), c(e, s, -dir, foot), c(e, s, -dir, t, narrow), c(e, s, dir, t, narrow)], [nz * dir, 0, -nx * dir], dark, base)
      }
    }
  }
  const out = (m: typeof solid) => m.pos.length ? { pos: new Float32Array(m.pos), normal: new Float32Array(m.normal), color: new Float32Array(m.color) } : undefined
  const f = out(fence)
  return { solid: out(solid), fence: f && { ...f, uv: new Float32Array(fence.uv) } }
}
