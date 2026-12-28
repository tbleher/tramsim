// Small map in the corner: north is up, drawn from the ground and roofs of the loaded chunks. No other server is asked.
// It shows the surroundings; the whole route is on the large map (routemap.ts), which shares the drawing functions here.
import type { Track } from '../model/ride.ts'

export type Point = { x: number; y: number }
/** A piece of a ride on the map; stops are places along the track, names theirs. */
export interface Part { track: Track; from: number; to: number; line: string; color: string; stops: number[]; names: string[] }
export interface Here { me?: Point; way?: Point[]; vehicle: Point; heading: number }     // me: the passenger, when not on board

export const AROUND = 900             // m from edge to edge; the city is loaded a little further than the corners
export const INK = '#10202f', PAPER = '#ece9e2', FONT = '"Ubuntu", "Segoe UI", system-ui, sans-serif'
const AMBER = '#ffc34d'

/** Round length for the scale, at most a third of the width. */
export function scaleLength(width: number): number {
  const power = 10 ** Math.floor(Math.log10(width / 3))
  return [5, 2, 1].map(k => k * power).find(l => l <= width / 3)!
}
/** The track between two places, every few metres. */
export function pieces(p: Part, step: number): Point[] {
  const n = Math.max(1, Math.ceil((p.to - p.from) / step))
  return Array.from({ length: n + 1 }, (_, i) => p.track.point(p.from + (p.to - p.from) * i / n))
}

type C = CanvasRenderingContext2D
export function dot(c: C, [x, y]: [number, number], r: number, fill: string, line: number) {
  c.beginPath()
  c.arc(x, y, r, 0, 7)
  c.fillStyle = fill
  c.fill()
  c.lineWidth = line
  c.strokeStyle = INK
  c.stroke()
}
/** The dotted way on foot to the next vehicle. */
export function walk(c: C, a: [number, number], b: [number, number], ratio: number) {
  c.beginPath()
  c.moveTo(...a)
  c.lineTo(...b)
  c.setLineDash([.1, 4 * ratio])
  c.lineWidth = 2.5 * ratio
  c.strokeStyle = INK
  c.stroke()
  c.setLineDash([])
}
/** The rest of the way on foot, dotted. */
export function drawWay(c: CanvasRenderingContext2D, way: [number, number][], ratio: number) {
  c.beginPath()
  way.forEach(([x, y], i) => { if (i) c.lineTo(x, y); else c.moveTo(x, y) })
  c.lineCap = c.lineJoin = 'round'
  for (const [width, color] of [[6, INK], [3.5, AMBER]] as const) {
    c.setLineDash([.1, 7 * ratio])
    c.lineWidth = width * ratio
    c.strokeStyle = color
    c.stroke()
  }
  c.setLineDash([])
}
export function drawArrow(c: C, [x, y]: [number, number], heading: number, scale: number) {
  c.translate(x, y)
  c.rotate(-heading)
  c.scale(scale, scale)
  c.beginPath()
  c.moveTo(11, 0); c.lineTo(-7, 7.5); c.lineTo(-3.5, 0); c.lineTo(-7, -7.5)
  c.closePath()
  c.lineWidth = 4
  c.strokeStyle = INK
  c.stroke()
  c.fillStyle = AMBER
  c.fill()
  c.setTransform(1, 0, 0, 1, 0, 0)
}
export function label(c: C, s: string, x: number, y: number, ratio: number) {
  c.lineWidth = 3 * ratio
  c.strokeStyle = PAPER
  c.strokeText(s, x, y)
  c.fillStyle = INK
  c.fillText(s, x, y)
}
/** The scale in the lower left corner; k: px per m. */
export function drawScale(c: C, w: number, h: number, k: number, ratio: number) {
  const length = scaleLength(Math.min(w, h) / k), m = 9 * ratio
  c.font = `${11 * ratio}px ${FONT}`
  c.fillStyle = PAPER
  c.fillRect(m - ratio, h - m - 2 * ratio, length * k + 2 * ratio, 4 * ratio)
  c.fillStyle = INK
  c.fillRect(m, h - m - ratio, length * k, 2 * ratio)
  label(c, length < 1000 ? `${length} m` : `${length / 1000} km`, m, h - m - 5 * ratio, ratio)
}

