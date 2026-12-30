// Lamps, shelters, benches and other things in the street of one chunk, each kind modelled in code, merged into a few meshes.
import * as THREE from 'three'
import { bulb } from './atmosphere.ts'
import { wireMaterial } from './wires.ts'
import { LIFT, lids, MOVING, SIGN, signs, STAIRS } from './entrances.ts'

/** Kinds as in tools/tramdata/furniture.py; a and b of each are explained there. */
const LAMP = 0, HUNG = 1, SHELTER = 2, BENCH = 3, BASKET = 4, POSTBOX = 5, BOLLARD = 6, STANDS = 7, LANTERN = 8
/** Numbers per thing: x, y, z (three.js), kind, direction in degrees from east, a, b in m. */
export const THING = 7

export const solid = new THREE.MeshLambertMaterial({ vertexColors: true })
export const glass = new THREE.MeshLambertMaterial({ color: '#b9d3dc', transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false })
const wire = wireMaterial(.008)

type Shape = { pos: Float32Array; normal: Float32Array }
export const flat = (g: THREE.BufferGeometry): Shape => {
  const f = g.toNonIndexed()
  return { pos: f.attributes.position.array as Float32Array, normal: f.attributes.normal.array as Float32Array }
}
export const BOX = flat(new THREE.BoxGeometry(1, 1, 1)), POLE = flat(new THREE.CylinderGeometry(.7, 1, 1, 6, 1, true).translate(0, .5, 0))
export const TUBE = flat(new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, .5, 0))
const BIKES = ['#23272a', '#7c2f2b', '#2f4d6b', '#5d6a5a', '#8d9296']

/** Collects copies of the shapes above; positions are those of the thing: x to where it faces, y up, z to its right. */
export class Pile {
  private pos: number[] = []
  private normal: number[] = []
  private color: number[] = []
  private tint = new THREE.Color()
  x = 0; y = 0; z = 0; cos = 1; sin = 0

  put({ pos, normal }: Shape, at: [number, number, number], size: [number, number, number], color?: string) {
    if (color) this.tint.set(color)
    for (let i = 0; i < pos.length; i += 3) {
      const x = at[0] + pos[i] * size[0], z = at[2] + pos[i + 2] * size[2]
      this.pos.push(this.x + x * this.cos + z * this.sin, this.y + at[1] + pos[i + 1] * size[1], this.z - x * this.sin + z * this.cos)
      this.normal.push(normal[i] * this.cos + normal[i + 2] * this.sin, normal[i + 1], -normal[i] * this.sin + normal[i + 2] * this.cos)
      if (color) this.color.push(this.tint.r, this.tint.g, this.tint.b)
    }
  }
  mesh(m: THREE.Material, shadow: boolean) {
    if (!this.pos.length) return
    const g = new THREE.BufferGeometry(), put = (name: string, a: number[]) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(a), 3))
    put('position', this.pos); put('normal', this.normal)
    if (this.color.length) put('color', this.color)
    const o = new THREE.Mesh(g, m)
    o.castShadow = shadow
    o.receiveShadow = shadow
    return o
  }
}
const MAST = '#7d858b', DARK = '#3b4248', WOOD = '#8a6844', CONCRETE = '#a19e96', RAILING = '#6b7479'
const dice = (x: number, z: number, k: number) => { const v = Math.sin(x * 12.9 + z * 78.2 + k * 37.7) * 43758.5; return v - Math.floor(v) }

