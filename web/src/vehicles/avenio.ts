// A modern Munich tram: the Avenio of four sections (class T 1), modelled in code from the dimensions in its data sheet and from photos under free licences.
//
// 36.85 m long, 2.30 m wide, low floor throughout. Each section stands on one bogie, which is the origin of its frame: -z is ahead, y = 0 the top of the rails.
// The last section is a first one turned round, without a driver's cab.
import * as THREE from 'three'
import { Bellows } from './bellows.ts'
import { ARROW, blinker, LENS, LIT, switches } from './blinkers.ts'
import { driverGeometry } from './driver.ts'
import { glass, glow, Kit, lit, matt, paint } from './ptype.ts'
import { put, type Vehicle } from './tram.ts'
import { textGeometry } from '../scene/letters.ts'
import { BOGIES, GAPS, JOINT, LENGTH, NOSE } from '../model/avenio.ts'
import type { Track } from '../model/ride.ts'

const W = 2.3 / 2                                        // half the width
const SHOULDER = 3.35                                    // where the rounded end begins
const SKIRT = .2, FLOOR = .36, BELT = 1.12, CANT = 2.9, LINE = .05, CEILING = 2.62
const SILL = 1.24, LINTEL = 2.5, DOOR = { low: .32, high: 2.6 }
const DOORS: [number, number][] = [[-3.2, -1.62], [1.62, 3.2]]
const PODIUM = .3                                        // of the seats above the bogie

const C = {
  blue: '#3f7fdc', black: '#14171a', line: '#dfe4e6', roof: '#a9afb3', gear: '#c3c8ca', dark: '#24282b', rubber: '#1a1c1e', bellows: '#85898a', steel: '#b4babd',
  inside: '#d9dcdc', ceiling: '#eceeed', floor: '#4b5054', portal: '#5d6468', seat: '#2a4fa3', shell: '#3c4247', pole: '#c3c8ca', grip: '#e6c62c',
  desk: '#33383c', screen: '#7fb4d6', lamp: '#fff9ea', red: '#c2261c', amber: '#ff9d1e',
}

// ---------------------------------------------------------------- shape

type Curve = [y: number, v: number][]
const read = (c: Curve, y: number) => {
  let i = 1
  while (i < c.length - 1 && c[i][0] < y) i++
  const [[y0, a], [y1, b]] = [c[i - 1], c[i]]
  return a + (b - a) * Math.min(1, Math.max(0, (y - y0) / (y1 - y0)))
}
/** How far the end reaches ahead of the bogie, by height: bumper, raked windscreen, dome. */
const REACH: Curve = [[.2, 5.12], [.3, 5.2], [.45, NOSE], [.75, 5.22], [1, 5.13], [1.3, 5.0], [1.8, 4.83], [2.4, 4.6], [2.8, 4.42], [3, 4.31], [3.13, 4.2], [3.23, 4.03], [3.3, 3.78], [3.34, 3.4]]
/** How far the sides lean in towards the roof. */
const LEAN: Curve = [[.2, .03], [.35, 0], [CANT, 0], [3.08, .04], [3.17, .1], [3.24, .2], [3.3, .42], [3.34, .85]]
const ROOF = [CANT + LINE, 3.02, 3.08, 3.13, 3.17, 3.205, 3.24, 3.27, 3.3, 3.32, 3.34], GREY = 3.205
const POWER = 2 / 2.7

