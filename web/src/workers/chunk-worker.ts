// Downloads a chunk and turns it into ready-to-draw arrays, away from the main thread.
import { thingsInTheWay } from '../model/waiting.ts'
import { facades } from '../model/facades.ts'
import { parseChunk, unpack, type ChunkHead, type HouseNumber, type Landmark, type ShopSign, type StreetSign } from '../model/format.ts'
import { barriers, type Barriers } from '../model/barriers.ts'
import { COSTS, FENCE, WALL } from '../model/walk.ts'
import { GREENS, type Season } from '../model/seasons.ts'

export interface Mesh { pos: Float32Array; normal?: Float32Array; uv?: Float32Array; color?: Uint8Array; index?: Uint32Array; rooms?: Int16Array }
export interface ChunkData {
  base: number; terrain: Mesh; buildings?: Mesh; deck?: Mesh; parapet?: Mesh; rails?: Mesh; wires?: Float32Array; trees?: Float32Array; things?: Float32Array; barriers?: Barriers; fences?: Float32Array; signs?: StreetSign[]; shops?: ShopSign[]; numbers?: HouseNumber[]; landmarks?: Landmark[]
}
export type Request = { op: 'load'; key: string; url: string; size: number; grid: number; q: number; kinds: string[]; colours: string[]; season: Season }
  | { op: 'paint'; key: string; px: number; season: Season } | { op: 'map'; key: string; px: number } | { op: 'walk'; key: string } | { op: 'drop'; key: string }
export type Reply = { op: 'load'; key: string; data?: ChunkData; error?: string } | { op: 'walk'; key: string; cost: Uint8Array } | { op: 'paint'; key: string; px: number; image: ImageBitmap }
  | { op: 'map'; key: string; image: ImageBitmap }

const GROUND: Record<string, string> = {
  pavement: '#c4bfb4', sand: '#d5c9a8', grass: '#8fae6b', wood: '#6f9257', garden: '#9ab873', pitch: '#a9b98a', water: '#6d9bab', railbed: '#978d80',
  plaza: '#cfc9bd', sidewalk: '#b5b0a7', kerb: '#d6d2c8', path: '#cdc4b2', road: '#6f7277', cycleway: '#a8786c', platform: '#dad6cd',
  dashes: '#e6e6e2', marking: '#e6e6e2', ford: '#dcdcd8',
  track: '#63666b', grasstrack: '#86a564',
  wheat: '#b9b871', barley: '#d2be7c', maize: '#7f9e52', rape: '#a2aa64', clover: '#86ae5f', heath: '#a8a87a', orchard: '#93b06e',
}
/** Colours of the small map; other kinds of ground are left out there. */
const MAP: Record<string, string> = {
  sand: '#e6dfc9', grass: '#cfe0b8', wood: '#b9d3a2', garden: '#d5e3c1', pitch: '#cadbb6', water: '#9cc6dc', railbed: '#d8d3ca', plaza: '#f5f3ee',
  path: '#f7f5f0', road: '#ffffff', cycleway: '#f7f5f0', platform: '#f7f5f0', track: '#ffffff', grasstrack: '#cfe0b8',
  wheat: '#ebe6cd', barley: '#ebe6cd', maize: '#ebe6cd', rape: '#ebe6cd', clover: '#ebe6cd', heath: '#dde0c3', orchard: '#d5e3c1',
}
const hex = (s: string) => [1, 3, 5].map(i => Math.round(255 * (parseInt(s.slice(i, i + 2), 16) / 255) ** 2.2))
const WALLS = ['#eee3c8', '#e8d6ae', '#f1ece0', '#e3cfa8', '#ead9c2', '#dcd6c8', '#efe2b8', '#e6c9a6',
  '#f0e6d3', '#d9cdb8', '#e9dfd2', '#e2d9bd', '#edd9b4', '#d3cec4', '#f2e9d2', '#e5d2bb'].map(hex)
const ROOFS = ['#b0654a', '#a65a42', '#b8705a', '#9c5a48', '#a8664f', '#8f5748', '#b26d50', '#7d6a63'].map(hex)
const FLATS = ['#9a9890', '#a5a29a', '#8f8f8c', '#adaaa0'].map(hex)

const grounds = new Map<string, { head: ChunkHead; kinds: string[]; size: number; roofs?: Float32Array; things?: Float32Array; fences?: Float32Array }>()

