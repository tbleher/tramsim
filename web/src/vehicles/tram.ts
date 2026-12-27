// The train: motor car and trailer, two halves each, placed on the track.
import * as THREE from 'three'
import type { Bellows } from './bellows.ts'
import { switches } from './blinkers.ts'
import { driverGeometry } from './driver.ts'
import type { Side } from '../model/indicators.ts'
import { buildBellows, buildBogie, buildHalf, buildSigns, HALF_LENGTH, saloonBehindCab, type HalfSpec } from './ptype.ts'
import { TRAM_LENGTH } from '../model/traffic.ts'
import type { Track } from '../model/ride.ts'

const TRAIN: HalfSpec[] = [
  { kind: 'front', backwards: false, motor: true, number: '2021' },
  { kind: 'middle', backwards: true, motor: true, number: '2021' },
  { kind: 'middle', backwards: false, motor: false, number: '3004' },
  { kind: 'tail', backwards: true, motor: false, number: '3004' },
]
export { TRAM_LENGTH }
const PIVOT = 2.4          // the body follows the track at these points either side of the middle
const AXLE = .9

let parts: { halves: THREE.Group[]; bogie: THREE.Group } | undefined

/** What the passenger can ride in. */
export interface Vehicle {
  readonly root: THREE.Group
  readonly sections: THREE.Group[]
  readonly driver: THREE.Mesh
  readonly nose: [y: number, z: number]                 // headlight, in the first section
  /** Where the eyes are, and which way they look at first. */
  readonly views: Record<'cab' | 'seat', { section: number; eye: [number, number, number]; look: readonly [yaw: number, pitch: number] }>
  setLine(line: string, destination: string): void
  setDriver(n: number): void
  place(track: Track, s: number): void
  signal(side: Side): void                              // indicators that are lit right now
}

export class Tram implements Vehicle {
  readonly nose: [number, number] = [1.3, -4.4]
  readonly views = {
    cab: { section: 0, eye: [0, 2.32, -2.5] as [number, number, number], look: [0, -.19] as const },
    seat: { section: 1, eye: [.8, 2.15, .95] as [number, number, number], look: [-.72, -.06] as const },
  }
  readonly root = new THREE.Group()
  readonly sections: THREE.Group[] = []
  readonly driver = new THREE.Mesh(driverGeometry(0), saloonBehindCab)
  readonly signal: Vehicle['signal']
  private bellows: Bellows[] = [buildBellows(), buildBellows()]
  private bogies: THREE.Group[] = []
  private signs: THREE.Group[] = []

  constructor() {
    parts ??= { halves: TRAIN.map(buildHalf), bogie: buildBogie() }
    for (const h of parts.halves) {                     // all trams share their shapes
      this.sections.push(h.clone())
      this.bogies.push(parts.bogie.clone())
    }
    this.driver.castShadow = this.driver.receiveShadow = true
    this.sections[0].add(this.driver)
    this.bellows.forEach((b, i) => this.sections[2 * i].add(...b.meshes))
    this.signal = switches(this.sections)
    this.root.add(...this.sections, ...this.bogies)
  }

  /** Another person at the controls. */
  setDriver(n: number) { this.driver.geometry = driverGeometry(n) }

  setLine(line: string, destination: string) {
    for (const g of this.signs) {
      g.removeFromParent()
      g.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
    }
    this.signs = TRAIN.map((spec, k) => {
      const g = buildSigns(spec.kind, line, destination)
      this.sections[k].add(g)
      return g
    })
  }

  /** Put the middle of the train at s. */
  place(track: Track, s: number) {
    TRAIN.forEach((_, k) => {
      const middle = s + TRAM_LENGTH / 2 - (k + .5) * HALF_LENGTH
      put(this.sections[k], track, middle, PIVOT)
      put(this.bogies[k], track, middle, AXLE)
    })
    this.bellows.forEach((b, i) => b.bend(this.sections[2 * i], this.sections[2 * i + 1]))
  }
}

const f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), m = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0)
/** Set something on the rails; it touches them `reach` metres before and behind s. */
export function put(g: THREE.Object3D, track: Track, s: number, reach: number) {
  const a = track.point(s + reach), b = track.point(s - reach)
  f.set(a.x - b.x, a.z - b.z, b.y - a.y).normalize()
  r.crossVectors(f, UP).normalize()
  u.crossVectors(r, f)
  g.position.set((a.x + b.x) / 2, (a.z + b.z) / 2, -(a.y + b.y) / 2)
  g.quaternion.setFromRotationMatrix(m.makeBasis(r, u, f.negate()))
}