/** A point of the rounded end; t runs from -1 on the left over 0 in the middle to 1 on the right. */
function shape(t: number, y: number): THREE.Vector3 {
  const a = Math.min(1, Math.abs(t)) * Math.PI / 2, w = W - read(LEAN, y)
  return new THREE.Vector3(Math.sign(t) * w * Math.sin(a) ** POWER, y, -SHOULDER - (read(REACH, y) - SHOULDER) * Math.max(0, Math.cos(a)) ** POWER)
}
function normalAt(t: number, y: number) {
  const e = .01, a = Math.max(-1, t - e), b = Math.min(1, t + e)
  const n = shape(b, y).sub(shape(a, y)).cross(shape(t, y + e).sub(shape(t, y - e))).normalize()
  return n.dot(shape(t, y).sub(new THREE.Vector3(0, 1.2, -SHOULDER + 1))) < 0 ? n.negate() : n
}
/** t of the point x metres beside the middle. */
const across = (x: number, y: number) => Math.asin(Math.min(1, x / (W - read(LEAN, y))) ** (1 / POWER)) / (Math.PI / 2)

/** The part of the end between two curves t(y); inside: seen from within. */
function patch(from: (y: number) => number, to: (y: number) => number, y0: number, y1: number, out = 0, inside = false): THREE.BufferGeometry {
  const rows = Math.max(1, Math.ceil((y1 - y0) / .07)), cols = Math.max(1, Math.ceil((to((y0 + y1) / 2) - from((y0 + y1) / 2)) * 22))
  const pos: number[] = [], normal: number[] = [], idx: number[] = []
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const y = y0 + (y1 - y0) * j / rows, a = from(y), t = a + (to(y) - a) * i / cols, n = normalAt(t, y), p = shape(t, y).addScaledVector(n, out)
    pos.push(...p); normal.push(...(inside ? n.negate() : n))
    if (i && j) { const d = j * (cols + 1) + i, c = d - 1, b = d - cols - 1, e = b - 1; idx.push(...(inside ? [e, b, d, e, d, c] : [e, d, b, e, c, d])) }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)).setIndex(idx)
}

// ---------------------------------------------------------------- the straight part

/** A flat piece of a side, drawn as (z, y). */
const stand = (s: THREE.Shape, dir: number, x: number, d: number) =>
  new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 5 }).rotateY(-Math.PI / 2).translate(dir * x + d / 2, 0, 0)
const rect = (a: number, b: number, y0: number, y1: number) => new THREE.Shape([[a, y0], [b, y0], [b, y1], [a, y1]].map(p => new THREE.Vector2(...p as [number, number])))
function hole(a: number, b: number, y0: number, y1: number, r = .09) {
  const h = new THREE.Path()
  h.moveTo(a + r, y0)
  h.absarc(a + r, y0 + r, r, -Math.PI / 2, -Math.PI, true); h.absarc(a + r, y1 - r, r, Math.PI, Math.PI / 2, true)
  h.absarc(b - r, y1 - r, r, Math.PI / 2, 0, true); h.absarc(b - r, y0 + r, r, 0, -Math.PI / 2, true)
  return h
}

