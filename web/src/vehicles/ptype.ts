// A Munich P 3.16 tram with p 3.17 trailer, modelled from published dimensions and photos.
//
// Each car (16.70 m over couplers, 2.35 m wide, 3.18 m high) has two halves joined by
// a bellows. All four halves come from the same code, built in an "end frame": the rounded
// end points to -z, the bellows to +z, y = 0 is the top of the rails. Rear halves are turned round.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Bellows } from './bellows.ts'
import { ARROW, blinker, LENS, LIT } from './blinkers.ts'
import { textGeometry } from '../scene/letters.ts'

export const HALF_LENGTH = 16.7 / 2
const W = 2.35 / 2                        // half the body width
const TIP = HALF_LENGTH / 2 - .28         // body end; the rest is coupler
const JOINT = HALF_LENGTH / 2 - .27       // body end at the bellows
const ROUND = .62                         // depth of the rounded end
const FLOOR = .93, BELT = 1.72, EAVES = 2.86
const SILL = 1.8, LINTEL = 2.66

const C = {
  blue: '#3a80c8', cream: '#efe8cf', roof: '#4b555f', roofGear: '#3a4249', rubber: '#1d2023', dark: '#26292c', bellows: '#3b3a36',
  chrome: '#c9ced1', steel: '#8f979b', grille: '#30353a', panel: '#d8c08e', wood: '#8b5230', frame: '#a32f28', floor: '#4a4e50',
  inside: '#9fa8a4', ceiling: '#ddd8c0', desk: '#d2a865', console: '#1f2326', plate: '#1f2c28', red: '#b3241c', amber: '#e08a1e',
}
export type HalfKind = 'front' | 'middle' | 'tail'
export interface HalfSpec {
  kind: HalfKind
  backwards: boolean                      // a rear half: its end points against the direction of travel
  motor: boolean
  number: string
}

// ---------------------------------------------------------------- body surface

/** Outline seen from above; u = distance along it from the middle of the end, positive to +x. */
const outline = (() => {
  const pts: [number, number, number][] = [[0, 0, -TIP]]
  let u = 0
  for (let i = 1; i <= 60; i++) {
    const a = i / 60 * Math.PI / 2, e = 2 / 2.7
    const x = W * Math.sin(a) ** e, z = -(TIP - ROUND) - ROUND * Math.max(0, Math.cos(a)) ** e
    const [, px, pz] = pts[pts.length - 1]
    u += Math.hypot(x - px, z - pz)
    pts.push([u, x, z])
  }
  return pts
})()
const CORNER = outline[outline.length - 1][0]
const U_END = CORNER + (TIP - ROUND) + JOINT
/** u of a point on the straight side. */
const along = (z: number) => CORNER + z + (TIP - ROUND)

function plan(u: number): [x: number, z: number] {
  const a = Math.abs(u), sign = Math.sign(u) || 1
  if (a >= CORNER) return [sign * W, a - CORNER - (TIP - ROUND)]
  let i = 1
  while (outline[i][0] < a) i++
  const [u0, x0, z0] = outline[i - 1], [u1, x1, z1] = outline[i], f = (a - u0) / (u1 - u0)
  return [sign * (x0 + (x1 - x0) * f), z0 + (z1 - z0) * f]
}

type Profile = [y: number, side: number, end: number][]     // how far the body leans in, at the side and at the end
const ROOF: Profile = [[EAVES, .06, .07], [2.93, .1, .13], [3.0, .2, .26], [3.07, .37, .48], [3.12, .56, .8], [3.16, .82, 1.3], [3.18, W, 2.1]]
const PROFILE: Record<'front' | 'other', Profile> = {
  // the windscreen stands back below a brow
  front: [[.4, .05, .1], [.62, .015, .03], [.95, 0, 0], [BELT, 0, .02], [SILL, .004, .05], [LINTEL, .045, .14], [2.71, .048, .05], ...ROOF],
  other: [[.4, .05, .08], [.62, .015, .03], [.95, 0, 0], [BELT, 0, .01], [LINTEL, .045, .05], ...ROOF],
}

class Shell {
  constructor(private profile: Profile) {}

  point(u: number, y: number, out = 0): THREE.Vector3 {
    const p = this.profile
    let i = 1
    while (i < p.length - 1 && p[i][0] < y) i++
    const f = Math.min(1, Math.max(0, (y - p[i - 1][0]) / (p[i][0] - p[i - 1][0])))
    const side = p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f, end = p[i - 1][2] + (p[i][2] - p[i - 1][2]) * f
    const [x, z] = plan(u), [xa, za] = plan(u - .01), [xb, zb] = plan(u + .01), l = Math.hypot(xb - xa, zb - za)
    const w = Math.min(1, Math.max(0, (-z - (TIP - ROUND)) / ROUND))
    return new THREE.Vector3(x * (1 - side / W) + (zb - za) / l * out, y, z + end * w - (xb - xa) / l * out)
  }

