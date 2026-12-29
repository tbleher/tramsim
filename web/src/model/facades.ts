// Windows on the walls: whole ones, evenly spread over each wall, a row per storey. Pure, used by the chunk worker.

const EACH = 2.7                      // m of wall for a window
export const FINE = 64                // steps per window and per storey

/**
 * Four numbers per corner: where it is on its wall, in windows and in storeys (times FINE), the number of storeys, 0 for no windows, and a number to tell walls apart.
 * floors: per building the number of corners, height of its foot in 1/q m, height of a storey in cm, number of storeys (tools/tramdata/storeys.py).
 */
export function facades(pos: Float32Array, normal: Float32Array, idx: Uint32Array, isWall: (corner: number) => boolean, floors: Int16Array, q: number): Int16Array {
  const n = pos.length / 3, out = new Int16Array(4 * n), wall = new Int32Array(n)
  // corners that belong together: surfaces never share any
  for (let i = 0; i < n; i++) wall[i] = i
  const root = (i: number) => { while (wall[i] !== i) i = wall[i] = wall[wall[i]]; return i }
  for (let t = 0; t < idx.length; t += 3) {
    const a = root(idx[t]), b = root(idx[t + 1]), c = root(idx[t + 2]), m = Math.min(a, b, c)
    wall[a] = wall[b] = wall[c] = m
  }
  const low = new Float32Array(n).fill(Infinity), high = new Float32Array(n).fill(-Infinity), along = (i: number, r: number) => (pos[3 * i + 2] * normal[3 * r] - pos[3 * i] * normal[3 * r + 2]) / (Math.hypot(normal[3 * r], normal[3 * r + 2]) || 1)
  for (let i = 0; i < n; i++) { const r = root(i), d = along(i, r); low[r] = Math.min(low[r], d); high[r] = Math.max(high[r], d) }
  let i = 0
  for (let k = 0; k < floors.length; k += 4) {
    const foot = floors[k + 1] / q, storey = floors[k + 2] / 100, count = floors[k + 3]
    for (const end = i + floors[k]; i < end; i++) {
      const r = root(i), wide = high[r] - low[r], windows = Math.round(wide / EACH)
      if (!count || !isWall(i) || !windows || Math.abs(normal[3 * r + 1]) > .1) continue
      out[4 * i] = Math.min(32767, (along(i, r) - low[r]) / wide * windows * FINE)
      out[4 * i + 1] = Math.max(-32768, Math.min(32767, (pos[3 * i + 1] - foot) / storey * FINE))
      out[4 * i + 2] = count
      out[4 * i + 3] = r % 997
    }
  }
  return out
}