/** One long side from z = from to the joint; dir is +1 on the right. */
function side(dir: 1 | -1, from: number, doors: [number, number][], skin: Kit, room: Kit, panes: Kit) {
  const windows: [number, number][] = doors.length ? [[-1.4, -.08], [.08, 1.4]] : [[-3.2, -1.62], [-1.4, -.08], [.08, 1.4], [1.62, 3.2]]
  const wall = (make: () => THREE.Shape, color: string) => {
    skin.add(stand(make(), dir, W - .015, .03), color)
    room.add(stand(make(), dir, W - .045, .02), C.inside)
  }
  const cuts = [from, ...doors.flat(), JOINT]
  for (let i = 0; i < cuts.length; i += 2) {
    const [a, b] = [cuts[i], cuts[i + 1]]
    wall(() => rect(a, b, SKIRT + .06, BELT), C.blue)
    wall(() => rect(a, b, BELT, BELT + LINE), C.line)
    wall(() => {
      const s = rect(a, b, BELT + LINE, CANT)
      for (const [p, q] of windows) if (p > a && q < b) s.holes.push(hole(p, q, SILL, LINTEL))
      return s
    }, C.black)
    for (const [p, q] of windows) if (p > a && q < b) {
      panes.box('#ffffff', .01, LINTEL - SILL, q - p, dir * (W - .012), (SILL + LINTEL) / 2, (p + q) / 2)
      if (p > -1.5 && q < 1.5) skin.box(C.dark, .012, .03, q - p - .04, dir * (W - .02), LINTEL - .3, (p + q) / 2)          // the part that opens
    }
  }
  wall(() => rect(from, JOINT, CANT, CANT + LINE), C.line)
  for (const [a, b] of doors) {
    const m = (a + b) / 2, h = DOOR.high - DOOR.low
    wall(() => rect(a, b, DOOR.high, CANT), C.black)
    for (const [p, q] of [[a, m], [m, b]]) {
      panes.box('#ffffff', .01, h, q - p - .1, dir * (W - .02), DOOR.low + h / 2, (p + q) / 2)
      for (const z of [p + .035, q - .035]) skin.box(C.black, .045, h, .07, dir * (W - .014), DOOR.low + h / 2, z)
      for (const [y, high] of [[DOOR.low + .06, .12], [BELT, .07], [DOOR.high - .04, .08]]) skin.box(C.black, .045, high, q - p, dir * (W - .014), y, (p + q) / 2)
      room.rod(C.grip, .015, [dir * (W - .07), .9, (p + q) / 2 + Math.sign((p + q) / 2 - m) * .22], [dir * (W - .07), 1.7, (p + q) / 2 + Math.sign((p + q) / 2 - m) * .22])
    }
    skin.box(C.dark, .05, .1, b - a, dir * (W - .03), DOOR.low - .06, m)
  }
  // cover of the bogie: a dark opening with a panel in it
  const slant = (l: number, k: number, y0: number, y1: number) => new THREE.Shape([[-l, y0], [l, y0], [l - k, y1], [-l + k, y1]].map(p => new THREE.Vector2(...p as [number, number])))
  skin.add(stand(slant(1.38, .16, SKIRT + .05, .66), dir, W + .003, .01), C.black)
  skin.add(stand(slant(1.24, .1, SKIRT, .56), dir, W + .012, .02), C.blue)
  // the edge of the roof
  for (const grey of [false, true]) {
    const pos: number[] = []
    for (let i = 0; i + 1 < ROOF.length; i++) {
      if (ROOF[i] >= GREY !== grey) continue
      const [x0, x1] = [ROOF[i], ROOF[i + 1]].map(y => dir * (W - read(LEAN, y))), a = [x0, ROOF[i], from], b = [x0, ROOF[i], JOINT], c = [x1, ROOF[i + 1], JOINT], d = [x1, ROOF[i + 1], from]
      for (const v of dir > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) pos.push(...v)
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    skin.add(g, grey ? C.roof : C.blue)
  }
}

/** Roof, floor, ceiling with its lamps, and the frame at the joints. */
function hull(from: number, joints: number[], skin: Kit, room: Kit, lamps: Kit) {
  const l = JOINT - from, z = (from + JOINT) / 2, crown = W - read(LEAN, 9)
  skin.box(C.roof, 2 * crown, .02, l, 0, 3.33, z)
  skin.box(C.dark, 2 * W - .2, .1, l, 0, .27, z)
  room.box(C.floor, 2 * W - .1, .04, l, 0, FLOOR - .02, z)
  room.box(C.ceiling, 1.5, .02, l, 0, CEILING, z)
  for (const s of [-1, 1]) {
    room.box(C.ceiling, .4, .02, l, s * .9, CEILING + .06, z)              // must end before the side wall
    lamps.box(C.lamp, .1, .02, l - .5, s * .72, CEILING - .015, z)
  }
  for (const at of joints) {
    // the end of the body, closed up to the roof: in a bend one looks at it past the bellows
    const rim = [SKIRT + .06, ...ROOF].map(y => [W - .004 - read(LEAN, y), Math.min(y, 3.335)])
    const wall = new THREE.Shape([...rim, ...rim.map(([x, y]) => [-x, y]).reverse()].map(([x, y]) => new THREE.Vector2(x, y)))
    wall.holes.push(hole(-.86, .86, FLOOR, 2.3, .16))
    skin.add(new THREE.ExtrudeGeometry(wall, { depth: .016, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, at > 0 ? at - .01 : at - .006), C.dark)
    const s = rect(-W + .02, W - .02, .3, 3.0)
    s.holes.push(hole(-.86, .86, FLOOR, 2.3, .16))
    room.add(new THREE.ExtrudeGeometry(s, { depth: .05, bevelEnabled: false, curveSegments: 5 }).translate(0, 0, at - (at > 0 ? .06 : -.01)), C.portal)
    room.box(C.floor, 1.72, .03, .8, 0, FLOOR - .015, at + Math.sign(at) * .4)
  }
}

/** Two and two on each side above the bogie, some more where there are no doors. */
function seats(room: Kit, doorSide: number, more: [z: number, ahead: 1 | -1][]) {
  const seat = (x: number, z: number, ahead: number, foot: number) => {          // ahead: the way one looks, -1 is to -z
    room.box(C.seat, .42, .06, .42, x, foot + .44, z)
    room.box(C.seat, .42, .56, .05, x, foot + .74, z - ahead * .22, ahead * -.12)
    room.box(C.shell, .43, .6, .03, x, foot + .72, z - ahead * .262, ahead * -.12)
    room.box(C.shell, .34, .08, .34, x, foot + .38, z)
    room.rod(C.pole, .016, [x - .17, foot + 1.06, z - ahead * .29], [x + .17, foot + 1.06, z - ahead * .29])
  }
  const x = [.91, .47]
  for (const s of [-1, 1]) {
    room.box(C.shell, .94, PODIUM, 2.9, s * (W - .05 - .47), FLOOR + PODIUM / 2, 0)
    for (const [z, ahead] of [[-1.16, 1], [-.22, -1], [.32, 1], [1.26, -1]]) for (const at of x) seat(s * at, z, ahead, FLOOR + PODIUM - .08)
  }
  for (const [z, ahead] of more) for (const at of x) {
    seat(-doorSide * at, z, ahead, FLOOR)
    room.box(C.shell, .06, .36, .3, -doorSide * at, FLOOR + .18, z)
  }
  for (const s of [-1, 1]) {
    room.rod(C.pole, .017, [s * .33, 2.12, -3.1], [s * .33, 2.12, JOINT - .2], 8)
    for (const z of [-1.55, 1.55]) {
      room.rod(C.pole, .019, [s * .33, FLOOR, z], [s * .33, CEILING, z], 8)
      room.rod(C.grip, .022, [s * .33, 1.35, z], [s * .33, 1.6, z], 8)
    }
  }
}

// ---------------------------------------------------------------- the end

const MASK = 1.36, GLASS_LOW = 1.5, GLASS_HIGH = 3.02
const half = (y: number) => Math.min(.76 + .11 * (y - 1.3), (W - read(LEAN, y)) * .87)       // of the windscreen
const post = (y: number) => Math.min(half(y) + .1, (W - read(LEAN, y)) * .97)
const ts = (y: number) => across(half(y), y), tp = (y: number) => across(post(y), y)

function end(tail: boolean, skin: Kit, room: Kit, panes: Kit, lamps: Kit): THREE.Group[] {
  const inner = (y: number) => across(half(y) - .05, y)
  skin.add(patch(() => -1, () => 1, SKIRT, BELT), C.blue)
  skin.add(patch(() => -1, () => 1, .72, .735, .004), C.rubber)          // edge of the bumper
  // windscreen in a black field, with the blue posts beside it
  skin.add(patch(y => -ts(y), ts, MASK, GLASS_LOW), C.black)
  skin.add(patch(y => -ts(y), ts, GLASS_HIGH, 3.34), C.black)
  panes.add(patch(y => -inner(y), inner, GLASS_LOW, GLASS_HIGH, -.01), '#ffffff')
  room.add(patch(() => -1, () => 1, SKIRT, GLASS_LOW, -.05, true), C.shell)
  room.add(patch(() => -1, () => 1, GLASS_HIGH, 3.3, -.05, true), C.shell)
  for (const s of [-1, 1]) {
    // a part of the right or left half
    const part = (from: (y: number) => number, to: (y: number) => number, y0: number, y1: number, out = 0, inside = false) =>
      s > 0 ? patch(from, to, y0, y1, out, inside) : patch(y => -to(y), y => -from(y), y0, y1, out, inside)
    const one = () => 1, back = (y: number) => tp(y) + (1 - tp(y)) * .12
    skin.add(part(inner, ts, GLASS_LOW, GLASS_HIGH), C.black)
    skin.add(part(() => 0, one, BELT, MASK), C.blue)
    skin.add(part(ts, tp, MASK, 3.34), C.blue)
    room.add(part(inner, back, GLASS_LOW, GLASS_HIGH, -.05, true), C.shell)
    // beside the driver
    const y0 = 1.42, y1 = LINTEL
    skin.add(part(tp, one, MASK, y0), C.black)
    skin.add(part(tp, back, y0, y1), C.black)
    panes.add(part(back, one, y0, y1, -.01), '#ffffff')
    skin.add(part(tp, one, y1, CANT), C.black)
    skin.add(part(tp, one, CANT, CANT + LINE), C.line)
    skin.add(part(tp, one, CANT + LINE, GREY), C.blue)
    skin.add(part(tp, one, GREY, 3.34), C.roof)
    room.add(part(back, one, y1, GLASS_HIGH, -.05, true), C.inside)
  }

  room.box(C.black, tail ? .5 : 1.5, .27, .05, 0, 2.87, -4.155)               // the display behind the windscreen

  /** A round lamp on the surface. */
  const round = (kit: Kit, color: string, r: number, x: number, y: number, out: number) => {
    const t = Math.sign(x) * across(Math.abs(x), y), n = normalAt(t, y), p = shape(t, y).addScaledVector(n, out)
    kit.add(new THREE.CylinderGeometry(r, r, .03, 18).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n)).translate(p.x, p.y, p.z), color)
    return { p, n }
  }
  const LAMPS: [number, number][] = [[.7, 1.22], [.72, 1.07], [.735, .92]]        // three above each other: indicator, headlight, headlight
  for (const s of [-1, 1]) LAMPS.forEach(([x, y], i) => {
    round(skin, C.dark, .062, s * x, y, 0)
    round(lamps, i ? (tail ? C.red : C.lamp) : LENS, .047, s * x, y, .008)
  })
  if (!tail) round(lamps, C.lamp, .04, 0, 3.12, .004)
  const blinkers = ([1, -1] as const).map(way => {
    const kit = new Kit(), s = tail ? way : -way, [x, y] = LAMPS[0], { p, n } = round(kit, LIT, .05, s * x, y, .012)
    if (!tail) {
      kit.box(LIT, .014, .05, .12, s * (W + .008), 1.02, -3.3)              // repeater at the side
      kit.add(new THREE.CylinderGeometry(.02, .02, .008, 3).rotateY(s * Math.PI / 2).rotateX(.7).translate(s * .06, 1.478, -4.62), ARROW)
    }
    return blinker(way, kit, [[[p.x, p.y, p.z], n.x, n.z]])
  })
  if (tail) return blinkers

  const at = (x: number, y: number, out: number) => { const t = Math.sign(x) * across(Math.abs(x), y); return shape(t, y).addScaledVector(normalAt(t, y), out).toArray() }
  skin.rod(C.rubber, .014, at(-.42, 1.44, .03), at(-.1, 1.62, .03))              // wiper, at rest
  skin.rod(C.rubber, .01, at(.52, 1.56, .025), at(-.1, 1.62, .03))
  for (const s of [-1, 1]) {
    const [x, , z] = at(s * 1.09, 2.75, 0)
    skin.rod(C.dark, .022, [x, 2.78, z], [x + s * .2, 2.72, z - .16], 8)
    skin.box(C.dark, .13, .36, .09, x + s * .22, 2.5, z - .17)
  }
  return blinkers
}