/** colours: those from the map, numbered from 1 in the last byte of attr; without one the tone chooses an invented colour. */
function buildings(q: number, p: Int16Array, idx: Uint32Array, attr: Uint8Array, colours: string[], floors: Int16Array): Mesh {
  const known = colours.map(hex)
  const n = p.length / 3, pos = new Float32Array(3 * n), normal = new Float32Array(3 * n), color = new Uint8Array(3 * n)
  for (let i = 0; i < n; i++) {
    pos[3 * i] = p[3 * i] / q; pos[3 * i + 1] = p[3 * i + 2] / q; pos[3 * i + 2] = -p[3 * i + 1] / q
    const tone = attr[4 * i], kind = attr[4 * i + 1]
    const c = known[attr[4 * i + 3] - 1] ?? (kind === 0 ? WALLS[tone] : kind === 1 ? ROOFS[tone % 8] : FLATS[tone % 4])
    const shade = kind === 0 ? 0.72 + 0.28 * Math.min(1, attr[4 * i + 2] / 120) : 1      // darker towards the street
    for (let k = 0; k < 3; k++) color[3 * i + k] = c[k] * shade
  }
  // Vertices are never shared between surfaces, so summing gives flat normals.
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2]
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const i of [a, b, c]) { normal[i] += nx; normal[i + 1] += ny; normal[i + 2] += nz }
  }
  for (let i = 0; i < 3 * n; i += 3) {
    const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1
    normal[i] /= l; normal[i + 1] /= l; normal[i + 2] /= l
  }
  return { pos, normal, color, index: idx.slice(), rooms: facades(pos, normal, idx, i => attr[4 * i + 1] === 0, floors, q) }
}

function terrain(d: Int16Array, size: number, grid: number): Mesh {
  const n = Math.round(size / grid) + 1, h = new Float32Array(n * n)
  for (let j = 0, first = 0; j < n; j++) {
    let v = first += d[j * n]
    h[j * n] = v / 100
    for (let i = 1; i < n; i++) h[j * n + i] = (v += d[j * n + i]) / 100
  }
  const pos = new Float32Array(3 * n * n), normal = new Float32Array(3 * n * n), uv = new Float32Array(2 * n * n)
  const at = (i: number, j: number) => h[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))]
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    pos.set([i * grid, h[k], -j * grid], 3 * k)
    uv.set([i / (n - 1), 1 - j / (n - 1)], 2 * k)
    const dx = (at(i - 1, j) - at(i + 1, j)) / (2 * grid), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * grid), l = Math.hypot(dx, 1, dz)
    normal.set([dx / l, 1 / l, dz / l], 3 * k)
  }
  const index = new Uint32Array(6 * (n - 1) ** 2)
  for (let j = 0, k = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++, k += 6) {
    const a = j * n + i
    index.set([a, a + 1, a + n + 1, a, a + n + 1, a + n], k)
  }
  return { pos, normal, uv, index }
}

function rails(q: number, p: Int16Array, runs: number[]): { rails: Mesh; wires: Float32Array } {
  const pos: number[] = [], index: number[] = [], wires: number[] = []
  let o = 0
  for (const n of runs) {
    const P = (i: number) => [p[3 * (o + i)] / q, p[3 * (o + i) + 2] / q, -p[3 * (o + i) + 1] / q]
    for (const side of [-0.7175, 0.7175]) {
      const first = pos.length / 3
      for (let i = 0; i < n; i++) {
        const a = P(Math.max(0, i - 1)), b = P(Math.min(n - 1, i + 1)), c = P(i)
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, rx = -(b[2] - a[2]) / l, rz = (b[0] - a[0]) / l
        for (const w of [side - 0.03, side + 0.03]) pos.push(c[0] + rx * w, c[1] + 0.045, c[2] + rz * w)
        if (i) { const k = first + 2 * i; index.push(k - 2, k, k - 1, k - 1, k, k + 1) }
      }
    }
    for (let i = 1; i < n; i++) for (const c of [P(i - 1), P(i)]) wires.push(c[0], c[1] + 5.6, c[2])
    o += n
  }
  return { rails: { pos: new Float32Array(pos), index: new Uint32Array(index) }, wires: new Float32Array(wires) }
}

