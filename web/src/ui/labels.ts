// Finds room for the names on the large map, so that none covers another or the route.

/** A name at a point of the picture, in pixels. The more important ones come first in the list. */
export interface Label {
  x: number; y: number; w: number; h: number
  gap: number                          // from the point, for names beside it; 0 for names of areas, which lie on it or near it
  must?: boolean                       // is shown even if it covers something
}
export interface Spot { x: number; y: number }          // upper left corner
type Dot = readonly [x: number, y: number]

function* spots({ x, y, w, h, gap }: Label): Generator<Spot> {
  if (!gap) {
    for (const dy of [0, -.8, .8, -1.4, 1.4]) for (const dx of [0, -.35, .35]) yield { x: x + (dx - .5) * w, y: y + (dy - .5) * h }
    return
  }
  const near = .7 * gap
  yield { x: x + gap, y: y - h / 2 }
  yield { x: x - gap - w, y: y - h / 2 }
  yield { x: x + near, y: y - near - h }
  yield { x: x + near, y: y + near }
  yield { x: x - near - w, y: y - near - h }
  yield { x: x - near - w, y: y + near }
  yield { x: x - w / 2, y: y - gap - h }
  yield { x: x - w / 2, y: y + gap }
}

type Box = Spot & { w: number; h: number }
/** route: points along it, closer together than a name is high; kept: what lies above the map, such as a button. Names without a free place are undefined. */
export function placeLabels(labels: Label[], route: Dot[], width: number, height: number, kept: Box[] = []): (Spot | undefined)[] {
  const taken = [...kept]
  return labels.map(l => {
    let best: Spot | undefined, least = Infinity
    for (const p of spots(l)) {
      const out = p.x < 0 || p.y < 0 || p.x + l.w > width || p.y + l.h > height
      if (out && !l.must) continue
      if (out) { p.x = Math.max(0, Math.min(width - l.w, p.x)); p.y = Math.max(0, Math.min(height - l.h, p.y)) }
      let cost = out ? 20 : 0
      for (const t of taken) if (p.x < t.x + t.w && t.x < p.x + l.w && p.y < t.y + t.h && t.y < p.y + l.h) cost += 1000
      for (const [x, y] of route) if (x > p.x && x < p.x + l.w && y > p.y && y < p.y + l.h) cost++
      if (cost < least) { least = cost; best = p }
      if (!cost) break
    }
    if (!best || least && !l.must) return undefined
    taken.push({ ...best, w: l.w, h: l.h })
    return best
  })
}
