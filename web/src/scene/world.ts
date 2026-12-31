// Keeps the part of the city around the tram in memory: loads ahead, drops behind.
import * as THREE from 'three'
import { wireMaterial } from './wires.ts'
import { distance, thingsInTheWay, type Obstacle } from '../model/waiting.ts'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { withWindows } from './atmosphere.ts'
import { COSTS, type Ground, type Spot } from '../model/walk.ts'
import { barrierMeshes } from './barriers.ts'
import { disposeFurniture, furniture } from './furniture.ts'
import type { HouseNumber, Index, Landmark, ShopSign, StreetSign } from '../model/format.ts'
import { treeLook, type Season } from '../model/seasons.ts'
import { HouseNumbers } from './housenumbers.ts'
import { Landmarks } from './landmarks.ts'
import { ShopSigns } from './shopsigns.ts'
import { StreetSigns } from './streetsigns.ts'
import type { ChunkData, Mesh, Reply, Request } from '../workers/chunk-worker.ts'

const LOAD = 620, DROP = 820          // m from the tram
export const AHEAD = 900              // the way ahead is fetched earlier,
const BESIDE = 420                    // this far to each side
const PARALLEL = 6
const SIGNS_ON = 160, SIGNS_OFF = 220 // street name signs exist only this near; further away nobody can read them
const PLATES_ON = 90, PLATES_OFF = 130 // numbers on the houses, which fade out at 75 m
const SMALL_ON = 200, SMALL_OFF = 260 // benches, bicycles and the like
const MARKS_ON = 320, MARKS_OFF = 380 // memorials and fountains
const MAP_ON = 600, MAP_PX = 256     // pictures for the small map: how near, m, and their size
const RETRY_MS = 4000

interface Chunk {
  key: string; cx: number; cy: number; state: 'loading' | 'ready' | 'failed'; retryAt: number
  group?: THREE.Group; ground?: THREE.MeshLambertMaterial; px: number; asked: number
  names?: StreetSign[]; signs?: StreetSigns
  shops?: ShopSign[]; boards?: ShopSigns
  numbers?: HouseNumber[]; plates?: HouseNumbers
  landmarks?: Landmark[]; marks?: Landmarks
  things?: Float32Array; fences?: Float32Array; small?: THREE.Group
  map?: ImageBitmap; mapAsked?: boolean
  terrain?: THREE.BufferAttribute; deck?: Mesh; cost?: (cost: Uint8Array) => void
}

export class World {
  readonly root = new THREE.Group()
  bytes = 0
  mapped = false                       // whether the small map is on show and needs its pictures
  private chunks = new Map<string, Chunk>()
  private known = new Map<string, [number, number, number]>()
  private workers: Worker[]
  private inbox: Reply[] = []
  private mat = {
    building: withWindows(new THREE.MeshLambertMaterial({ vertexColors: true })),
    rail: new THREE.MeshLambertMaterial({ color: '#a3a9ae', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }),
    wire: wireMaterial(.02),             // a little thicker than in reality, as it belongs to the picture
    stone: new THREE.MeshLambertMaterial({ color: '#b9ab93', side: THREE.DoubleSide }),
    tree: new THREE.MeshLambertMaterial({ vertexColors: true }),
    bare: thickened(new THREE.MeshLambertMaterial({ vertexColors: true })),
  }
  private green = treeGeometry(['#4c7037', '#8bb058'], ['#4c7037', '#7da24f'])
  private tinted = treeGeometry(['#8a8a8a', '#ffffff'], ['#8a8a8a', '#eeeeee'])     // for leaves of any colour
  private bare = bareTree()
  private season: Season = 'summer'