function deck(q: number, size: number, p: Int16Array, idx: Uint32Array): Mesh {
  const n = p.length / 3, pos = new Float32Array(3 * n), normal = new Float32Array(3 * n), uv = new Float32Array(2 * n)
  for (let i = 0; i < n; i++) {
    const x = p[3 * i] / q, y = p[3 * i + 1] / q
    pos.set([x, p[3 * i + 2] / q, -y], 3 * i); normal[3 * i + 1] = 1; uv.set([x / size, 1 - y / size], 2 * i)
  }
  return { pos, normal, uv, index: idx.slice() }
}

function parapet(q: number, p: Int16Array): Mesh {
  const pos: number[] = [], normal: number[] = []
  for (let i = 0; i < p.length; i += 6) {
    const a = [p[i] / q, p[i + 2] / q, -p[i + 1] / q], b = [p[i + 3] / q, p[i + 5] / q, -p[i + 4] / q]
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, nx = -(b[2] - a[2]) / l, nz = (b[0] - a[0]) / l
    const v = (c: number[], h: number) => { pos.push(c[0], c[1] + h, c[2]); normal.push(nx, 0, nz) }
    v(a, -1.4); v(b, -1.4); v(b, 1); v(a, -1.4); v(b, 1); v(a, 1)
  }
  return { pos: new Float32Array(pos), normal: new Float32Array(normal) }
}

/** The ground from above, north is up; kinds without a colour are skipped. */
function draw(c: OffscreenCanvasRenderingContext2D, { head, kinds }: { head: ChunkHead; kinds: string[] }, colors: Record<string, string>) {
  c.lineCap = c.lineJoin = 'round'
  for (const [kind, width, ...rest] of head.ground) {
    if (!colors[kinds[kind]]) continue
    const rings = (width ? [rest as unknown as number[]] : rest) as number[][]
    c.beginPath()
    for (const ring of rings.flatMap(r => Array.isArray(r[0]) ? r as unknown as number[][] : [r])) {
      for (let i = 0; i < ring.length; i += 2) i ? c.lineTo(ring[i], ring[i + 1]) : c.moveTo(ring[i], ring[i + 1])
      if (!width) c.closePath()
    }
    c.fillStyle = c.strokeStyle = colors[kinds[kind]]
    if (width) {
      const marks = ['dashes', 'marking', 'ford'].includes(kinds[kind])
      c.setLineDash(kinds[kind] === 'dashes' ? [30, 60] : kinds[kind] === 'ford' ? [5, 3] : [])
      c.lineCap = marks ? 'butt' : 'round'
      c.lineWidth = width
      c.stroke()
    } else c.fill('evenodd')
  }
}

/** Corners of all roof triangles from above in m, x east and y south, turned the same way round so that they can be filled as one. */
function roofs(q: number, size: number, p: Int16Array, idx: Uint32Array, attr: Uint8Array): Float32Array {
  const out: number[] = []
  for (let t = 0; t < idx.length; t += 3) {
    if (attr[4 * idx[t] + 1] === 0) continue            // a wall
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map(i => [p[3 * i] / q, size - p[3 * i + 1] / q])
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (Math.abs(area) > .01) out.push(...a, ...(area > 0 ? [...b, ...c] : [...c, ...b]))
  }
  return new Float32Array(out)
}

function map(key: string, px: number): ImageBitmap {
  const g = grounds.get(key)!, canvas = new OffscreenCanvas(px, px), c = canvas.getContext('2d', { alpha: false })!
  c.fillStyle = '#ece9e2'
  c.fillRect(0, 0, px, px)
  c.scale(px / (g.size * 10), px / (g.size * 10))
  draw(c, g, MAP)
  c.scale(10, 10)
  c.beginPath()
  const r = g.roofs ?? []
  for (let i = 0; i < r.length; i += 6) { c.moveTo(r[i], r[i + 1]); c.lineTo(r[i + 2], r[i + 3]); c.lineTo(r[i + 4], r[i + 5]); c.closePath() }
  c.fillStyle = '#cdc3b5'
  c.fill()
  return canvas.transferToImageBitmap()
}

