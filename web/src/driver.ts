// The person at the controls: seated, not animated, in a dark blue uniform with a light blue shirt.
// Coordinates are those of the front half of the tram (see ptype.ts): -z is ahead, y = 0 the top of the rails.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const JACKET = '#22345f', TROUSERS = '#1b2540', SHIRT = '#a9c6e6', TIE = '#18223d', SHOE = '#17181a'
/** Skin, hair, and how the hair is worn; invented people. */
const PEOPLE: [skin: string, hair: string, style: 'short' | 'long' | 'bun'][] = [
  ['#e0b08e', '#4a3425', 'short'], ['#d9a27c', '#2a201b', 'long'], ['#8a5a3c', '#17120f', 'short'],
  ['#ebc3a4', '#8d8a86', 'short'], ['#e6b898', '#a8773f', 'bun'], ['#b97f58', '#1c1613', 'bun'],
]
export const DRIVERS = PEOPLE.length

type P = [number, number, number]
function build([skin, hair, style]: typeof PEOPLE[number], wheel: boolean) {
  const parts: THREE.BufferGeometry[] = []
  const add = (g: THREE.BufferGeometry, color: string) => {
    g = g.index ? g.toNonIndexed() : g
    g.deleteAttribute('uv')
    const c = new THREE.Color(color), a = new Float32Array(3 * g.attributes.position.count)
    for (let i = 0; i < a.length; i += 3) c.toArray(a, i)
    parts.push(g.setAttribute('color', new THREE.BufferAttribute(a, 3)))
  }
  const ball = (color: string, at: P, size: P, detail = 14) => add(new THREE.SphereGeometry(1, detail, Math.round(detail * .7)).scale(...size).translate(...at), color)
  const limb = (color: string, r: number, a: P, b: P) => {
    const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p)
    const g = new THREE.CapsuleGeometry(r, d.length(), 4, 10).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()))
    add(g.translate(p.x + d.x / 2, p.y + d.y / 2, p.z + d.z / 2), color)
  }

  // trunk: rings from hip to neck, leaning slightly forward
  const rings: [y: number, w: number, d: number][] = [[1.47, .17, .12], [1.56, .185, .13], [1.72, .175, .12], [1.88, .2, .125], [1.98, .205, .115], [2.045, .165, .09], [2.085, .075, .065]]
  const lean = (y: number) => -2.5 - (y - 1.47) * .2
  const trunk = new THREE.CylinderGeometry(1, 1, 1, 20, rings.length - 1), p = trunk.attributes.position
  for (let i = 0; i < p.count; i++) {
    const k = rings.length - 1 - Math.round((.5 - p.getY(i)) * (rings.length - 1)), [y, w, d] = rings[k]
    p.setXYZ(i, p.getX(i) * w, y, lean(y) + p.getZ(i) * d)
  }
  trunk.computeVertexNormals()
  add(trunk, JACKET)
  // shirt and tie in the opening of the jacket
  const front = (x: number, y: number, out: number): P => {
    const k = Math.max(1, rings.findIndex(r => r[0] >= y)), [y0, w0, d0] = rings[k - 1], [y1, w1, d1] = rings[k], f = (y - y0) / (y1 - y0)
    const w = w0 + (w1 - w0) * f, d = d0 + (d1 - d0) * f
    return [x, y, lean(y) - d * Math.sqrt(Math.max(0, 1 - (x / w) ** 2)) - out]
  }
  const wedge = (half: (f: number) => number, out: number, from: number, to: number, color: string) => {
    const pos: number[] = [], n = 8
    for (let i = 0; i < n; i++) {
      const [a, b] = [i / n, (i + 1) / n].map(f => { const y = from + (to - from) * f, h = half(f); return [front(-h, y, out), front(0, y, out + .002), front(h, y, out)] })
      for (const j of [0, 1]) pos.push(...a[j], ...b[j], ...b[j + 1], ...a[j], ...b[j + 1], ...a[j + 1])
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
    g.computeVertexNormals()
    add(g, color)
  }
  wedge(f => .008 + .034 * f, .005, 1.76, 2.07, SHIRT)
  wedge(f => .02 - .008 * f, .01, 1.77, 2.07, TIE)
  add(new THREE.CylinderGeometry(.062, .072, .05, 16).translate(0, 2.095, lean(2.09)), SHIRT)

  // legs under the desk
  for (const s of [-1, 1]) {
    limb(TROUSERS, .075, [s * .1, 1.5, -2.5], [s * .13, 1.5, -2.92])
    limb(TROUSERS, .055, [s * .13, 1.47, -2.94], [s * .13, 1.05, -3.02])
    limb(SHOE, .042, [s * .13, .985, -3.0], [s * .13, .985, -3.14])
  }
  // left hand on the controller, right hand on the desk; in a bus both on the steering wheel
  const arm = (shoulder: P, elbow: P, hand: P) => {
    limb(JACKET, .058, shoulder, elbow)
    const cuff = hand.map((v, i) => elbow[i] + (v - elbow[i]) * .84) as P
    limb(JACKET, .045, elbow, cuff)
    limb(SHIRT, .036, cuff, hand.map((v, i) => elbow[i] + (v - elbow[i]) * .92) as P)
    ball(skin, hand, [.042, .034, .055], 10)
  }
  if (wheel) for (const s of [-1, 1]) arm([s * .2, 1.99, -2.6], [s * .31, 1.78, -2.74], [s * .205, 1.77, -2.99])
  else {
    arm([-.2, 1.99, -2.6], [-.36, 1.83, -2.9], [-.54, 1.955, -3.27])
    arm([.2, 1.99, -2.6], [.33, 1.8, -2.84], [.24, 1.775, -3.12])
  }

  // head
  const z = lean(2.2) - .035
  limb(skin, .05, [0, 2.09, lean(2.09)], [0, 2.17, z + .015])
  ball(skin, [0, 2.27, z], [.078, .112, .095], 20)
  ball(skin, [0, 2.262, z - .094], [.013, .02, .018], 8)
  for (const s of [-1, 1]) {
    ball(skin, [s * .078, 2.262, z + .008], [.012, .027, .018], 8)
    ball('#f4f1ec', [s * .03, 2.284, z - .081], [.014, .008, .008], 8)
    ball('#2b211c', [s * .03, 2.284, z - .086], [.0065, .007, .005], 8)
    add(new THREE.BoxGeometry(.032, .006, .008).translate(s * .031, 2.303, z - .087), hair)
  }
  add(new THREE.BoxGeometry(.044, .007, .006).translate(0, 2.212, z - .08), '#a25f52')
  // hair: a cap over the skull, tilted back so that the face stays free
  add(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI * .6).scale(.088, .114, .112).rotateX(.62).translate(0, 2.283, z + .011), hair)
  if (style === 'long') ball(hair, [0, 2.2, z + .055], [.09, .13, .06])
  if (style === 'bun') ball(hair, [0, 2.33, z + .115], [.042, .042, .042], 12)

  const g = mergeGeometries(parts)
  parts.forEach(x => x.dispose())
  return g
}

const made: THREE.BufferGeometry[] = []
/** One of the DRIVERS people; all trams with the same number share the shape. */
export const driverGeometry = (n: number, bus = false) => made[n % DRIVERS + (bus ? DRIVERS : 0)] ??= build(PEOPLE[n % DRIVERS], bus)
