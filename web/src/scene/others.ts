// Draws the other trams: detailed ones nearby, simple shapes in the distance.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Bus, placeSections, simpleBus } from '../vehicles/bus.ts'
import type { Platform } from '../model/departures.ts'
import type { Index } from '../model/format.ts'
import { Indicators, lit, SOON } from '../model/indicators.ts'
import { Bends, levels, type Levels } from '../model/sounds.ts'
import { cabin, HALF_LENGTH } from '../vehicles/ptype.ts'
import { Track } from '../model/ride.ts'
import { put, Tram, TRAM_LENGTH, type Vehicle } from '../vehicles/tram.ts'
import { lengthOf, linesNear, SIGHT, sizeOf, whereabouts, type Run, type Stand, type Traffic } from '../model/traffic.ts'
import type { Order, Plan } from '../workers/traffic-worker.ts'
import type { Trip } from '../model/timetable.ts'

const CLOSE = 110, FAR = 130          // m; a tram becomes detailed at the first and simple again at the second
const SECTIONS = 4, MOST = 24, BUSES = 40      // simple trams and buses drawn at once

export class OtherTrams {
  readonly root = new THREE.Group()
  /** Told when a plan is ready; the traffic lights and displays need it. */
  onPlan?: (t: Traffic, platforms: Platform[]) => void
  traffic?: Traffic
  ready = true                        // nothing is being planned
  private worker = new Worker(new URL('../workers/traffic-worker.ts', import.meta.url), { type: 'module' })
  private tracks: Track[] = []
  private indicators: Indicators[] = []
  private bends: Bends[] = []         // of the lines heard so far
  /** The vehicles that may be heard, with the point of each that is nearest to the listener. */
  audible: { id: string; bus: boolean; levels: Levels; x: number; y: number }[] = []
  private order = 0
  private pool: { tram: Vehicle; kind: string; sign: string; used: number }[] = []      // used: index of the tram shown, or -1
  private far: THREE.InstancedMesh
  private panes: THREE.InstancedMesh
  private paneMaterial = new THREE.MeshBasicMaterial()
  private spot = new THREE.Object3D()
  private farBus: { body: THREE.InstancedMesh; panes: THREE.InstancedMesh }[]
  private spots = [new THREE.Object3D(), new THREE.Object3D()]
  private one = [new THREE.Object3D()]

  constructor(private index: Index, private dir: string) {
    const { body, panes } = simple()
    this.far = new THREE.InstancedMesh(body, new THREE.MeshLambertMaterial({ vertexColors: true }), MOST * SECTIONS)
    this.panes = new THREE.InstancedMesh(panes, this.paneMaterial, MOST * SECTIONS)
    this.farBus = [...simpleBus(false), ...simpleBus(true)].map(({ body, panes }) => ({
      body: new THREE.InstancedMesh(body, this.far.material, BUSES), panes: new THREE.InstancedMesh(panes, this.paneMaterial, BUSES),
    }))
    for (const o of this.simple) { o.frustumCulled = false; o.count = 0; this.root.add(o) }
    this.worker.onmessage = (e: MessageEvent<Plan>) => {
      const { id, traffic, platforms, paths, error } = e.data
      if (id !== this.order) return                    // the passenger has changed trams meanwhile
      this.ready = true
      if (!traffic) return console.warn('no other trams:', error)
      for (const { line, path, stops, lights } of paths!) if (!this.tracks[line]) {
        const l = this.index.lines[line], track = this.tracks[line] = new Track(path)
        this.indicators[line] = new Indicators(track, lengthOf(l), l.bus ? stops : [], lights)
      }
      this.traffic = traffic
      this.onPlan?.(traffic, platforms!)
    }
    this.worker.onerror = () => { this.ready = true }
  }

  private get simple() { return [this.far, this.panes, ...this.farBus.flatMap(b => [b.body, b.panes])] }

  /** Plan the trams and buses around a ride. */
  start(mine: number, trip: Trip | undefined, day: number, stand?: Stand) {
    this.clear()
    this.ready = false
    const url = (f: string) => new URL(`${this.dir}${f}?v=${this.index.version}`, document.baseURI).href
    const { lines, cell } = this.index, near = linesNear(lines, cell, mine, stand)
    this.worker.postMessage({ id: ++this.order, near, mine, trip, day, stand, files: near.map(l => [url(lines[l].file), url(lines[l].times)]) } satisfies Order)
  }

  clear() {
    this.traffic = undefined
    this.audible = []
    for (const o of this.simple) o.count = 0
    for (const p of this.pool) { p.used = -1; p.tram.root.visible = false }
  }