/** The driver's place: a dark desk with screens, a lever on the left, the wall behind. */
function cab(room: Kit, lamps: Kit, panes: Kit) {
  const top = 1.38, pts: THREE.Vector2[] = []
  for (let i = -14; i <= 14; i++) { const p = shape(i / 14, top); pts.push(new THREE.Vector2(p.x * .94, -(p.z + .07))) }
  pts.push(new THREE.Vector2(1.05, 3.6), new THREE.Vector2(.62, 3.7), new THREE.Vector2(.42, 4.28), new THREE.Vector2(-.42, 4.28), new THREE.Vector2(-.62, 3.7), new THREE.Vector2(-1.05, 3.6))
  room.add(new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: .04, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, top, 0), C.desk)
  room.box(C.shell, 1.9, .22, 1.2, 0, FLOOR + .12, -3.95)                          // the floor is higher here
  const tilt = .7, py = 1.47, pz = -4.62
  room.box('#1b1e21', 1.0, .04, .3, 0, py, pz, tilt)
  const on = (kit: Kit, w: number, d: number, x: number, z: number, color: string, h = .006) => kit.add(new THREE.BoxGeometry(w, h, d).translate(x, .023, z).rotateX(tilt).translate(0, py, pz), color)
  for (const x of [-.31, .31]) on(lamps, .26, .18, x, -.02, '#16364c')
  on(lamps, .2, .01, -.31, -.07, C.screen, .009); on(lamps, .12, .01, -.35, -.03, C.screen, .009); on(lamps, .16, .01, -.33, .01, '#7fd69a', .009)
  for (let i = 0; i < 4; i++) on(lamps, .2 - .03 * (i % 2), .008, .31, -.08 + .035 * i, C.screen, .009)
  for (let i = 0; i < 6; i++) on(room, .03, .03, -.1 + .04 * i, .1, ['#e8e6dc', '#c2261c', '#e8e6dc', '#e6a92f', '#3f8fd0', '#e8e6dc'][i], .02)
  room.box(C.shell, .16, .1, .34, -.55, top + .07, -4.2)
  room.rod(C.steel, .013, [-.55, top + .1, -4.27], [-.55, top + .2, -4.3], 8)
  room.add(new THREE.SphereGeometry(.035, 12, 8).translate(-.55, top + .22, -4.305), '#101214')
  room.box(C.seat, .48, .1, .46, 0, 1.07, -3.6)
  room.box(C.seat, .46, .62, .09, 0, 1.42, -3.37, .1)
  room.rod(C.dark, .06, [0, .5, -3.6], [0, 1.02, -3.6], 10)
  // wall to the saloon, with a pane in its door
  const z = -3.27
  room.box(C.portal, 2 * W - .1, 1.0, .04, 0, FLOOR + .5, z)
  for (const x of [-1.03, -.36, .36, 1.03]) room.box(C.portal, .08, 1.3, .04, x, 1.98, z)
  room.box(C.portal, 2 * W - .1, .3, .04, 0, 2.55, z)
  panes.box('#ffffff', 2 * W - .2, 1.05, .008, 0, 1.88, z)
}