  constructor(private index: Index, private dir: string, private maxAnisotropy: number) {
    for (const c of index.chunks) this.known.set(`${c[0]}_${c[1]}`, c)
    this.workers = [0, 1].map(() => {
      const w = new Worker(new URL('../workers/chunk-worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<Reply>) => this.inbox.push(e.data)
      return w
    })
  }

  /** Loaded parts of the city are fetched again, from the browser's cache. */
  setSeason(s: Season) {
    if (s === this.season) return
    this.season = s
    for (const c of [...this.chunks.values()]) this.drop(c)
  }

  /** The picture of a chunk for the small map, once it is there. */
  mapOf(cx: number, cy: number) { return this.chunks.get(`${cx}_${cy}`)?.map }

  /** The ground around two places for the way on foot between them; parts that are not loaded count as pavement. */
  async ground(a: Spot, b: Spot, margin = 60): Promise<Ground> {
    const x0 = Math.floor(Math.min(a.x, b.x) - margin), y1 = Math.ceil(Math.max(a.y, b.y) + margin), s = this.index.chunk
    const w = Math.ceil(Math.max(a.x, b.x) + margin) - x0, h = y1 - Math.floor(Math.min(a.y, b.y) - margin), cost = new Uint8Array(w * h).fill(COSTS.pavement)
    await Promise.all([...this.chunks.values()].map(async c => {
      if (c.state !== 'ready' || c.cx * s >= x0 + w || (c.cx + 1) * s <= x0 || c.cy * s >= y1 || (c.cy + 1) * s <= y1 - h) return
      const part = await new Promise<Uint8Array | undefined>(done => { c.cost = done; this.post(c, { op: 'walk', key: c.key }); setTimeout(done, 3000) })
      if (!part) return
      const dx = c.cx * s - x0, dy = y1 - (c.cy + 1) * s
      for (let r = Math.max(0, -dy); r < s && r + dy < h; r++) for (let i = Math.max(0, -dx); i < s && i + dx < w; i++) cost[(r + dy) * w + i + dx] = part[r * s + i]
    }))
    return { cost, w, h, x0, y1 }
  }
  /** What stands around a place, for the choice of where to wait. */
  obstacles(x: number, y: number, r = 25): Obstacle[] {
    const out: Obstacle[] = [], s = this.index.chunk
    for (const c of this.chunks.values()) {
      if (!c.group || this.distance(c, x, y) > r) continue
      const f = c.fences ?? [], all = c.things ? thingsInTheWay(c.things) : [], left = c.cx * s, foot = c.cy * s
      for (const [lx, ly, , , , long, wide] of c.landmarks ?? []) all.push([lx, -ly, lx, -ly, Math.max(.3, (long + wide) / 4)])
      for (let i = 0; i < f.length; i += 5) all.push([f[i], f[i + 1] - s, f[i + 2], f[i + 3] - s, f[i + 4]])
      for (const o of all) {
        const p: Obstacle = [left + o[0], foot - o[1], left + o[2], foot - o[3], o[4]]
        if (distance(p, x, y) < r) out.push(p)
      }
    }
    return out
  }
  /** The lights of the street lamps on the map around a place. */
  lamps(x: number, y: number, r: number): { x: number; y: number; z: number }[] {
    const out: { x: number; y: number; z: number }[] = []
    for (const c of this.chunks.values()) {
      const t = c.things
      if (!t || !c.group || this.distance(c, x, y) > r) continue
      for (let i = 0; i < t.length; i += 7) {
        const kind = t[i + 3]
        if (kind !== 0 && kind !== 1 && kind !== 8) continue
        const a = t[i + 4] * Math.PI / 180, arm = kind === 1 ? 0 : t[i + 6], p = { x: c.cx * this.index.chunk + t[i] + Math.cos(a) * arm, y: c.cy * this.index.chunk - t[i + 2] + Math.sin(a) * arm, z: c.group.position.y + t[i + 1] + t[i + 5] }
        if (Math.hypot(p.x - x, p.y - y) < r) out.push(p)
      }
    }
    return out
  }
  /** Height of the ground, or of the bridge that is nearest to the height where one just was. */
  height(x: number, y: number, last: number): number | undefined {
    const s = this.index.chunk, c = this.chunks.get(`${Math.floor(x / s)}_${Math.floor(y / s)}`), base = c?.group?.position.y ?? 0
    if (!c?.terrain) return
    const n = Math.round(s / this.index.grid) + 1, u = x - c.cx * s, v = y - c.cy * s
    const i = Math.min(n - 2, Math.floor(u / this.index.grid)), j = Math.min(n - 2, Math.floor(v / this.index.grid)), a = u / this.index.grid - i, b = v / this.index.grid - j, t = c.terrain
    let best = base + (t.getY(j * n + i) * (1 - a) + t.getY(j * n + i + 1) * a) * (1 - b) + (t.getY((j + 1) * n + i) * (1 - a) + t.getY((j + 1) * n + i + 1) * a) * b
    const p = c.deck?.pos, index = c.deck?.index
    if (p && index) for (let k = 0; k < index.length; k += 3) {
      const [A, B, C] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]], z = -v
      const d = (p[B + 2] - p[C + 2]) * (p[A] - p[C]) + (p[C] - p[B]) * (p[A + 2] - p[C + 2])
      if (Math.abs(d) < 1e-6) continue
      const l = ((p[B + 2] - p[C + 2]) * (u - p[C]) + (p[C] - p[B]) * (z - p[C + 2])) / d, m = ((p[C + 2] - p[A + 2]) * (u - p[C]) + (p[A] - p[C]) * (z - p[C + 2])) / d
      if (l < 0 || m < 0 || l + m > 1) continue
      const h = base + l * p[A + 1] + m * p[B + 1] + (1 - l - m) * p[C + 1]
      if (Math.abs(h - last) < Math.abs(best - last)) best = h
    }
    return best
  }