  /** clock: seconds after midnight; here: where the passenger is; beat: seconds for the indicators. */
  update(clock: number, here: { x: number; y: number }, beat = clock) {
    if (!this.traffic) return
    const { runs, trams } = this.traffic
    this.paneMaterial.color.setRGB(.12, .15, .17).lerp(LIT, cabin.value)
    this.audible = []
    let n = 0
    const buses = Array(8).fill(0)       // front and rear sections, short and very small buses; the same of the regional ones
    trams.forEach((o, i) => {
      const run = runs[o.run], at = whereabouts(run, o.start, clock, o.since), shown = this.pool.find(p => p.used === i)
      const track = this.tracks[run.line], p = Number.isNaN(at) ? null : track.point(at)
      const d = p ? Math.hypot(p.x - here.x, p.y - here.y) : Infinity
      if (d < CLOSE) this.audible.push(this.listen(i, run, track, at, u => whereabouts(run, o.start, clock + u, o.since), here))
      if (d < (shown ? FAR : CLOSE)) {
        const { tram } = shown ?? this.fetch(i, run)
        tram.place(track, at)
        tram.signal(lit(beat + i * .23) ? this.indicators[run.line].at(at, whereabouts(run, o.start, clock + SOON, o.since)) : 0)
      }
      else {
        if (shown) { shown.used = -1; shown.tram.root.visible = false }
        if (d > SIGHT) return
        if (this.index.lines[run.line].bus) {
          const l = this.index.lines[run.line], size = sizeOf(l), spots = size === 'bus' ? this.spots : this.one, first = { tram: 0, bus: 0, solo: 2, mini: 3 }[size] + (l.regional ? 4 : 0)
          if (buses[first] === BUSES) return
          placeSections(spots, track, at, size)
          spots.forEach((spot, i) => {
            const k = first + i
            spot.updateMatrix()
            this.farBus[k].body.setMatrixAt(buses[k], spot.matrix)
            this.farBus[k].panes.setMatrixAt(buses[k]++, spot.matrix)
          })
          return
        }
        if (n + SECTIONS > MOST * SECTIONS) return
        for (let k = 0; k < SECTIONS; k++, n++) {
          put(this.spot, track, at + TRAM_LENGTH / 2 - (k + .5) * HALF_LENGTH, 2.4)
          this.spot.updateMatrix()
          this.far.setMatrixAt(n, this.spot.matrix)
          this.panes.setMatrixAt(n, this.spot.matrix)
        }
      }
    })
    if (n || this.far.count) this.far.instanceMatrix.needsUpdate = this.panes.instanceMatrix.needsUpdate = true
    this.far.count = this.panes.count = n
    this.farBus.forEach(({ body, panes }, k) => {
      if (buses[k] || body.count) body.instanceMatrix.needsUpdate = panes.instanceMatrix.needsUpdate = true
      body.count = panes.count = buses[k]
    })
  }

  /** What is heard of a vehicle. place: where it is some seconds from now. */
  private listen(i: number, run: Run, track: Track, at: number, place: (u: number) => number, here: { x: number; y: number }) {
    const l = this.index.lines[run.line], half = lengthOf(l) / 2, go = (u: number) => place(u) - place(u - 1), v = go(.5) || 0, a = go(1) - go(0) || 0
    if (!l.bus) this.bends[run.line] ??= new Bends(track, 2 * half)
    let best = { x: 0, y: 0 }, least = Infinity
    for (const u of [-half, -half / 2, 0, half / 2, half]) {
      const p = track.point(at + u), d = Math.hypot(p.x - here.x, p.y - here.y)
      if (d < least) { least = d; best = p }
    }
    return { id: `${run.line} ${i}`, bus: !!l.bus, levels: levels(!!l.bus, v, a, l.bus ? 0 : this.bends[run.line].at(at)), x: best.x, y: best.y }
  }

  /** A detailed tram that is free, best one with the right signs already. */
  private fetch(i: number, run: Run) {
    const l = this.index.lines[run.line], { line } = l, size = sizeOf(l), kind = `${size} ${!!l.regional}`, sign = `${line} ${run.headsign}`, free = this.pool.filter(p => p.used < 0 && p.kind === kind)
    let p = free.find(p => p.sign === sign) ?? (this.pool.length >= 6 ? free[0] : undefined)
    if (!p) {
      this.pool.push(p = { tram: l.bus ? new Bus(size, l.regional) : new Tram(), kind, sign: '', used: -1 })
      this.root.add(p.tram.root)
    }
    if (p.sign !== sign) p.tram.setLine(line, run.headsign)
    p.tram.setDriver(i + 1)
    p.sign = sign
    p.used = i
    p.tram.root.visible = true
    return p
  }
}
const LIT = new THREE.Color('#ffe6b0')

/** A quarter of a train for the distance: coloured bands, and the windows on their own because they shine at night. */
function simple() {
  const box = (color: string, w: number, h: number, l: number, y: number) => {
    const g = new THREE.BoxGeometry(w, h, l).translate(0, y, 0).toNonIndexed(), c = new THREE.Color(color)
    g.deleteAttribute('uv')
    return g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: 3 * g.attributes.position.count }, (_, i) => c.toArray()[i % 3]), 3))
  }
  const l = HALF_LENGTH
  const body = mergeGeometries([box('#26292c', 2, .4, l - 1, .4), box('#3a80c8', 2.34, 1.2, l - .15, 1.12), box('#efe8cf', 2.34, 1.14, l - .15, 2.29), box('#4b555f', 2.2, .3, l - .3, 3)])
  const panes = new THREE.BoxGeometry(2.38, .78, l - 1.1).translate(0, 2.23, 0)
  const ends = new THREE.BoxGeometry(1.8, .78, l - .11).translate(0, 2.23, 0)
  return { body, panes: mergeGeometries([panes, ends]) }
}