// ---------------------------------------------------------------- sections

const cabLight = lit(-3.2, .3, CEILING), saloon = lit(-9, .3, CEILING)
type Kind = 'front' | 'second' | 'third' | 'tail'

function section(kind: Kind): THREE.Group {
  const skin = new Kit(), room = new Kit(), panes = new Kit(), lamps = new Kit()
  const tail = kind === 'tail', ends = tail || kind === 'front', from = ends ? -SHOULDER : -JOINT, doorSide = tail ? -1 : 1
  for (const dir of [1, -1] as const) side(dir, from, dir === doorSide ? DOORS : [], skin, room, panes)
  hull(from, ends ? [JOINT] : [-JOINT, JOINT], skin, room, lamps)
  seats(room, doorSide, kind === 'front' ? [[2.9, -1]] : tail ? [[2.9, 1], [-2.2, 1]] : [[-2.2, -1], [2.2, -1], [2.95, -1]])
  const blinkers = ends ? end(tail, skin, room, panes, lamps) : []
  if (kind === 'front') cab(room, lamps, panes)
  if (tail) {                                              // a bench across the rounded end
    room.box(C.shell, 1.9, .4, .5, 0, FLOOR + .2, -3.85)
    room.box(C.floor, 1.9, .04, 1.3, 0, FLOOR - .02, -3.95)
    for (const x of [-.7, -.24, .24, .7]) { room.box(C.seat, .43, .06, .44, x, FLOOR + .43, -3.82); room.box(C.seat, .43, .56, .06, x, FLOOR + .74, -4.06, -.12) }
    room.box(C.shell, 1.9, .9, .05, 0, FLOOR + .5, -4.13)
  }
  // on the roof, as in the side view of the data sheet
  const box = (z0: number, z1: number, high: number, w = 1.7) => {
    skin.box(C.gear, w, high, z1 - z0, 0, 3.33 + high / 2, (z0 + z1) / 2)
    skin.box(C.roof, w - .3, .012, z1 - z0 - .2, 0, 3.336 + high, (z0 + z1) / 2)
  }
  if (kind === 'front') { box(-1.95, .35, .22); box(.9, 1.5, .1, .8); box(2.65, 3.4, .22) }
  if (kind === 'second') { box(-3.4, -.45, .22); box(1.75, 3.25, .22); box(.2, 1.5, .1, 1.1) }
  if (kind === 'third') { box(-3.5, -.35, .22); box(-.2, 2.1, .22); box(2.2, 2.8, .1, .8) }
  if (tail) { box(-1.6, .7, .22); box(-3.2, -2.6, .1, .8) }
  if (kind === 'second') {                                 // pantograph, its knee to the rear
    const foot = [0, 3.5, .35], knee = [0, 4.36, 1.84], head = [0, 5.5, .12]
    skin.rod(C.dark, .055, foot, knee, 8)
    skin.rod(C.dark, .02, [.14, 3.5, .7], [.03, 4.32, 1.9])
    for (const s of [-1, 1]) {
      skin.rod(C.dark, .022, [s * .04, 4.36, 1.84], [s * .3, 5.5, .12])
      for (const z of [-.02, .26]) skin.rod(C.dark, .018, [s * .5, 5.56, z], [s * .8, 5.4, z])
    }
    for (const z of [-.02, .26]) skin.rod(C.dark, .018, [-.5, 5.56, z], [.5, 5.56, z])
    skin.rod(C.dark, .016, [-.3, 5.5, head[2]], [.3, 5.5, head[2]])
  }
  const g = new THREE.Group(), inner = new THREE.Group()
  inner.add(skin.mesh(paint), room.mesh(kind === 'front' ? cabLight : saloon), lamps.mesh(glow, false), panes.mesh(glass, false), ...blinkers)
  if (tail) inner.rotation.y = Math.PI
  g.add(inner)
  return g
}