/** How pleasant each square metre is to walk on, see model/walk.ts; from north to south. */
function walkable(key: string): Uint8Array {
  const g = grounds.get(key)!, { size, head, kinds } = g, canvas = new OffscreenCanvas(size, size), c = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!
  const grey = (v: number) => `rgb(${v},${v},${v})`, colors = Object.fromEntries(Object.entries(COSTS).map(([k, v]) => [k, grey(v)]))
  c.fillStyle = colors.pavement
  c.fillRect(0, 0, size, size)
  c.scale(.1, .1)
  const { marking, ford, ...rest } = colors
  draw(c, g, rest)
  // paths go on across the road, and marked crossings are wider than their lines
  draw(c, { head: { ...head, ground: head.ground.filter(l => kinds[l[0]] === 'path' && l[1]) }, kinds }, { path: grey(COSTS.path + 4) })
  const line = kinds.indexOf('path')                    // as a plain line
  const wide = (l: ChunkHead['ground'][0], width: number) => [line, width, ...l.slice(2)] as unknown as ChunkHead['ground'][0]
  const crossings = head.ground.flatMap(l => {
    if (kinds[l[0]] === 'ford') return [wide(l, 40)]
    const [x1, y1, x2, y2, more] = (Array.isArray(l[2]) ? l[2] : l.slice(2)) as unknown as number[]
    return kinds[l[0]] === 'marking' && more === undefined && Math.hypot(x2 - x1, y2 - y1) < 40 ? [wide(l, 12)] : []        // a stripe of a zebra
  })
  draw(c, { head: { ...head, ground: crossings }, kinds }, { path: marking ?? ford })
  c.scale(10, 10)
  const t = g.things ?? []
  c.strokeStyle = grey(WALL)
  for (let i = 0; i < t.length; i += 7) if (t[i + 3] === 2) {       // shelters
    const a = t[i + 4] * Math.PI / 180, half = t[i + 5] / 2
    c.lineWidth = t[i + 6] + .4
    c.beginPath(); c.moveTo(t[i] - Math.sin(a) * half, size + t[i + 2] - Math.cos(a) * half); c.lineTo(t[i] + Math.sin(a) * half, size + t[i + 2] + Math.cos(a) * half); c.stroke()
  }
  c.lineCap = 'butt'
  for (const [x1, y1, x2, y2, half] of thingsInTheWay(t).filter(o => o[4] > .8)) {        // openings and lifts of the underground
    c.lineWidth = 2 * half
    c.beginPath(); c.moveTo(x1, size + y1); c.lineTo(x2 + .01, size + y2); c.stroke()
  }
  for (const [x, y, , , , long, wide] of head.landmarks ?? []) { c.lineWidth = Math.max(.6, (long + wide) / 2); c.lineCap = 'round'; c.beginPath(); c.moveTo(x, size - y); c.lineTo(x + .01, size - y); c.stroke() }
  c.strokeStyle = grey(FENCE)
  c.lineWidth = 1.2
  c.lineCap = 'butt'
  const f = g.fences ?? []
  c.beginPath()
  for (let i = 0; i < f.length; i += 5) { c.moveTo(f[i], f[i + 1]); c.lineTo(f[i + 2], f[i + 3]) }
  c.stroke()
  const r = g.roofs ?? []
  c.beginPath()
  for (let i = 0; i < r.length; i += 6) { c.moveTo(r[i], r[i + 1]); c.lineTo(r[i + 2], r[i + 3]); c.lineTo(r[i + 4], r[i + 5]); c.closePath() }
  c.fillStyle = c.strokeStyle = grey(WALL)
  c.lineWidth = .8
  c.fill()
  c.stroke()
  const d = c.getImageData(0, 0, size, size).data
  return Uint8Array.from({ length: size * size }, (_, i) => d[4 * i])
}
/** From above: both ends of each piece, x east and y south, and half its thickness, in m. */
function fenceLines(p: Int16Array, runs: number[], q: number, size: number): Float32Array {
  const out: number[] = []
  let at = 0
  for (let r = 0; r < runs.length; r += 4) {
    for (let i = at + 1; i < at + runs[r]; i++) out.push(p[3 * i - 3] / q, size - p[3 * i - 2] / q, p[3 * i] / q, size - p[3 * i + 1] / q, runs[r + 3] / 200)
    at += runs[r]
  }
  return new Float32Array(out)
}

