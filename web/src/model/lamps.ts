// Which lamps light the way of a ride: those on the map, and invented ones where the map has none.

export interface Lamp { s: number; x: number; y: number; z: number; real: boolean }
const APART = 26                      // m; of several close together only one gives light
const GAP = 52, SPACING = 32          // longer stretches without a lamp get invented ones, about so far apart

/** mapped: s, x, y, z of each, in the order of s; point: the place of an invented lamp above the track. */
export function lampsAlong(length: number, mapped: readonly number[], point: (s: number) => { x: number; y: number; z: number }): Lamp[] {
  const out: Lamp[] = []
  const fill = (from: number, to: number, open = 0) => {        // open: ends of the stretch without a lamp
    const n = to - from < (open ? SPACING : GAP) ? 0 : Math.max(1, Math.round((to - from) / SPACING) - 1 + open)
    for (let i = 0; i < n; i++) {
      const s = open === 2 ? from + (i + .5) * (to - from) / n : from + (i + 1) * (to - from) / (n + 1)
      out.push({ s, ...point(s), real: false })
    }
  }
  let last = NaN
  for (let i = 0; i < mapped.length; i += 4) {
    const [s, x, y, z] = mapped.slice(i, i + 4)
    if (s - last < APART) continue
    fill(Number.isNaN(last) ? 0 : last, s, Number.isNaN(last) ? 1 : 0)
    out.push({ s, x, y, z, real: true })
    last = s
  }
  fill(Number.isNaN(last) ? 0 : last, length, Number.isNaN(last) ? 2 : 1)
  return out
}
