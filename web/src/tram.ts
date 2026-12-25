// The train: motor car and trailer, two halves each, placed on the track.
import * as THREE from 'three'
import { buildBogie, buildHalf, buildSigns, HALF_LENGTH, type HalfSpec } from './ptype.ts'
import type { Ride } from './ride.ts'

const TRAIN: HalfSpec[] = [
  { kind: 'front', backwards: false, motor: true, number: '2021' },
  { kind: 'middle', backwards: true, motor: true, number: '2021' },
  { kind: 'middle', backwards: false, motor: false, number: '3004' },
  { kind: 'tail', backwards: true, motor: false, number: '3004' },
]
export const TRAM_LENGTH = TRAIN.length * HALF_LENGTH
const PIVOT = 2.4          // the body follows the track at these points either side of the middle
const AXLE = .9

export class Tram {
  readonly root = new THREE.Group()
  readonly sections: THREE.Group[] = []
  private bogies: THREE.Group[] = []
  private signs: THREE.Group[] = []

  constructor() {
    for (const spec of TRAIN) {
      this.sections.push(buildHalf(spec))
      this.bogies.push(buildBogie())
    }
    this.root.add(...this.sections, ...this.bogies)
  }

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
  place(ride: Ride, s: number) {
    TRAIN.forEach((_, k) => {
      const middle = s + TRAM_LENGTH / 2 - (k + .5) * HALF_LENGTH
      put(this.sections[k], ride, middle, PIVOT)
      put(this.bogies[k], ride, middle, AXLE)
    })
  }
}

const f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), m = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0)
function put(g: THREE.Object3D, ride: Ride, s: number, reach: number) {
  const a = ride.point(s + reach), b = ride.point(s - reach)
  f.set(a.x - b.x, a.z - b.z, b.y - a.y).normalize()
  r.crossVectors(f, UP).normalize()
  u.crossVectors(r, f)
  g.position.set((a.x + b.x) / 2, (a.z + b.z) / 2, -(a.y + b.y) / 2)
  g.quaternion.setFromRotationMatrix(m.makeBasis(r, u, f.negate()))
}
