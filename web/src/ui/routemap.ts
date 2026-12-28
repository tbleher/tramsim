// The large map: the whole route with names, over rivers, lakes, parks and districts. It opens with a click on the small one.
import { placeLabels, type Label } from './labels.ts'
import { dot, drawArrow, drawWay, drawScale, FONT, INK, pieces, PAPER, scaleLength, walk, type Here, type Part, type Point } from './minimap.ts'

/** Written by tools/make_places.py; UTM 32 metres. */
interface Places { names: [name: string, rank: number, x: number, y: number][]; rivers: number[][]; water: number[][]; green: number[][] }
const WATER = '#a9cbdc', GREEN = '#d3e2bf', FAINT = '#6f7a80', ON_GREEN = '#5c7a45', ON_WATER = '#3f7590'
const EDGE = 26                        // px free around the route
const REACH = 20                       // px around a stop that still count as a click on it
const LEAST = 1500                     // m, not closer than this

/** Scale in px/m and the middle, so that all points can be seen in a window of this size. */
export function fitInto(points: Point[], width: number, height: number, edge: number): Point & { k: number } {
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const free = (n: number) => Math.max(1, n - 2 * edge)
  return { x: (a + b) / 2, y: (c + d) / 2, k: Math.min(free(width) / Math.max(1, b - a), free(height) / Math.max(1, d - c), Math.min(width, height) / LEAST) }
}
/** What has to be named on the way: where it begins, where one changes, and where it ends. */
export function keyStops(parts: Part[]): { name: string; at: Point }[] {
  const out: { name: string; at: Point }[] = []
  const add = (name: string, at: Point) => { if (out.at(-1)?.name !== name) out.push({ name, at }) }
  for (const p of parts) {
    add(p.names[0], p.track.point(p.stops[0]))
    add(p.names.at(-1)!, p.track.point(p.stops.at(-1)!))
  }
  return out
}

/** A stop by the part of the way and its place among the stops there. */
export interface Place { part: number; stop: number }
/** The one nearest to a point of the picture; null if none is near. */
export function nearest(stops: [number, number][][], x: number, y: number, reach: number): Place | null {
  let best: Place | null = null, least = reach
  stops.forEach((l, part) => l.forEach(([a, b], stop) => { const d = Math.hypot(a - x, b - y); if (d < least) { least = d; best = { part, stop } } }))
  return best
}

export class RouteMap {
  private c: CanvasRenderingContext2D
  private canvas: HTMLCanvasElement
  private ground = document.createElement('canvas')     // everything but the vehicle; painted anew only for another route or size
  private parts: Part[] = []
  private origin: [number, number]
  private lines: [number, number][][]
  private places?: Places
  private asked = false
  private stale = true
  private at = { ox: 0, oy: 0, k: 1 }
  private stops: [number, number][][] = []              // where they are in the picture
  private pointed: Place | null = null

  /** origin: UTM position of the local zero point; lines: the stops of every line, for the pale lines in the background. */
  constructor(canvas: HTMLCanvasElement, origin: [number, number], lines: [number, number][][]) {
    this.canvas = canvas
    this.origin = origin
    this.lines = lines
    this.c = canvas.getContext('2d', { alpha: false })!
  }

  setParts(parts: Part[]) { this.parts = parts; this.stale = true; this.stops = []; this.pointed = null }

  /** The stop at a place in the window, in CSS pixels. */
  stopAt(x: number, y: number) {
    const ratio = this.canvas.width / (this.canvas.clientWidth || 1)
    return nearest(this.stops, x * ratio, y * ratio, REACH * ratio)
  }
  /** Shows the name of the stop below the mouse; whether there is one. */
  point(p: Place | null) { this.pointed = p; return !!p }

  /** The names are loaded when the map is opened for the first time; without them it shows the route alone. */
  private load() {
    if (this.asked) return
    this.asked = true
    import('./places.json').then(m => { this.places = m.default as unknown as Places; this.stale = true }, () => { this.asked = false })
  }