let grain: OffscreenCanvas
function paint(key: string, px: number, season: Season): ImageBitmap {
  const colors = { ...GROUND, ...GREENS[season] }
  const ground = grounds.get(key)!, { size } = ground
  const canvas = new OffscreenCanvas(px, px), c = canvas.getContext('2d', { alpha: false })!
  c.fillStyle = colors.pavement
  c.fillRect(0, 0, px, px)
  c.save()
  c.scale(px / (size * 10), px / (size * 10))           // file units are decimetres
  draw(c, ground, colors)
  c.restore()
  if (px >= 1024) {                                     // a little grain, or large areas give no sense of speed
    if (!grain) {
      grain = new OffscreenCanvas(256, 256)
      const g = grain.getContext('2d')!, d = g.createImageData(256, 256)
      for (let i = 0; i < d.data.length; i += 4) { d.data.fill(Math.random() < .5 ? 0 : 255, i, i + 3); d.data[i + 3] = Math.random() * 26 }
      g.putImageData(d, 0, 0)
    }
    c.fillStyle = c.createPattern(grain, 'repeat')!
    c.fillRect(0, 0, px, px)
  }
  return canvas.transferToImageBitmap()
}

async function load(m: Extract<Request, { op: 'load' }>): Promise<ChunkData> {
  const res = await fetch(m.url)
  if (!res.ok) throw new Error(`${res.status} for ${m.url}`)
  const c = parseChunk(await unpack(res)), has = (s: string) => s in c.head.sections
  grounds.set(m.key, { head: c.head, kinds: m.kinds, size: m.size, roofs: has('bpos') ? roofs(m.q, m.size, c.i16('bpos'), c.u32('bidx'), c.u8('battr')) : undefined })
  const trees = has('trees') ? c.i16('trees') : undefined, t = trees && new Float32Array(trees.length)
  if (trees && t) for (let i = 0; i < t.length; i += 4)
    t.set([trees[i] / m.q, trees[i + 2] / m.q, -trees[i + 1] / m.q, trees[i + 3] / m.q], i)
  const raw = has('things') ? c.i16('things') : undefined, things = raw && new Float32Array(raw.length)
  if (raw && things) for (let i = 0; i < raw.length; i += 7)
    things.set([raw[i] / m.q, raw[i + 2] / m.q, -raw[i + 1] / m.q, raw[i + 3], raw[i + 4], raw[i + 5] / 10, raw[i + 6] / 10], i)
  Object.assign(grounds.get(m.key)!, { things: things?.slice(), fences: c.head.barriers && fenceLines(c.i16('barriers'), c.head.barriers, m.q, m.size) })
  return {
    base: c.head.base,
    terrain: terrain(c.i16('terrain'), m.size, m.grid),
    buildings: has('bpos') ? buildings(m.q, c.i16('bpos'), c.u32('bidx'), c.u8('battr'), m.colours, c.i16('bfloor')) : undefined,
    deck: has('dpos') ? deck(m.q, m.size, c.i16('dpos'), c.u32('didx')) : undefined,
    parapet: has('dedge') ? parapet(m.q, c.i16('dedge')) : undefined,
    ...(has('rail') ? rails(m.q, c.i16('rail'), c.head.runs) : {}),
    barriers: c.head.barriers && barriers(c.i16('barriers'), c.head.barriers, m.q, m.season),
    trees: t, things, fences: grounds.get(m.key)!.fences?.slice(), signs: c.head.signs, shops: c.head.shops, numbers: c.head.numbers, landmarks: c.head.landmarks,
  }
}

const buffers = (o: object): ArrayBuffer[] => Object.values(o).flatMap(v =>
  ArrayBuffer.isView(v) ? [v.buffer as ArrayBuffer] : v && typeof v === 'object' ? buffers(v) : [])
const send = (r: Reply, t: Transferable[] = []) => (postMessage as (m: Reply, t: Transferable[]) => void)(r, t)

onmessage = async (e: MessageEvent<Request>) => {
  const m = e.data
  if (m.op === 'drop') grounds.delete(m.key)
  else if (m.op === 'paint') { if (grounds.has(m.key)) { const image = paint(m.key, m.px, m.season); send({ op: 'paint', key: m.key, px: m.px, image }, [image]) } }
  else if (m.op === 'walk') { if (grounds.has(m.key)) { const cost = walkable(m.key); send({ op: 'walk', key: m.key, cost }, [cost.buffer as ArrayBuffer]) } }
  else if (m.op === 'map') { if (grounds.has(m.key)) { const image = map(m.key, m.px); send({ op: 'map', key: m.key, image }, [image]) } }
  else try { const data = await load(m); send({ op: 'load', key: m.key, data }, buffers(data)) }
  catch (err) { send({ op: 'load', key: m.key, error: String(err) }) }
}
