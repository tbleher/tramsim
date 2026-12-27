// Small map in the corner: north is up, drawn from the ground and roofs of the loaded chunks. No other server is asked.
// Two views: the surroundings, or the whole route.
import type { Track } from '../model/ride.ts'

type Point = { x: number; y: number }
/** A piece of a ride on the map; stops are places along the track. */
export interface Part { track: Track; from: number; to: number; color: string; stops: number[] }
export interface Here { me?: Point; vehicle: Point; heading: number }     // me: the passenger, when not on board

export const AROUND = 900             // m from edge to edge; the city is loaded a little further than the corners
const INK = '#10202f', PAPER = '#ece9e2', AMBER = '#ffc34d'

/** Middle and width in metres of the square that shows all points, with a margin. */
export function fit(points: Point[]): Point & { width: number } {
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return { x: (a + b) / 2, y: (c + d) / 2, width: Math.max(AROUND, 1.16 * Math.max(b - a, d - c)) }
}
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

export class Minimap {
  wide = false
  private c: CanvasRenderingContext2D
  private parts: Part[] = []
  private paths: Path2D[] = []
  private all = { x: 0, y: 0, width: AROUND }
  private net = new Path2D()
  private canvas: HTMLCanvasElement
  private size: number
  private tile: (cx: number, cy: number) => ImageBitmap | undefined

  /** size: edge of a chunk in m; lines: the stops of every line, for the pale lines in the background. */
  constructor(canvas: HTMLCanvasElement, size: number, tile: (cx: number, cy: number) => ImageBitmap | undefined, lines: [number, number][][]) {
    this.canvas = canvas
    this.size = size
    this.tile = tile
    this.c = canvas.getContext('2d', { alpha: false })!
    for (const l of lines) l.forEach(([x, y], i) => i ? this.net.lineTo(x, y) : this.net.moveTo(x, y))
  }

  setParts(parts: Part[]) {
    this.parts = parts
    this.paths = parts.map(p => {
      const path = new Path2D()
      pieces(p, 5).forEach(({ x, y }, i) => i ? path.lineTo(x, y) : path.moveTo(x, y))
      return path
    })
    this.all = fit(parts.flatMap(p => pieces(p, 50)))
  }

  draw({ me, vehicle, heading }: Here) {
    const { c, canvas, size } = this, ratio = Math.min(devicePixelRatio, 2), w = Math.round(canvas.clientWidth * ratio)
    if (!w) return
    if (canvas.width !== w) canvas.width = canvas.height = w
    const centre = this.wide ? this.all : { ...(me ?? vehicle), width: AROUND }
    // tiles of a whole number of pixels leave no gaps between them
    const edge = Math.round(size * w / centre.width), k = this.wide ? w / centre.width : edge / size
    const ox = Math.round(w / 2 - centre.x * k), oy = Math.round(w / 2 + centre.y * k)
    const at = (p: Point): [number, number] => [ox + p.x * k, oy - p.y * k]

    c.setTransform(1, 0, 0, 1, 0, 0)
    c.fillStyle = PAPER
    c.fillRect(0, 0, w, w)
    if (!this.wide) for (let cx = Math.floor(-ox / edge); cx * edge + ox < w; cx++) for (let cy = Math.floor((oy - w) / edge); oy - (cy + 1) * edge < w && oy - cy * edge > 0; cy++) {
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
    if (this.wide) stroke(this.net, 1, '#c3c0b8')
    for (let i = 1; i < this.parts.length; i++) {               // the walk to the next vehicle
      const a = this.parts[i - 1], b = this.parts[i]
      c.beginPath()
      c.moveTo(...at(a.track.point(a.to)))
      c.lineTo(...at(b.track.point(b.from)))
      c.setLineDash([.1, 4 * ratio])
      c.lineWidth = 2.5 * ratio
      c.strokeStyle = INK
      c.stroke()
      c.setLineDash([])
    }
    const dot = (p: Point, r: number, fill: string, line = 1.5) => {
      c.beginPath()
      c.arc(...at(p), r * ratio, 0, 7)
      c.fillStyle = fill
      c.fill()
      c.lineWidth = line * ratio
      c.strokeStyle = INK
      c.stroke()
    }
    this.parts.forEach((_, i) => stroke(this.paths[i], this.wide ? 4.5 : 6, INK))
    this.parts.forEach((p, i) => stroke(this.paths[i], this.wide ? 3 : 4, p.color))
    for (const p of this.parts) p.stops.forEach((s, i) => {
      const end = i === 0 || i === p.stops.length - 1           // also where one changes
      if (end || !this.wide) dot(p.track.point(s), end ? 4.5 : 3, '#fff')
    })

    const [x, y] = at(vehicle)
    c.translate(x, y)
    c.rotate(-heading)
    c.scale(ratio, ratio)
    c.beginPath()
    c.moveTo(11, 0); c.lineTo(-7, 7.5); c.lineTo(-3.5, 0); c.lineTo(-7, -7.5)
    c.closePath()
    c.lineWidth = 4
    c.strokeStyle = INK
    c.stroke()
    c.fillStyle = AMBER
    c.fill()
    c.setTransform(1, 0, 0, 1, 0, 0)
    if (me) dot(me, 5, AMBER, 2.5)

    const length = scaleLength(w / k), text = length < 1000 ? `${length} m` : `${length / 1000} km`, m = 9 * ratio
    c.font = `${11 * ratio}px "Ubuntu", "Segoe UI", system-ui, sans-serif`
    const label = (s: string, x: number, y: number) => {
      c.lineWidth = 3 * ratio
      c.strokeStyle = PAPER
      c.strokeText(s, x, y)
      c.fillStyle = INK
      c.fillText(s, x, y)
    }
    c.fillStyle = PAPER
    c.fillRect(m - ratio, w - m - 2 * ratio, length * k + 2 * ratio, 4 * ratio)
    c.fillStyle = INK
    c.fillRect(m, w - m - ratio, length * k, 2 * ratio)
    label(text, m, w - m - 5 * ratio)
  }
}