  /** Turn a flat geometry in (u, y) into a piece of the body, `out` metres off the surface. */
  wrap(flat: THREE.BufferGeometry, out = 0, inside = false): THREE.BufferGeometry {
    const g = flat.index ? flat : flat.setIndex([...Array(flat.attributes.position.count).keys()])
    const p = g.attributes.position, n = new Float32Array(p.count * 3), e = .004
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), y = p.getY(i)
      const du = this.point(u + e, y).sub(this.point(u - e, y)), dy = this.point(u, y + e).sub(this.point(u, y - e))
      const m = du.cross(dy).normalize().multiplyScalar(inside ? 1 : -1), q = this.point(u, y, out)
      // roof lining: the offset has to go down as well
      p.setXYZ(i, q.x, y > EAVES ? q.y + out : q.y, q.z)
      m.toArray(n, 3 * i)
    }
    if (!inside) { const ix = g.index!; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 1)); ix.setX(i + 1, a) } }
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3))
    g.deleteAttribute('uv')
    return g
  }
}

/** A grid in (u, y) with columns narrow enough to follow the rounded end. */
function sheet(u0: number, u1: number, ys: number[]) {
  const us = [u0]
  while (us[us.length - 1] < u1 - 1e-6) {
    const u = us[us.length - 1]
    us.push(Math.min(u1, u + (u < -CORNER ? Math.min(1.5, -CORNER - u + .001) : u < CORNER ? .07 : 1.5)))
  }
  const pos: number[] = [], idx: number[] = []
  ys.forEach((y, j) => us.forEach((u, i) => {
    pos.push(u, y, 0)
    if (i && j) { const d = j * us.length + i, c = d - 1, b = d - us.length, a = b - 1; idx.push(a, b, d, a, d, c) }
  }))
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)).setIndex(idx)
}

const ARC = 6                             // points per window corner; even, so one of them faces the wall's corner
type Opening = { a: number; b: number; y0: number; y1: number; r: number; vent?: boolean }
function rounded({ a, b, y0, y1, r }: Opening, inset = 0): THREE.Vector2[] {
  a += inset; b -= inset; y0 += inset; y1 -= inset; r = Math.max(.01, r - inset)
  const out: THREE.Vector2[] = []
  const line = (x0: number, z0: number, x1: number, z1: number) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / .08))
    for (let i = 0; i < n; i++) out.push(new THREE.Vector2(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n))
  }
  const arc = (x: number, y: number, from: number) => {
    for (let i = 0; i < ARC; i++) out.push(new THREE.Vector2(x + r * Math.cos(from + i / ARC * Math.PI / 2), y + r * Math.sin(from + i / ARC * Math.PI / 2)))
  }
  line(a + r, y0, b - r, y0); arc(b - r, y0 + r, -Math.PI / 2)
  line(b, y0 + r, b, y1 - r); arc(b - r, y1 - r, 0)
  line(b - r, y1, a + r, y1); arc(a + r, y1 - r, Math.PI / 2)
  line(a, y1 - r, a, y0 + r); arc(a + r, y0 + r, Math.PI)
  return out
}

// ---------------------------------------------------------------- parts

export class Kit {
  private parts: THREE.BufferGeometry[] = []

  add(g: THREE.BufferGeometry, color: string) {
    g = g.index ? g.toNonIndexed() : g
    g.deleteAttribute('uv')
    const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) c.toArray(a, 3 * i)
    this.parts.push(g.setAttribute('color', new THREE.BufferAttribute(a, 3)))
  }
  box(color: string, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0) {
    this.add(new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).translate(x, y, z), color)
  }
  /** A round bar between two points. */
  rod(color: string, r: number, a: number[], b: number[], sides = 6) {
    const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p)
    const g = new THREE.CylinderGeometry(r, r, d.length(), sides).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()))
    this.add(g.translate(p.x + d.x / 2, p.y + d.y / 2, p.z + d.z / 2), color)
  }
  /** A round disc facing -z. */
  disc(color: string, r: number, depth: number, x: number, y: number, z: number, sides = 20) {
    this.add(new THREE.CylinderGeometry(r, r, depth, sides).rotateX(Math.PI / 2).translate(x, y, z), color)
  }
  mesh(m: THREE.Material, shadow = true) {
    const o = new THREE.Mesh(mergeGeometries(this.parts), m)
    o.castShadow = o.receiveShadow = shadow
    this.parts.forEach(p => p.dispose())
    return o
  }
}