export class Minimap {
  private c: C
  private parts: Part[] = []
  private paths: Path2D[] = []
  private canvas: HTMLCanvasElement
  private size: number
  private tile: (cx: number, cy: number) => ImageBitmap | undefined

  /** size: edge of a chunk in m. */
  constructor(canvas: HTMLCanvasElement, size: number, tile: (cx: number, cy: number) => ImageBitmap | undefined) {
    this.canvas = canvas
    this.size = size
    this.tile = tile
    this.c = canvas.getContext('2d', { alpha: false })!
  }

  setParts(parts: Part[]) {
    this.parts = parts
    this.paths = parts.map(p => {
      const path = new Path2D()
      pieces(p, 5).forEach(({ x, y }, i) => i ? path.lineTo(x, y) : path.moveTo(x, y))
      return path
    })
  }

  draw({ me, way, vehicle, heading }: Here) {
    const { c, canvas, size } = this, ratio = Math.min(devicePixelRatio, 2), w = Math.round(canvas.clientWidth * ratio)
    if (!w) return
    if (canvas.width !== w) canvas.width = canvas.height = w
    const centre = me ?? vehicle
    // tiles of a whole number of pixels leave no gaps between them
    const edge = Math.round(size * w / AROUND), k = edge / size
    const ox = Math.round(w / 2 - centre.x * k), oy = Math.round(w / 2 + centre.y * k)
    const at = (p: Point): [number, number] => [ox + p.x * k, oy - p.y * k]

    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = PAPER
    c.fillRect(0, 0, w, w)
    for (let cx = Math.floor(-ox / edge); cx * edge + ox < w; cx++) for (let cy = Math.floor((oy - w) / edge); oy - (cy + 1) * edge < w && oy - cy * edge > 0; cy++) {
      const image = this.tile(cx, cy)
      if (image) c.drawImage(image, ox + cx * edge, oy - (cy + 1) * edge, edge, edge)
    }

    c.lineCap = c.lineJoin = 'round'
    const stroke = (path: Path2D, width: number, color: string) => {
      c.setTransform(k, 0, 0, -k, ox, oy)
      c.lineWidth = width * ratio / k
      c.strokeStyle = color
      c.stroke(path)
      c.setTransform(1, 0, 0, 1, 0, 0)
    }
    this.parts.forEach((p, i) => { if (i && !way) walk(c, at(this.parts[i - 1].track.point(this.parts[i - 1].to)), at(p.track.point(p.from)), ratio) })
    this.parts.forEach((_, i) => stroke(this.paths[i], 6, INK))
    this.parts.forEach((p, i) => stroke(this.paths[i], 4, p.color))
    for (const p of this.parts) p.stops.forEach((s, i) => dot(c, at(p.track.point(s)), (i === 0 || i === p.stops.length - 1 ? 4.5 : 3) * ratio, '#fff', 1.5 * ratio))

    drawArrow(c, at(vehicle), heading, ratio)
    if (way) drawWay(c, way.map(at), ratio)
    if (me) dot(c, at(me), 5 * ratio, AMBER, 2.5 * ratio)
    // where one changes, once it comes into view
    c.font = `bold ${12 * ratio}px ${FONT}`
    this.parts.slice(1).forEach((p, i) => {
      const [x, y] = at(this.parts[i].track.point(this.parts[i].to)), name = p.names[0], width = c.measureText(name).width, m = 6 * ratio
      if (x > 0 && x < w && y > 0 && y < w) label(c, name, Math.max(m, Math.min(w - m - width, x - width / 2)), y > 26 * ratio ? y - 9 * ratio : y + 18 * ratio, ratio)
    })
    drawScale(c, w, w, k, ratio)
  }
}