function bogie(): THREE.Group {
  const k = new Kit(), g = new THREE.Group()
  for (const s of [-1, 1]) {
    k.box(C.dark, .1, .14, 2.3, s * .93, .32, 0)
    k.box(C.dark, .08, .09, 1.0, s * .75, .12, 0)          // track brake
    for (const z of [-.9, .9]) k.add(new THREE.CylinderGeometry(.3, .3, .11, 24).rotateZ(Math.PI / 2).translate(s * .75, .3, z), '#74716c')
  }
  for (const z of [-.9, .9]) k.rod(C.steel, .05, [-.8, .3, z], [.8, .3, z], 8)
  g.add(k.mesh(matt))
  return g
}

const FOLDS: [number, number][] = [[-W + .03, .3], [W - .03, .3], [W - .03, 2.95], [W - .25, 3.2], [-W + .25, 3.2], [-W + .03, 2.95]]
let parts: { sections: THREE.Group[]; bogie: THREE.Group } | undefined

export class Avenio implements Vehicle {
  readonly root = new THREE.Group()
  readonly sections: THREE.Group[]
  readonly driver = new THREE.Mesh(driverGeometry(0), cabLight)
  readonly nose: [number, number] = [1.0, -NOSE - .1]
  readonly views = {
    cab: { section: 0, eye: [0, 1.98, -3.72] as [number, number, number], look: [0, -.13] as const },
    seat: { section: 1, eye: [.88, 1.72, -.2] as [number, number, number], look: [-.42, -.05] as const },
  }
  readonly signal: Vehicle['signal']
  private bogies: THREE.Group[]
  private bellows: Bellows[]
  private signs: THREE.Mesh[] = []