export const paint = new THREE.MeshPhongMaterial({ vertexColors: true, specular: '#3c4248', shininess: 45 })
export const matt = new THREE.MeshLambertMaterial({ vertexColors: true })
/** Strength of the light inside the tram, 0 to 1. The driver's cab, ahead of `from`, stays dark. */
export const cabin = { value: 0 }
/** Lining lit by lamps at a height; the floor's underside and everything below `low` stay dark. */
export const lit = (from: number, low = .9, lamp = 3.05) => {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true })
  m.onBeforeCompile = s => {
    s.uniforms.uCabin = cabin
    s.uniforms.uFrom = { value: from }
    s.uniforms.uLamp = { value: new THREE.Vector2(low, lamp) }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt, vOut;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vOut = normal;')
    // a strip of lamps runs along the middle of the ceiling
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt, vOut; uniform float uCabin, uFrom; uniform vec2 uLamp;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float face = max(0., dot(normalize(vOut).xy, normalize(vec2(0., uLamp.y) - vAt.xy)));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .93, .78) * uCabin * (.3 + .5 * face) * step(uLamp.x, vAt.y)
        * mix(.06, 1., smoothstep(uFrom - .1, uFrom + .1, vAt.z));`)
  }
  return m
}
const saloon = lit(-9)
/** Also for the driver. */
export const saloonBehindCab = lit(-1.7)
export const glow = new THREE.MeshBasicMaterial({ vertexColors: true })
export const glass = new THREE.MeshPhongMaterial({ color: '#4d6570', transparent: true, opacity: .2, specular: '#4a5458', shininess: 160, depthWrite: false, side: THREE.DoubleSide })

// ---------------------------------------------------------------- one half of a car

export function buildHalf(spec: HalfSpec): THREE.Group {
  const shell = new Shell(PROFILE[spec.kind === 'front' ? 'front' : 'other'])
  const skin = new Kit(), room = new Kit(), panes = new Kit(), lamps = new Kit()
  const doorSide = spec.backwards ? -1 : 1            // doors are on the right in the direction of travel
  const win = (a: number, b: number, vent = false): Opening => ({ a, b, y0: SILL, y1: LINTEL, r: .1, vent })

  // openings, from the left bellows round the end to the right bellows
  const doors = [[-3.12, -1.84], [2.24, 3.52]]
  const openings: Opening[] = []
  const side = (dir: number, list: Opening[]) => openings.push(...list.map(o => dir > 0 ? o : { ...o, a: -o.b, b: -o.a }))
  side(doorSide, [
    ...doors.flatMap(([a, b]) => { const m = (a + b) / 2; return [win(along(a) + .11, along(m) - .1), win(along(m) + .1, along(b) - .11)] }),
    win(along(-1.55), along(.12), true), win(along(.28), along(1.95), true),
  ])
  side(-doorSide, [[-3.02, -1.5], [-1.34, .2], [.36, 1.9], [2.06, 3.6]].map(([a, b]) => win(along(a), along(b), true)))
  if (spec.kind === 'front') openings.push({ a: -CORNER - .02, b: CORNER + .02, y0: SILL - .02, y1: LINTEL + .02, r: .16 })
  else openings.push(win(-.68, .68), win(.8, CORNER + .02), win(-CORNER - .02, -.8))
  openings.sort((p, q) => p.a - q.a)

  // window band: one piece of wall per opening, with a hole in it
  openings.forEach((o, i) => {
    const l = i ? (openings[i - 1].b + o.a) / 2 : -U_END, r = i < openings.length - 1 ? (o.b + openings[i + 1].a) / 2 : U_END
    const wall = () => wallAround(o, l, r)
    skin.add(shell.wrap(wall()), C.cream)
    room.add(shell.wrap(wall(), -.05, true), C.inside)
    // rubber seal, and the depth of the wall
    const outer = rounded(o, -.012), inner = rounded(o, .028)
    skin.add(shell.wrap(ring(outer, inner), .006), C.rubber)
    room.add(shell.wrap(ring(outer, inner), -.056, true), C.steel)
    panes.add(shell.wrap(sheet(o.a, o.b, [o.y0, o.y1]), -.02), '#ffffff')
    if (o.vent) {                                     // sliding vents at the top
      const y = o.y1 - .26, m = (o.a + o.b) / 2
      for (const [out, inside] of [[-.008, false], [-.034, true]] as const) {
        const k = inside ? room : skin
        k.add(shell.wrap(sheet(o.a + .02, o.b - .02, [y - .014, y + .014]), out, inside), C.steel)
        k.add(shell.wrap(sheet(m - .012, m + .012, [y, o.y1 - .02]), out, inside), C.steel)
      }
    }
  })

  // lower body, roof, and their linings
  const low = [.4, .5, .62, .8, .95, 1.35, BELT]
  if (spec.kind === 'middle') skin.add(shell.wrap(sheet(-U_END, U_END, low)), C.blue)
  else {                                              // the apron is cut out around the coupler
    skin.add(shell.wrap(sheet(-U_END, -.5, low)), C.blue)
    skin.add(shell.wrap(sheet(.5, U_END, low)), C.blue)
    skin.add(shell.wrap(sheet(-.5, .5, low.slice(2))), C.blue)
  }
  skin.add(shell.wrap(sheet(-U_END, U_END, [BELT - .012, BELT + .012]), .006), C.cream)
  const roof = [EAVES, 2.89, 2.93, 2.97, 3.0, 3.04, 3.07, 3.1, 3.12, 3.14, 3.16, 3.172, 3.18]
  skin.add(shell.wrap(sheet(-U_END, U_END, roof)), C.roof)
  skin.add(shell.wrap(sheet(-U_END, U_END, [EAVES - .02, EAVES + .015]), .014), C.roof)
  room.add(shell.wrap(sheet(-U_END, U_END, [FLOOR, 1.35, BELT]), -.05, true), C.panel)
  room.add(shell.wrap(sheet(-U_END, U_END, roof), -.05, true), C.ceiling)

  // floor
  const edge: THREE.Vector2[] = []
  for (let u = -CORNER; u <= CORNER + 1e-6; u += CORNER / 12) { const p = shell.point(u, FLOOR, -.03); edge.push(new THREE.Vector2(p.x, -p.z)) }
  edge.push(new THREE.Vector2(W - .03, -JOINT), new THREE.Vector2(-W + .03, -JOINT))
  room.add(new THREE.ShapeGeometry(new THREE.Shape(edge)).rotateX(-Math.PI / 2).translate(0, FLOOR, 0), C.floor)
  room.box(C.dark, 2.1, .3, TIP + JOINT - .9, 0, .74, .25)

  // folding doors: black joints around and between the leaves, step edge
  for (const [a, b] of doors) {
    const ua = along(a), ub = along(b), m = (ua + ub) / 2
    const strip = (u0: number, u1: number, y0: number, y1: number, color: string, out: number) => {
      const s = doorSide > 0 ? [u0, u1] : [-u1, -u0]
      skin.add(shell.wrap(sheet(s[0], s[1], y0 < BELT && y1 > BELT ? [y0, .62, .95, BELT, LINTEL, y1] : [y0, y1]), out), color)
    }
    for (const u of [ua, m, ub]) strip(u - .014, u + .014, .5, 2.76, C.rubber, .009)
    strip(ua, ub, .49, .515, C.rubber, .009)
    strip(ua, ub, 2.745, 2.77, C.rubber, .009)
    for (const z of [a - .06, b + .06]) room.rod(C.steel, .018, [doorSide * .82, FLOOR, z], [doorSide * .82, 2.9, z])
  }

  const blinkers = endOfCar(spec, shell, skin, lamps)
  joint(skin, room)
  roofGear(spec, skin)
  interior(spec, doorSide, room, lamps, panes)
  if (spec.kind === 'front') cab(room, lamps)

  const g = new THREE.Group(), inner = new THREE.Group()
  inner.add(skin.mesh(paint), room.mesh(spec.kind === 'front' ? saloonBehindCab : saloon), lamps.mesh(glow, false), panes.mesh(glass, false), ...blinkers)
  if (spec.backwards) inner.rotation.y = Math.PI
  g.add(inner)
  return g
}

/** The piece of window band from u = l to r with an opening in it, as rings of narrow quads. */
function wallAround(o: Opening, l: number, r: number) {
  const hole = rounded(o), n = hole.length, steps = [0, .15, .3, .6, 1]
  const x0 = o.a + o.r, x1 = o.b - o.r, y0 = o.y0 + o.r, y1 = o.y1 - o.r
  const pos: number[] = [], idx: number[] = []
  // where the line from a point of the opening meets the edge of the piece
  const rim = hole.map(p => {
    const right = p.x > x1 + 1e-6, left = p.x < x0 - 1e-6, up = p.y > y1 + 1e-6, down = p.y < y0 - 1e-6
    const q = new THREE.Vector2(right ? r : left ? l : p.x, up ? EAVES : down ? BELT : p.y)
    if ((right || left) && (up || down)) {            // corner: half the points go to each side of it
      const dx = Math.abs(p.x - (right ? x1 : x0)) / o.r, dy = Math.abs(p.y - (up ? y1 : y0)) / o.r
      const t = Math.atan2(dy, dx) / (Math.PI / 4)    // 0 = sideways, 1 = into the corner, 2 = up or down
      if (t < 1) q.y = (up ? y1 : y0) + ((up ? EAVES : BELT) - (up ? y1 : y0)) * t
      if (t > 1) q.x = (right ? x1 : x0) + ((right ? r : l) - (right ? x1 : x0)) * (2 - t)
    }
    return q
  })
  for (const f of steps) for (let i = 0; i < n; i++) pos.push(rim[i].x + (hole[i].x - rim[i].x) * f, rim[i].y + (hole[i].y - rim[i].y) * f, 0)
  for (let k = 0; k < steps.length - 1; k++) for (let i = 0; i < n; i++) {
    const a = k * n + i, b = k * n + (i + 1) % n
    idx.push(a, b, b + n, a, b + n, a + n)
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)).setIndex(idx)
}
function ring(outer: THREE.Vector2[], inner: THREE.Vector2[]) {
  const n = outer.length, m = inner.length, pos: number[] = [], idx: number[] = []
  for (let i = 0; i < n; i++) pos.push(outer[i].x, outer[i].y, 0)
  for (let i = 0; i < n; i++) { const q = inner[Math.round(i * m / n) % m]; pos.push(q.x, q.y, 0) }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, j, n + j, i, n + j, n + i) }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)).setIndex(idx)
}

/** Lamps, number, grille, coupler. */
function endOfCar(spec: HalfSpec, shell: Shell, skin: Kit, lamps: Kit): THREE.Group[] {
  const at = (u: number, y: number) => shell.point(u, y)
  const face = -TIP - .012
  skin.box(C.dark, .16, .12, .5, 0, .56, -TIP + .02)            // coupler
  skin.box(C.dark, .3, .18, .1, 0, .56, -TIP - .2)
  if (spec.kind === 'middle') return []
  skin.disc(C.chrome, .125, .05, 0, 1.24, face)
  lamps.disc('#fff7dc', .1, .02, 0, 1.24, face - .025)
  skin.add(textGeometry(spec.number, .125, .008).rotateY(Math.PI).translate(0, .985, face), C.rubber)
  skin.box(C.grille, .46, .15, .03, 0, .8, face)
  for (let i = 0; i < 5; i++) skin.box(C.steel, .44, .008, .036, 0, .745 + i * .028, face - .002)
  for (const s of [-1, 1]) {
    const put = (kit: Kit, color: string, r: number, u: number, y: number, out: number) => {
      const p = at(s * u, y), q = shell.point(s * u, y, 1).sub(p)
      const g = new THREE.CylinderGeometry(r, r, .03, 14).rotateX(Math.PI / 2).rotateY(Math.atan2(q.x, q.z))
      kit.add(g.translate(p.x + q.x * out, p.y, p.z + q.z * out), color)
    }
    if (spec.kind === 'tail') {
      const p = at(s * .93, 1.13), q = shell.point(s * .93, 1.13, 1).sub(p)
      skin.add(new THREE.BoxGeometry(.13, .46, .02).rotateY(Math.atan2(q.x, q.z)).translate(p.x + q.x * .008, p.y, p.z + q.z * .008), C.steel)
      ;[[LENS, 1.28], [C.red, 1.14], [C.red, .98]].forEach(([c, y]) => put(lamps, c as string, .05, .93, y as number, .02))
    } else {
      put(lamps, LENS, .045, 1.12, 1.6, .012)
      // mirrors
      const m = at(s * (CORNER - .15), 2.35)
      skin.rod(C.dark, .012, [m.x, 2.55, m.z], [m.x + s * .2, 2.5, m.z - .12])
      skin.box(C.dark, .15, .26, .05, m.x + s * .22, 2.36, m.z - .13)
    }
  }
  const blinkers = ([1, -1] as const).map(side => {
    const kit = new Kit(), s = spec.backwards ? side : -side, tail = spec.kind === 'tail', u = tail ? .93 : 1.12, y = tail ? 1.28 : 1.6
    const p = at(s * u, y), d = shell.point(s * u, y, 1).sub(p), out = tail ? .022 : .014
    kit.add(new THREE.CylinderGeometry(tail ? .054 : .05, tail ? .054 : .05, .032, 14).rotateX(Math.PI / 2).rotateY(Math.atan2(d.x, d.z)).translate(p.x + d.x * out, p.y, p.z + d.z * out), LIT)
    if (!tail) kit.add(new THREE.CylinderGeometry(.02, .02, .008, 3).rotateY(s * Math.PI / 2).translate(s * .05 + .1, .024, -.02).rotateX(.5).translate(0, 1.72, -3.3), ARROW)
    return blinker(side, kit, [[[p.x, p.y, p.z], d.x, d.z]])
  })
  if (spec.kind === 'front') {
    for (const u of [-.74, .74]) skin.add(shell.wrap(sheet(u - .018, u + .018, [SILL - .02, LINTEL + .02]), .004), C.rubber)
    for (const s of [-1, 1]) {                                  // wipers
      const p = at(s * .5, SILL + .02), q = at(s * .02, SILL + .3)
      skin.rod(C.rubber, .009, [p.x, p.y, p.z - .03], [q.x, q.y, q.z - .03])
    }
  }
  return blinkers
}

const FOLDS: [number, number][] = [[-W + .03, .56], [W - .03, .56], [W - .03, 2.8], [W - .3, 3.06], [-W + .3, 3.06], [-W + .03, 2.8]]
/** Between two halves; each of them has its joint at its own end. */
export const buildBellows = () => new Bellows(JOINT, HALF_LENGTH / 2, -JOINT, FOLDS, C.bellows, [matt, saloon])

/** Turntable, portal, and the vertical bars that protect the bellows. */
function joint(skin: Kit, room: Kit) {
  for (const s of [-1, 1]) {
    skin.rod(C.steel, .025, [s * (W + .015), .6, JOINT + .05], [s * (W + .015), 2.85, JOINT + .05])
    for (const y of [1.0, 2.3]) skin.rod(C.chrome, .014, [s * (W + .015), y, JOINT + .05], [s * (W + .015), y, HALF_LENGTH / 2 + .05])
    room.box(C.steel, .16, 2.05, .1, s * (W - .15), 1.95, JOINT - .06)       // portal
  }
  room.box(C.steel, 2.1, .16, .1, 0, 2.94, JOINT - .06)
  room.add(new THREE.CylinderGeometry(.98, .98, .02, 28).translate(0, FLOOR + .004, HALF_LENGTH / 2), C.steel)
}

function roofGear(spec: HalfSpec, skin: Kit) {
  for (const x of [-.42, .42]) skin.box(C.roofGear, .05, .07, 5.6, x, 3.2, .45)
  skin.box(C.roofGear, .8, .05, 5.6, 0, 3.24, .45)
  if (!spec.motor) { for (const z of [-1.2, .6, 2.4]) skin.box(C.roof, .5, .12, .8, 0, 3.3, z); return }
  for (const z of spec.kind === 'front' ? [2.3] : [-1.4, .3, 2]) {              // braking resistors
    skin.box(C.roofGear, 1.0, .22, 1.3, 0, 3.36, z)
    for (let i = -3; i <= 3; i++) skin.box(C.steel, 1.02, .015, .03, 0, 3.4, z + i * .17)
  }
  if (spec.kind !== 'front') return
  skin.rod('#e4e2da', .09, [.35, 3.1, -2.4], [.35, 3.42, -2.4], 12)
  // single-arm pantograph, knee to the front; the contact wire hangs 5.6 m above the rails
  const foot = [0, 3.42, .7], knee = [0, 4.55, -.75], head = [0, 5.5, .55]
  skin.box(C.dark, .9, .08, .9, 0, 3.32, .6)
  for (const x of [-.4, .4]) for (const z of [.2, 1]) skin.rod('#8a4a35', .045, [x, 3.2, z], [x, 3.36, z], 8)
  skin.rod(C.dark, .055, foot, knee, 8)
  skin.rod(C.steel, .02, [.12, 3.42, .35], [.03, 4.5, -.8])
  for (const s of [-1, 1]) skin.rod(C.steel, .02, [s * .04, 4.55, -.75], [s * .3, 5.5, .55])
  for (const z of [.42, .68]) {
    skin.rod(C.dark, .018, [-.5, 5.56, z], [.5, 5.56, z])
    for (const s of [-1, 1]) skin.rod(C.dark, .018, [s * .5, 5.56, z], [s * .8, 5.4, z])
  }
  skin.rod(C.steel, .016, [-.3, 5.5, head[2]], [.3, 5.5, head[2]])
}

/** Double seats on the left, single ones on the right, all facing forward. */
function interior(spec: HalfSpec, doorSide: number, room: Kit, lamps: Kit, panes: Kit) {
  const ahead = spec.backwards ? 1 : -1
  const seat = (x: number, z: number) => {
    const back = z - ahead * .22
    room.box(C.wood, .41, .03, .4, x, FLOOR + .43, z, ahead * .06)
    room.box(C.wood, .41, .4, .025, x, FLOOR + .69, back, ahead * -.16)
    for (const s of [-1, 1]) {
      room.rod(C.frame, .014, [x + s * .19, FLOOR, z + ahead * .1], [x + s * .19, FLOOR + .42, z + ahead * .14])
      room.rod(C.frame, .014, [x + s * .2, FLOOR, back - ahead * .06], [x + s * .2, FLOOR + .9, back - ahead * .06])
    }
    room.rod(C.frame, .012, [x - .2, FLOOR + .72, back - ahead * .045], [x + .2, FLOOR + .72, back - ahead * .045])
    room.rod(C.chrome, .017, [x - .21, FLOOR + .92, back - ahead * .06], [x + .21, FLOOR + .92, back - ahead * .06])
  }
  const pole = (x: number, z: number, from: number) => room.rod('#aab0b2', .02, [x, from, z], [x, 3.02, z], 8)
  const left = spec.kind === 'front' ? [-.95, -.2, .55, 1.3, 2.05, 2.8] : [-2.6, -1.85, -1.1, -.35, .4, 1.15, 1.9, 2.65]
  left.forEach((z, i) => {
    seat(-doorSide * .9, z)
    seat(-doorSide * .47, z)
    if (i % 2 === 0) pole(-doorSide * .26, z - ahead * .28, FLOOR + .9)
  })
  ;[-1.35, -.6, .15, .9, 1.65].forEach((z, i) => {
    seat(doorSide * .88, z)
    if (i % 2) pole(doorSide * .67, z - ahead * .28, FLOOR + .9)
  })
  for (const s of [-1, 1]) room.rod('#aab0b2', .015, [s * .45, 2.86, -1.9], [s * .45, 2.86, JOINT - .1])
  lamps.box('#fff9e6', .16, .03, 5.4, 0, 3.02, .6)
  if (spec.kind === 'front') {                        // partition behind the driver
    room.box(C.steel, .4, 1.95, .3, .18, FLOOR + .975, -1.78)
    room.box(C.steel, 1.1, .85, .05, -.55, FLOOR + .425, -1.7)
    room.box(C.steel, 1.1, .04, .05, -.55, 2.82, -1.7)
    panes.box('#ffffff', 1.05, 1.0, .01, -.55, 2.3, -1.7)
  }
}

/** The driver's place: curved wooden desk, dark instrument panel, controller on the left. */
function cab(room: Kit, lamps: Kit) {
  const top = 1.7, z0 = -TIP
  const pts: THREE.Vector2[] = []
  for (let u = -CORNER; u <= CORNER + 1e-6; u += CORNER / 14) { const [x, z] = plan(u); pts.push(new THREE.Vector2(x * .95, -(z + .06))) }
  // the desk runs along the front and down both sides, leaving room for the driver
  pts.push(new THREE.Vector2(1.1, 2.78), new THREE.Vector2(.5, 2.95), new THREE.Vector2(.36, 3.32), new THREE.Vector2(-.36, 3.32), new THREE.Vector2(-.5, 2.7), new THREE.Vector2(-1.1, 2.4))
  const slab = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: .035, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, top, 0)
  room.add(slab, C.desk)
  room.box(C.desk, .03, .66, .6, -.48, 1.28, -2.98)
  room.box(C.desk, .03, .66, .42, .48, 1.28, -3.1)
  room.box('#6f777b', 1.5, .03, .06, 0, SILL - .025, z0 + .16)

  // instrument panel, tilted towards the driver
  const tilt = .5, px = 0, py = top, pz = -3.3
  room.box(C.console, .74, .035, .34, px, py + .02, pz, tilt)
  const on = (kit: Kit, g: THREE.BufferGeometry, x: number, d: number, color: string) =>
    kit.add(g.translate(x, .024, d).rotateX(tilt).translate(px, py + .02, pz), color)
  for (const [x, r] of [[-.29, .042], [-.17, .055]]) {
    on(room, new THREE.CylinderGeometry(r, r, .012, 20), x, -.06, C.chrome)
    on(room, new THREE.CylinderGeometry(r * .85, r * .85, .016, 20), x, -.06, '#101315')
    on(lamps, new THREE.BoxGeometry(.004, .004, r * .7).translate(0, .009, -r * .3), x, -.06, '#f2efe2')
  }
  for (let i = 0; i < 11; i++) on(room, new THREE.CylinderGeometry(.011, .011, .02, 10), -.03 + (i % 4) * .055, -.1 + Math.floor(i / 4) * .06, C.red)
  for (let i = 0; i < 6; i++) on(room, new THREE.CylinderGeometry(.018, .018, .02, 12), .25 + (i % 2) * .06, -.08 + Math.floor(i / 2) * .07, C.red)
  ;['#e8e6dc', '#3f8fd0', '#e6a92f', '#e8e6dc', '#d8d6cc'].forEach((c, i) => on(room, new THREE.BoxGeometry(.038, .02, .05), -.17 + i * .042, .1, c))

  // driving and braking lever on its quadrant
  const disc = new THREE.CylinderGeometry(.16, .16, .06, 28, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2)
  disc.computeBoundingBox()
  room.add(disc.translate(-.56, top - .02 - disc.boundingBox!.min.y, -3.28), '#4a4f52')
  room.rod(C.chrome, .012, [-.56, top + .12, -3.3], [-.56, top + .25, -3.34], 8)
  room.add(new THREE.SphereGeometry(.036, 12, 8).translate(-.56, top + .27, -3.345), '#15181a')

  // microphone on a gooseneck, switch box, driver's seat
  const neck = new THREE.CatmullRomCurve3([[.5, top + .03, -3.38], [.5, top + .24, -3.4], [.44, top + .36, -3.34], [.32, top + .36, -3.24]].map(p => new THREE.Vector3(...p)))
  room.add(new THREE.TubeGeometry(neck, 20, .009, 6), C.chrome)
  room.rod('#17191b', .02, [.33, top + .362, -3.25], [.24, top + .345, -3.18], 10)
  room.box('#5e666b', .3, .06, .36, .82, top + .06, -3.0, .1)
  room.box('#15181a', .1, .03, .08, .78, top + .1, -3.08, .1)
  room.box('#2f5f9e', .46, .09, .44, 0, FLOOR + .5, -2.55)
  room.box('#2f5f9e', .46, .5, .08, 0, FLOOR + .82, -2.3, .12)
  room.rod(C.dark, .05, [0, FLOOR, -2.55], [0, FLOOR + .46, -2.55], 10)
}

// ---------------------------------------------------------------- signs and bogies

/** Line number on the roof and destination in the brow; replaced for every ride. */
export function buildSigns(kind: HalfKind, line: string, destination: string): THREE.Group {
  const g = new THREE.Group(), box = new Kit(), text = new Kit(), z = -TIP + .33
  if (kind === 'middle') return g
  box.box(C.roofGear, .48, .42, .5, 0, 3.12, z + .1)
  box.box(C.plate, .41, .35, .02, 0, 3.13, z - .16)
  const fit = (t: string, size: number, width: number) => {
    const m = textGeometry(t, size, .01)
    m.computeBoundingBox()
    const w = m.boundingBox!.max.x - m.boundingBox!.min.x
    return w > width ? m.scale(width / w, 1, 1) : m
  }
  text.add(fit(line, .24, .35).rotateY(Math.PI).translate(0, 3.13, z - .172), '#f4f3ea')
  if (kind === 'front') {
    const face = -TIP + .02
    box.box(C.steel, .92, .19, .1, 0, 2.785, face + .02)
    box.box('#e9e7da', .86, .14, .02, 0, 2.785, face - .035)
    text.add(fit(destination, .095, .8).rotateY(Math.PI).translate(0, 2.785, face - .047), '#1b1e20')
  }
  g.add(box.mesh(matt), text.mesh(glow, false))
  if (kind === 'tail') g.rotation.y = Math.PI
  return g
}

export function buildBogie(): THREE.Group {
  const k = new Kit(), g = new THREE.Group()
  for (const x of [-.95, .95]) {
    k.box(C.dark, .12, .16, 2.5, x, .42, 0)
    k.box(C.dark, .1, .1, .9, x, .14, 0)             // track brake
  }
  k.box(C.dark, 1.8, .2, .3, 0, .45, 0)
  for (const z of [-.9, .9]) {
    k.rod(C.steel, .06, [-.8, .33, z], [.8, .33, z], 8)
    for (const x of [-.75, .75]) k.add(new THREE.CylinderGeometry(.33, .33, .11, 24).rotateZ(Math.PI / 2).translate(x, .33, z), '#6d6a66')
  }
  g.add(k.mesh(matt))
  return g
}
