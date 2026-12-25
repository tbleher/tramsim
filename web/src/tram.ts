// The tram: four articulated sections built from boxes, about the size of a Munich Avenio.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Ride } from './ride.ts'

export const TRAM_LENGTH = 36
const SECTIONS = 4, LEN = TRAM_LENGTH / SECTIONS, BODY = LEN - .5, HALF = 1.15
const BLUE = '#1c5fa8', WHITE = '#eef0ee', INSIDE = '#d9dbd6', DARK = '#2b2f35', FLOOR = '#6b6d70', SEAT = '#2f5f9e', YELLOW = '#e9b52c', WOOD = '#c79b63'

class Boxes {
  private parts: THREE.BufferGeometry[] = []
  add(color: string, w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) {
    const g = new THREE.BoxGeometry(w, h, d)
    if (tilt) g.rotateX(tilt)
    g.translate(x, y, z)
    const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) c.toArray(a, 3 * i)
    this.parts.push(g.setAttribute('color', new THREE.BufferAttribute(a, 3)))
  }
  mesh(m: THREE.Material) {
    const o = new THREE.Mesh(mergeGeometries(this.parts), m)
    o.castShadow = o.receiveShadow = true
    return o
  }
}

export class Tram {
  readonly root = new THREE.Group()
  readonly sections: THREE.Group[] = []

  constructor() {
    const solid = new THREE.MeshLambertMaterial({ vertexColors: true })
    const glass = new THREE.MeshLambertMaterial({ color: '#8fb0bd', transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide })
    for (let k = 0; k < SECTIONS; k++) {
      const g = new THREE.Group()
      const { body, panes } = section(k === 0, k === SECTIONS - 1)
      g.add(body.mesh(solid))
      const p = panes.mesh(glass)
      p.castShadow = p.receiveShadow = false
      g.add(p)
      this.sections.push(g)
      this.root.add(g)
    }
  }

  /** Put the middle of the tram at s; each section spans its own piece of track. */
  place(ride: Ride, s: number) {
    const f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), m = new THREE.Matrix4()
    this.sections.forEach((g, k) => {
      const front = s + TRAM_LENGTH / 2 - k * LEN, a = ride.point(front), b = ride.point(front - LEN)
      f.set(a.x - b.x, a.z - b.z, b.y - a.y).normalize()
      r.crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize()
      u.crossVectors(r, f)
      g.position.set((a.x + b.x) / 2, (a.z + b.z) / 2, -(a.y + b.y) / 2)
      g.quaternion.setFromRotationMatrix(m.makeBasis(r, u, f.clone().negate()))
    })
  }
}

/** Forward is -z, right is +x, y = 0 is the top of the rails. */
function section(first: boolean, last: boolean) {
  const body = new Boxes(), panes = new Boxes()
  const z0 = -BODY / 2, z1 = BODY / 2
  body.add(FLOOR, 2 * HALF - .1, .06, BODY, 0, .38, 0)
  body.add(DARK, 1.9, .25, 5, 0, .22, 0)
  body.add(WHITE, 2 * HALF, .1, BODY, 0, 3.2, 0)
  body.add(INSIDE, 2 * HALF - .1, .03, BODY, 0, 3.12, 0)
  body.add('#c9ccca', 1.5, .28, BODY * .6, 0, 3.38, 0)
  for (const x of [-.42, .42]) body.add('#fffbe8', .1, .03, BODY - .6, x, 3.1, 0)

  for (const side of [-1, 1]) {
    const x = side * HALF, inner = side * (HALF - .05)
    const doors = side === 1 ? [[-.65, .65]] : []
    const lower = (a: number, b: number) => {
      body.add(BLUE, .05, .85, b - a, x, .72, (a + b) / 2)
      body.add(INSIDE, .04, .85, b - a, inner, .72, (a + b) / 2)
    }
    if (doors.length) { lower(z0, -.65); lower(.65, z1) } else lower(z0, z1)
    body.add(WHITE, .06, .5, BODY, x, 2.93, 0)
    body.add(INSIDE, .04, .5, BODY, inner, 2.93, 0)
    body.add(DARK, .07, .06, BODY, x, 1.16, 0)
    for (const z of [z0 + .06, -2.45, -.68, .68, 2.45, z1 - .06]) body.add(DARK, .08, 1.56, .1, x, 1.92, z)
    if (doors.length) {
      body.add(DARK, .06, 2.3, .07, x, 1.55, 0)
      panes.add('#ffffff', .02, 2.3, 1.3, x, 1.55, 0)
    }
    panes.add('#ffffff', .02, 1.5, BODY, x, 1.92, 0)

    // seats in rows of two, facing forward
    for (const z of first ? [-.2, 1.2, 2.2, 3.2] : last ? [-3.2, -2.2, -1.2, .4] : [-3.2, -2.2, 2.2, 3.2]) {
      if (side === 1 && Math.abs(z) < 1) continue
      body.add(SEAT, .84, .1, .44, side * .66, .86, z)
      body.add(SEAT, .84, .62, .08, side * .66, 1.2, z + .25, -.12)
      body.add(DARK, .3, .42, .3, side * .66, .6, z)
      body.add(YELLOW, .035, .035, .4, side * .26, 1.5, z + .27, Math.PI / 2 - .12)
    }
    for (const z of [-.85, .85]) body.add(YELLOW, .035, 2.7, .035, side * .3, 1.75, z)
    body.add(YELLOW, .03, .03, BODY - .8, side * .3, 2.75, 0)
  }

  for (const [end, isCab] of [[-1, first], [1, last]] as const) {
    if (!isCab) {                                       // bellows towards the next section
      const z = end * (LEN / 2 - .13)
      for (const x of [-1, 1]) body.add(DARK, .12, 2.7, .32, x * 1.02, 1.75, z)
      body.add(DARK, 2.1, .12, .32, 0, 3.08, z)
      body.add(DARK, 2.1, .06, .32, 0, .38, z)
      continue
    }
    const z = end * (BODY / 2 + .06)
    body.add(BLUE, 2 * HALF, .82, .14, 0, .68, z)
    body.add(WHITE, 2 * HALF, .1, .16, 0, 1.12, z)
    body.add(DARK, 2 * HALF, .42, .12, 0, 2.97, z)
    for (const x of [-1, 1]) {
      body.add(WHITE, .09, 1.7, .12, x * (HALF - .03), 1.95, z)
      body.add('#fff6d8', .3, .12, .04, x * .78, .82, z + end * .08)
    }
    panes.add('#ffffff', 2.2, 1.6, .02, 0, 1.96, z)
    // driver's desk
    const d = z - end * .42
    body.add(DARK, 2.16, .06, .62, 0, 1.18, d, end * -.12)
    body.add('#3a3f46', 2.1, .75, .4, 0, .78, d + end * .1)
    body.add('#10151b', .42, .24, .03, -.38, 1.33, d + end * .12, end * .3)
    body.add('#10151b', .42, .24, .03, .1, 1.33, d + end * .12, end * .3)
    body.add('#c23b2e', .06, .05, .06, .55, 1.24, d - end * .1)
    body.add(WOOD, .05, .16, .05, -.75, 1.28, d - end * .1)
  }
  return { body, panes }
}