  /** The square at a place, for debugging. */
  square(x: number, y: number) {
    const s = this.index.chunk, square = `${Math.floor(x / s)}_${Math.floor(y / s)}`, c = this.chunks.get(square)
    return { square, state: !this.known.has(square) ? 'nicht gebaut' : c?.state === 'ready' ? 'geladen' : c?.state === 'failed' ? 'Fehler' : 'lädt' }
  }

  private post(c: Chunk, m: Request) { this.workers[Math.abs(c.cx + c.cy) % 2].postMessage(m) }

  private distance(c: { cx: number; cy: number }, x: number, y: number) {
    const s = this.index.chunk
    return Math.hypot(Math.max(c.cx * s - x, 0, x - (c.cx + 1) * s), Math.max(c.cy * s - y, 0, y - (c.cy + 1) * s))
  }

  /** here and ahead are track points in local metres; ahead covers the next AHEAD metres. */
  update(here: { x: number; y: number }, ahead: { x: number; y: number }[]) {
    // At most one finished item per frame, so uploads to the graphics card stay short.
    const r = this.inbox.shift()
    if (r) this.receive(r)

    let loading = 0
    const now = performance.now()
    for (const c of this.chunks.values()) {
      const d = this.distance(c, here.x, here.y)
      if (d > DROP && !ahead.some(p => this.distance(c, p.x, p.y) < BESIDE + 100)) { this.drop(c); continue }
      if (c.state === 'loading') loading++
      if (c.state === 'failed' && now > c.retryAt) this.request(c)
      if (c.names && !c.signs && d < SIGNS_ON) c.group!.add((c.signs = new StreetSigns(c.names, this.maxAnisotropy)).root)
      else if (c.signs && d > SIGNS_OFF) this.removeSigns(c)
      if (c.shops && !c.boards && d < SIGNS_ON) c.group!.add((c.boards = new ShopSigns(c.shops, this.maxAnisotropy)).mesh)
      else if (c.boards && d > SIGNS_OFF) { c.boards.dispose(); c.boards = undefined }
      if (c.numbers && !c.plates && d < PLATES_ON) c.group!.add((c.plates = new HouseNumbers(c.numbers, this.maxAnisotropy)).mesh)
      else if (c.plates && d > PLATES_OFF) { c.plates.dispose(); c.plates = undefined }
      if (c.landmarks && !c.marks && d < MARKS_ON) c.group!.add((c.marks = new Landmarks(c.landmarks, this.season, this.maxAnisotropy)).root)
      else if (c.marks && d > MARKS_OFF) { c.marks.dispose(); c.marks = undefined }
      if (c.things && !c.small && d < SMALL_ON) c.group!.add(c.small = furniture(c.things, true))
      else if (c.small && d > SMALL_OFF) { disposeFurniture(c.small); c.small = undefined }
      if (this.mapped && !c.mapAsked && c.px && d < MAP_ON) {
        c.mapAsked = true
        this.post(c, { op: 'map', key: c.key, px: MAP_PX })
      }
      const px = d < 130 ? 2048 : d < 350 ? 1024 : 512
      // sharpen when close; only go back down once clearly further away
      if (c.state === 'ready' && c.asked !== px && (px > c.asked || d > (c.asked === 2048 ? 200 : 450))) {
        c.asked = px
        this.post(c, { op: 'paint', key: c.key, px, season: this.season })
      }
    }
    if (loading >= PARALLEL) return
    const want: [number, number, number][] = []
    for (const [key, [cx, cy]] of this.known) {
      if (this.chunks.has(key)) continue
      let d = this.distance({ cx, cy }, here.x, here.y)
      if (d > LOAD) {
        const i = ahead.findIndex(p => this.distance({ cx, cy }, p.x, p.y) < BESIDE)
        if (i < 0) continue
        d = LOAD + i
      }
      want.push([d, cx, cy])
    }
    want.sort((a, b) => a[0] - b[0])
    for (const [, cx, cy] of want.slice(0, PARALLEL - loading)) {
      const c: Chunk = { key: `${cx}_${cy}`, cx, cy, state: 'loading', retryAt: 0, px: 0, asked: 0 }
      this.chunks.set(c.key, c)
      this.request(c)
    }
  }