  constructor() {
    parts ??= { sections: (['front', 'second', 'third', 'tail'] as const).map(section), bogie: bogie() }
    this.sections = parts.sections.map(s => s.clone())
    this.bogies = BOGIES.map(() => parts!.bogie.clone())
    this.driver.position.set(0, -.37, -1.08)
    this.driver.castShadow = this.driver.receiveShadow = true
    this.sections[0].add(this.driver)
    this.bellows = GAPS.map((gap, i) => {
      const b = new Bellows(JOINT, JOINT + gap / 2, -JOINT, FOLDS, C.bellows, [matt, saloon])
      this.sections[i].add(...b.meshes)
      return b
    })
    this.signal = switches(this.sections)
    this.root.add(...this.sections, ...this.bogies)
  }

  setDriver(n: number) { this.driver.geometry = driverGeometry(n) }

  /** Lit letters behind the windscreen, above the windows and at the back. */
  setLine(line: string, destination: string) {
    for (const m of this.signs) { m.removeFromParent(); m.geometry.dispose() }
    const text = (t: string, size: number, width: number) => {
      const g = textGeometry(t, size, .006)
      g.computeBoundingBox()
      const w = g.boundingBox!.max.x - g.boundingBox!.min.x
      return w > width ? g.scale(width / w, 1, 1) : g
    }
    this.signs = this.sections.map((s, i) => {
      const kit = new Kit()
      if (i === 0) {
        kit.add(text(line, .21, .3).rotateY(Math.PI).translate(.52, 2.87, -4.19), C.amber)
        kit.add(text(destination, .15, .95).rotateY(Math.PI).translate(-.16, 2.87, -4.19), C.amber)
      }
      if (i === 3) kit.add(text(line, .21, .4).translate(0, 2.87, 4.19), C.amber)
      for (const dir of [1, -1]) kit.add(text(`${line} ${destination}`, .13, 1.2).rotateY(dir * Math.PI / 2).translate(dir * (W + .004), 2.7, 0), C.amber)
      const m = kit.mesh(glow, false)
      s.add(m)
      return m
    })
  }

  /** Put the middle of the train at s. */
  place(track: Track, s: number) {
    BOGIES.forEach((at, i) => {
      put(this.sections[i], track, s + LENGTH / 2 - at, 2.2)
      put(this.bogies[i], track, s + LENGTH / 2 - at, .9)
    })
    this.bellows.forEach((b, i) => b.bend(this.sections[i], this.sections[i + 1]))
  }
}