/** near: the small things, only seen from close by; otherwise the large ones. */
export function furniture(things: Float32Array, near: boolean): THREE.Group {
  const all = new Pile(), panes = new Pile(), lights = new Pile(), boards = new Pile(), wires: number[] = [], g = new THREE.Group()
  for (let i = 0; i < things.length; i += THING) {
    const [x, y, z, kind, deg, a, b] = things.subarray(i, i + THING), r = deg * Math.PI / 180
    if (near !== (kind >= BENCH && kind <= STANDS)) continue
    for (const p of [all, panes, lights, boards]) { p.x = x; p.y = y; p.z = z; p.cos = Math.cos(r); p.sin = Math.sin(r) }
    if (kind === LAMP || kind === LANTERN) {
      if (kind === LAMP) all.put(POLE, [0, 0, 0], [a > 5 ? .09 : .06, a, a > 5 ? .09 : .06], MAST)
      if (b) {
        all.put(BOX, [b / 2, a - .04, 0], [b, .06, .06], MAST)
        all.put(BOX, [b, a, 0], [.62, .11, .26], MAST)
        lights.put(BOX, [b, a - .08, 0], [.5, .06, .2])
      } else if (a > 5) {
        all.put(BOX, [0, a + .03, 0], [.6, .1, .3], MAST)
        lights.put(BOX, [0, a - .05, 0], [.48, .07, .22])
      } else {                                            // a lantern on a low post
        lights.put(TUBE, [0, a, 0], [.15, .34, .15])
        all.put(TUBE, [0, a + .34, 0], [.23, .06, .23], DARK)
      }
    } else if (kind === HUNG) {
      all.put(BOX, [0, a + .08, 0], [.3, .12, .6], MAST)
      lights.put(BOX, [0, a, 0], [.24, .07, .5])
      for (const [p, q] of [[-b, 0], [0, b]]) for (const k of [p, q]) wires.push(x + k * Math.cos(r), y + a + .15 + Math.abs(k) * .08, z - k * Math.sin(r))
    } else if (kind === SHELTER) {
      const high = 2.4, back = -b / 2 + .06
      all.put(BOX, [0, high + .06, 0], [b + .25, .12, a + .2], '#5c666d')
      for (const sx of b > 1.7 ? [back, b / 2 - .06] : [back]) for (const sz of [-a / 2 + .05, a / 2 - .05]) all.put(BOX, [sx, high / 2, sz], [.08, high, .08], DARK)
      panes.put(BOX, [back, 1.25, 0], [.02, 1.9, a - .14])
      for (const sz of [-a / 2 + .05, a / 2 - .05]) panes.put(BOX, [0, 1.25, sz], [b - .2, 1.9, .02])
      const seat = Math.min(a - .8, 3.2)
      if (seat > .8) {
        all.put(BOX, [back + .38, .46, 0], [.4, .05, seat], WOOD)
        for (const s of [-1, 1]) all.put(BOX, [back + .38, .22, s * (seat / 2 - .15)], [.32, .44, .05], DARK)
      }
    } else if (kind === BENCH) {
      all.put(BOX, [0, .45, 0], [.42, .05, a], WOOD)
      all.put(BOX, [-.24, .72, 0], [.05, .28, a], WOOD)
      for (const s of [-1, 1]) all.put(BOX, [-.03, .22, s * (a / 2 - .2)], [.4, .44, .06], DARK)
    } else if (kind === BASKET) {
      all.put(TUBE, [0, .25, 0], [.2, .6, .2], '#8b9195')
      all.put(TUBE, [0, 0, 0], [.04, .3, .04], DARK)
    } else if (kind === POSTBOX) {
      all.put(BOX, [0, 1.12, 0], [.36, .62, .56], '#e8b90c')
      all.put(BOX, [.19, 1.28, 0], [.02, .05, .4], DARK)
      all.put(BOX, [0, .41, 0], [.12, .82, .12], DARK)
    } else if (kind === STAIRS || kind === MOVING) {
      // a low wall on three sides with a railing on top; open where the stairs begin
      const thick = .2, wall = .42, high = 1.05, u = a / 2 + thick / 2, v = b / 2 + thick / 2
      all.put(BOX, [u, (wall - 1) / 2, 0], [thick, wall + 1, b + 2 * thick], CONCRETE)
      for (const s of [-1, 1]) {
        all.put(BOX, [0, (wall - 1) / 2, s * v], [a, wall + 1, thick], CONCRETE)
        for (const y of [.62, .82, high]) all.put(BOX, [0, y, s * v], [a, .045, .045], RAILING)
        const n = Math.ceil(a / 1.8)
        for (let k = 0; k <= n; k++) all.put(BOX, [(k / n - .5) * (a - .1), (wall + high) / 2, s * v], [.05, high - wall, .05], RAILING)
      }
      for (const y of [.62, .82, high]) all.put(BOX, [u, y, 0], [.045, .045, b + thick], RAILING)
      const n = Math.ceil(b / 1.8)
      for (let k = 0; k <= n; k++) all.put(BOX, [u, (wall + high) / 2, (k / n - .5) * (b + thick)], [.05, high - wall, .05], RAILING)
    } else if (kind === LIFT) {
      const high = 2.7
      all.put(BOX, [0, high + .08, 0], [a + .3, .16, b + .3], '#8d959b')
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) all.put(BOX, [sx * (a / 2 - .05), high / 2, sz * (b / 2 - .05)], [.1, high, .1], '#6d757b')
      for (const s of [-1, 1]) panes.put(BOX, [0, high / 2, s * (b / 2 - .05)], [a - .2, high, .02])
      panes.put(BOX, [-a / 2 + .05, high / 2, 0], [.02, high, b - .2])
      all.put(BOX, [a / 2 - .04, 1.1, 0], [.05, 2.2, b - .5], '#a4acb1')                   // the door
      all.put(BOX, [a / 2 - .01, 1.1, 0], [.02, 2.2, .02], DARK)
      all.put(BOX, [0, .03, 0], [a, .06, b], CONCRETE)
    } else if (kind === SIGN) {
      // white U on blue, read from both sides; the letter is made of bars, not copied
      all.put(TUBE, [0, 0, 0], [.055, a, .055], MAST)
      const y = a - .4, side = .72, z0 = side / 2 + .06
      boards.put(BOX, [0, y, z0], [.1, side, side], '#1560a8')
      for (const s of [-1, 1]) {
        const x0 = s * .056
        for (const k of [-1, 1]) boards.put(BOX, [x0, y + .05, z0 + k * .15], [.012, .36, .1], '#ffffff')
        boards.put(BOX, [x0, y - .2, z0], [.012, .1, .24], '#ffffff')
        for (const k of [-1, 1]) boards.put(BOX, [x0, y - .15, z0 + k * .125], [.012, .1, .11], '#ffffff')
      }
    } else if (kind === BOLLARD) all.put(TUBE, [0, 0, 0], [.055, .95, .055], '#70787d')
    else if (kind === STANDS) for (let k = 0; k < b; k++) {
      const at = b > 1 ? (k / (b - 1) - .5) * a : 0
      for (const s of [-.35, .35]) all.put(BOX, [at, .4, s], [.05, .8, .05], '#9aa1a6')
      all.put(BOX, [at, .8, 0], [.05, .05, .75], '#9aa1a6')
      if (dice(x, z, k) < .6) bike(all, at + .16, BIKES[Math.floor(dice(z, x, k) * BIKES.length)])
    }
  }
  for (const o of [all.mesh(solid, true), panes.mesh(glass, false), boards.mesh(signs, false), near ? undefined : lids(things, THING), lights.mesh(bulb, false)]) if (o) g.add(o)
  if (wires.length) g.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(wires), 3)), wire))
  return g
}
const TURNED: Shape = flat(new THREE.TorusGeometry(.31, .022, 3, 10).rotateY(Math.PI / 2))
function bike(p: Pile, x: number, color: string) {
  for (const z of [-.52, .52]) p.put(TURNED, [x, .33, z], [1, 1, 1], '#1b1d1f')
  p.put(BOX, [x, .62, 0], [.04, .05, .62], color)
  p.put(BOX, [x, .45, -.3], [.04, .4, .05], color)
  p.put(BOX, [x, .55, .42], [.04, .62, .05], color)
  p.put(BOX, [x, .4, -.05], [.04, .05, .5], color)
  p.put(BOX, [x, .92, -.3], [.12, .05, .24], '#1b1d1f')
  p.put(BOX, [x, .92, .38], [.5, .04, .04], '#1b1d1f')
}
export function disposeFurniture(g: THREE.Group) {
  g.removeFromParent()
  g.traverse(o => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose() })
}