  /** Share of the chunks within r metres that are visible. */
  progress(here: { x: number; y: number }, r = 350): number {
    let n = 0, ok = 0
    for (const [key, [cx, cy]] of this.known) if (this.distance({ cx, cy }, here.x, here.y) < r) {
      n++
      const c = this.chunks.get(key)
      if (c?.px) ok++
    }
    return n ? ok / n : 1
  }

  get stats() {
    const l = [...this.chunks.values()]
    return { loaded: l.filter(c => c.state === 'ready').length, total: this.known.size, failed: l.filter(c => c.state === 'failed').length, bytes: this.bytes }
  }

  private request(c: Chunk) {
    c.state = 'loading'
    const url = new URL(`${this.dir}c_${c.key}.bin?v=${this.index.version}`, document.baseURI).href
    this.post(c, { op: 'load', key: c.key, url, size: this.index.chunk, grid: this.index.grid, q: this.index.q, kinds: this.index.kinds, colours: this.index.colours ?? [], season: this.season })
  }

  private receive(r: Reply) {
    const c = this.chunks.get(r.key)
    if (r.op === 'walk') { c?.cost?.(r.cost); return }
    if (r.op === 'map') {
      if (!c?.mapAsked || c.map) r.image.close(); else c.map = r.image
      return
    }
    if (r.op === 'paint') {
      if (!c?.ground || c.asked !== r.px) return r.image.close()
      const t = new THREE.Texture(r.image)
      t.colorSpace = THREE.SRGBColorSpace
      t.flipY = false
      t.anisotropy = this.maxAnisotropy
      t.onUpdate = () => r.image.close()
      t.needsUpdate = true
      c.ground.map?.dispose()
      if (!c.ground.map) c.ground.needsUpdate = true
      c.ground.map = t
      c.px = r.px
      c.group!.visible = true
      return
    }
    if (!c || c.state !== 'loading') return
    if (!r.data) {
      console.warn('chunk failed, will retry:', r.error)
      c.state = 'failed'
      c.retryAt = performance.now() + RETRY_MS
      return
    }
    this.bytes += this.known.get(c.key)![2]
    c.state = 'ready'
    this.build(c, r.data)
  }

  private build(c: Chunk, d: ChunkData) {
    const g = c.group = new THREE.Group(), s = this.index.chunk
    g.position.set(c.cx * s, d.base, -c.cy * s)
    g.visible = false                                  // until its ground is painted
    c.ground = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
    const add = (m: Mesh | undefined, mat: THREE.Material, cast: boolean, receive: boolean) => {
      if (!m) return
      const o = new THREE.Mesh(geometry(m), mat)
      o.castShadow = cast; o.receiveShadow = receive
      g.add(o)
    }
    add(d.terrain, c.ground, false, true)
    add(d.deck, c.ground, true, true)
    c.terrain = new THREE.BufferAttribute(d.terrain.pos, 3)
    c.deck = d.deck
    add(d.parapet, this.mat.stone, true, true)
    add(d.buildings, this.mat.building, true, true)
    add(d.rails, this.mat.rail, false, true)
    if (d.wires) {
      const w = new THREE.BufferGeometry()
      w.setAttribute('position', new THREE.BufferAttribute(d.wires, 3))
      g.add(new THREE.LineSegments(w, this.mat.wire))
    }
    if (d.trees) {
      const n = d.trees.length / 4, leafy: THREE.Matrix4[] = [], bare: THREE.Matrix4[] = [], colors: THREE.Color[] = [], barks: THREE.Color[] = []
      const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color()
      const fract = (v: number) => v - Math.floor(v)
      for (let i = 0; i < n; i++) {
        const [x, y, z, h] = d.trees.subarray(4 * i, 4 * i + 4), k = Math.abs(Math.sin(x * 12.9 + z * 78.2))
        m.compose(new THREE.Vector3(x, y, z), rot.setFromAxisAngle(up, k * 6.28), new THREE.Vector3(h * (.85 + .3 * k), h, h * (.85 + .3 * k)))
        const look = treeLook(this.season, fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5))
        if (look.color) tint.set(look.color).multiplyScalar(.85 + .3 * k)
        else tint.setHSL(.24 + .05 * k, .1, .8 + .2 * k)
        ;(look.bare ? bare : leafy).push(m.clone())
        ;(look.bare ? barks : colors).push(tint.clone())
      }
      for (const [shape, mat, at, tints] of [[this.season === 'summer' ? this.green : this.tinted, this.mat.tree, leafy, colors], [this.bare, this.mat.bare, bare, barks]] as const) {
        if (!at.length) continue
        const o = new THREE.InstancedMesh(shape, mat, at.length)
        at.forEach((v, i) => { o.setMatrixAt(i, v); o.setColorAt(i, tints[i]) })
        o.castShadow = o.receiveShadow = true
        g.add(o)
      }
    }
    if (d.barriers) g.add(...barrierMeshes(d.barriers))
    if (d.things) g.add(furniture(d.things, false))
    c.things = d.things
    c.fences = d.fences
    c.names = d.signs
    c.shops = d.shops
    c.numbers = d.numbers
    c.landmarks = d.landmarks
    this.root.add(g)
  }

  private removeSigns(c: Chunk) {
    c.signs?.root.removeFromParent()
    c.signs?.dispose()
    c.signs = undefined
  }

  private drop(c: Chunk) {
    this.chunks.delete(c.key)
    this.post(c, { op: 'drop', key: c.key })
    c.map?.close()
    if (!c.group) return
    this.removeSigns(c)
    c.boards?.dispose()
    c.plates?.dispose()
    c.marks?.dispose()
    this.root.remove(c.group)
    c.group.traverse(o => {
      if (o instanceof THREE.InstancedMesh) o.dispose()
      else if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose()
    })
    c.ground?.map?.dispose()
    c.ground?.dispose()
  }
}