  draw({ me, way, vehicle, heading }: Here) {
    this.load()
    const { canvas, c } = this, ratio = Math.min(devicePixelRatio, 2), w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio)
    if (!w || !h || !this.parts.length) return
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; this.stale = true }
    if (this.stale) this.paint(w, h, ratio)
    c.drawImage(this.ground, 0, 0)
    const { ox, oy, k } = this.at, at = (p: Point): [number, number] => [ox + p.x * k, oy - p.y * k]
    drawArrow(c, at(vehicle), heading, 1.25 * ratio)
    if (way) drawWay(c, way.map(at), 1.2 * ratio)
    if (me) dot(c, at(me), 6 * ratio, '#ffc34d', 2.5 * ratio)
    const p = this.pointed, spot = p && this.stops[p.part]?.[p.stop]
    if (!p || !spot) return
    const name = this.parts[p.part].names[p.stop], size = 26 * ratio
    c.font = `bold ${15 * ratio}px ${FONT}`
    const wide = c.measureText(name).width + 16 * ratio, x = Math.max(0, Math.min(w - wide, spot[0] - wide / 2)), y = spot[1] > 1.7 * size ? spot[1] - 1.5 * size : spot[1] + .5 * size
    dot(c, spot, 6 * ratio, '#ffc34d', 2.2 * ratio)
    c.fillStyle = INK
    c.beginPath(); c.roundRect(x, y, wide, size, 3 * ratio); c.fill()
    c.fillStyle = '#fff'
    c.fillText(name, x + 8 * ratio, y + .7 * size)
  }

  private paint(w: number, h: number, ratio: number) {
    this.stale = false
    this.ground.width = w; this.ground.height = h
    const c = this.ground.getContext('2d', { alpha: false })!, small = w < 600 * ratio
    const points = this.parts.flatMap(p => pieces(p, 50)), { x, y, k } = fitInto(points, w, h, EDGE * ratio)
    const ox = w / 2 - x * k, oy = h / 2 + y * k
    this.at = { ox, oy, k }
    const at = (p: Point): [number, number] => [ox + p.x * k, oy - p.y * k]
    const [east, north] = this.origin, trace = (l: number[], from = 0) => { for (let i = from; i < l.length; i += 2) c.lineTo(ox + (l[i] - east) * k, oy - (l[i + 1] - north) * k) }
    c.fillStyle = PAPER
    c.fillRect(0, 0, w, h)
    c.lineCap = c.lineJoin = 'round'
    for (const [shapes, color] of [[this.places?.green, GREEN], [this.places?.water, WATER]] as const) for (const s of shapes ?? []) {
      c.beginPath(); trace(s); c.fillStyle = color; c.fill()
    }
    c.strokeStyle = WATER
    for (const r of this.places?.rivers ?? []) { c.beginPath(); trace(r, 1); c.lineWidth = Math.max(1.5 * ratio, r[0] * k); c.stroke() }
    c.strokeStyle = '#c3c0b8'; c.lineWidth = ratio
    for (const l of this.lines) { c.beginPath(); for (const [x, y] of l) c.lineTo(...at({ x, y })); c.stroke() }

    this.parts.forEach((p, i) => { if (i) walk(c, at(this.parts[i - 1].track.point(this.parts[i - 1].to)), at(p.track.point(p.from)), ratio) })
    const way = this.parts.map(p => pieces(p, 5 / k).map(at))
    for (const [width, color] of [[7, () => INK], [4.5, (i: number) => this.parts[i].color]] as const) way.forEach((l, i) => {
      c.beginPath(); for (const p of l) c.lineTo(...p)
      c.lineWidth = width * ratio; c.strokeStyle = color(i); c.stroke()
    })
    const keys = keyStops(this.parts)
    this.stops = this.parts.map(p => p.stops.map(s => at(p.track.point(s))))
    for (const p of this.stops.flat()) dot(c, p, 2.6 * ratio, '#fff', 1.2 * ratio)
    for (const s of keys) dot(c, at(s.at), 6 * ratio, '#fff', 2.2 * ratio)

    // names, the most important first
    type Text = Label & { text: string; font: string; color: string; box?: string }
    const texts: Text[] = [], add = (text: string, p: [number, number], size: number, bold: boolean, color: string, gap: number, more: Partial<Text> = {}) => {
      const font = `${bold ? 'bold ' : ''}${Math.round((small ? .88 : 1) * size * ratio)}px ${FONT}`
      c.font = font
      const pad = more.box ? 10 * ratio : 6 * ratio
      texts.push({ text, font, color, x: p[0], y: p[1], w: c.measureText(text).width + pad, h: (small ? .88 : 1) * size * 1.25 * ratio + (more.box ? 3 * ratio : 0), gap: gap * ratio, ...more })
    }
    for (const s of keys) add(s.name, at(s.at), 16, true, INK, 10, { must: true })
    this.parts.forEach((p, i) => {
      // the number of the line lies on its way: at the first of a few places where no other name is
      const [x, y] = way[i][Math.floor(way[i].length / 2)]
      add(p.line, [x, y], 14, true, light(p.color) ? INK : '#fff', 13, { box: p.color, must: true })
    })
    const areas = (this.places?.names ?? []).map(([name, rank, e, n]) => ({ name, rank, p: at({ x: e - east, y: n - north }) })).filter(({ p: [x, y] }) => x > 0 && y > 0 && x < w && y < h)
    const show = (rank: number, color: string, size: number) => {
      const shown: typeof areas = []                        // a river has its name in several places, but not too close together
      for (const a of areas) {
        if (a.rank !== rank || shown.some(b => b.name === a.name && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 220 * ratio)) continue
        shown.push(a)
        add(a.name, a.p, size, false, color, 0)
      }
    }
    show(0, FAINT, 15)
    show(4, ON_WATER, 12)
    for (const p of this.parts) p.stops.forEach((s, i) => { if (!keys.some(k => k.name === p.names[i])) add(p.names[i], at(p.track.point(s)), 12, false, INK, 6) })
    show(1, FAINT, 13)
    show(3, ON_GREEN, 12)
    show(2, FAINT, 12)
    const corners = [{ x: 0, y: h - 32 * ratio, w: 12 * ratio + scaleLength(Math.min(w, h) / k) * k, h: 32 * ratio }]        // the scale
    placeLabels(texts, way.flat(), w, h, corners).forEach((spot, i) => {
      if (!spot) return
      const t = texts[i], x = spot.x + t.w / 2, y = spot.y + t.h / 2
      c.font = t.font
      c.textAlign = 'center'; c.textBaseline = 'middle'
      if (t.box) {
        c.beginPath(); c.roundRect(spot.x, spot.y, t.w, t.h, 3 * ratio)
        c.fillStyle = t.box; c.fill(); c.lineWidth = 1.5 * ratio; c.strokeStyle = '#fff'; c.stroke()
      } else { c.lineWidth = 3.5 * ratio; c.strokeStyle = t.color === INK ? '#fffffff0' : '#ece9e2b0'; c.strokeText(t.text, x, y) }
      c.fillStyle = t.color
      c.fillText(t.text, x, y)
    })
    c.textAlign = 'left'; c.textBaseline = 'alphabetic'
    drawScale(c, w, h, k, ratio)
  }
}
const light = (color: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)); return .299 * r + .587 * g + .114 * b > 150 }