function geometry(m: Mesh) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3))
  if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2))
  if (m.color) g.setAttribute('color', new THREE.BufferAttribute(m.color, 3, true))
  if (m.rooms) g.setAttribute('rooms', new THREE.BufferAttribute(m.rooms, 4))
  if (m.index) g.setIndex(new THREE.BufferAttribute(m.index, 1))
  if (m.normal) g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3)); else g.computeVertexNormals()
  return g
}

/** The same shape without index and texture, coloured from bottom to top. */
function paint(g: THREE.BufferGeometry, bottom: string, top: string) {
  g = g.index ? g.toNonIndexed() : g
  g.deleteAttribute('uv')
  g.computeBoundingBox()
  const p = g.attributes.position, { min, max } = g.boundingBox!, a = new THREE.Color(bottom), b = new THREE.Color(top), c = new THREE.Color()
  const col = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) c.lerpColors(a, b, (p.getY(i) - min.y) / (max.y - min.y)).toArray(col, 3 * i)
  return g.setAttribute('color', new THREE.BufferAttribute(col, 3))
}
/** One tree, 1 m tall; instances scale it. */
function treeGeometry(crown: [string, string], second: [string, string]) {
  const g = mergeGeometries([
    paint(new THREE.IcosahedronGeometry(.27, 1).scale(1, 1.25, 1).translate(0, .66, 0), ...crown),
    paint(new THREE.IcosahedronGeometry(.19, 1).translate(.13, .5, .08), ...second),
    paint(new THREE.CylinderGeometry(.014, .022, .42, 5, 1, true).translate(0, .2, 0), '#5d4c3c', '#6d5a47')])
  g.computeVertexNormals()
  return g
}
/** The same tree in winter, with no more triangles: a stem, limbs, and twigs that fill the crown. */
function bareTree() {
  const parts: THREE.BufferGeometry[] = [], up = new THREE.Vector3(0, 1, 0), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const branch = (a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 3) => {
    const d = b.clone().sub(a), l = d.length()
    parts.push(paint(new THREE.ConeGeometry(r, l, sides, 1, true).translate(0, l / 2, 0)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.divideScalar(l))).translate(a.x, a.y, a.z), '#66574a', '#7d6c5d'))
  }
  let n = 0
  const dice = () => { const v = Math.sin(++n * 91.7) * 43758.5; return v - Math.floor(v) }
  branch(V(0, 0, 0), V(0, .97, 0), .022, 5)
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, h = .28 + i * .055, out = .27 - .012 * i, base = V(0, h, 0), tip = V(Math.cos(a) * out, h + .2 + .1 * dice(), Math.sin(a) * out)
    branch(base, tip, .009)
    for (let k = 0; k < 4; k++) {
      const from = base.clone().lerp(tip, .35 + .18 * k), b = a + (k % 2 ? 1 : -1) * (.5 + .7 * dice()), l = .1 + .07 * dice()
      branch(from, from.clone().add(V(Math.cos(b) * l, l * (.5 + dice()), Math.sin(b) * l)), .0045)
    }
  }
  return mergeGeometries(parts)
}
/** Makes thin branches wider with the distance, so that they never get much narrower than a pixel and flicker. */
function thickened(m: THREE.MeshLambertMaterial) {
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        transformed += normal * .001 * length((modelViewMatrix * instanceMatrix[3]).xyz) / length(instanceMatrix[1].xyz);
      #endif`)
  }
  return m
}
