// Low-floor city buses: an articulated one, 18 m long, one of 12 m, and one of 8 m with twelve seats. General types, not a particular make; no emblem.
//
// Two sections. The front one has its origin on the road below the front axle, the rear one below the rear axle;
// The buses without a joint are a single section like the front one. -z is ahead, the doors are on the right (+x).
import * as THREE from 'three'
import { Bellows } from './bellows.ts'
import { ARROW, blinker, LENS, LIT, switches } from './blinkers.ts'
import { driverGeometry } from './driver.ts'
import { textGeometry } from '../scene/letters.ts'
import { glass, glow, Kit, lit, matt, paint } from './ptype.ts'
import type { Track } from '../model/ride.ts'
import { BUS_LENGTH, lengthOf, MINI_LENGTH, SOLO_LENGTH, type Size } from '../model/traffic.ts'
import { DRAWBAR, HITCH, MINI_BASE, NOSE, SOLO_BASE, Trail, WHEELBASE } from '../model/trail.ts'
import type { Vehicle } from './tram.ts'

const W = 2.55 / 2, SKIRT = .3, SILL = 1.02, HEAD = 2.42, TOP = 2.95, FLOOR = .36, ROUND = .16
const ARCH = .56, TYRE = .48
const WELL = W - .8            // the wheel housings reach in to here
const PIN = W - .3             // the front wheels are steered about this
const GAP = .4                 // from the end of a section to the joint
const JOINT = WHEELBASE + HITCH
const TAIL = BUS_LENGTH - NOSE - JOINT - DRAWBAR          // rear axle to the back
type Rigid = 'solo' | 'mini'
const BASES: Record<Rigid, number> = { solo: SOLO_BASE, mini: MINI_BASE }
const TAILS: Record<Rigid, number> = { solo: SOLO_LENGTH - NOSE, mini: MINI_LENGTH - NOSE }      // front axle to the back
const C = {
  blue: '#2c66ad', roof: '#d9dde0', band: '#1c2227', rubber: '#1d2023', dark: '#26292c', bellows: '#34373a', steel: '#8f979b', floor: '#565d63',
  inside: '#d3d6d6', ceiling: '#e4e5e1', seat: '#28508c', shell: '#6d767c', pole: '#e2b32c', dash: '#2a2e31', red: '#c2261c', amber: '#ff9d1e', lamp: '#fff7dc', well: '#15171a',
}
// The colours of the regional buses are invented: many companies drive them.
const COATS = { city: { low: C.blue, high: C.blue }, regional: { low: '#0c6a68', high: '#e6e8e4' } }
let coat = COATS.city             // of the bus being modelled
function painted<T>(regional: boolean, make: () => T): T {
  coat = regional ? COATS.regional : COATS.city
  try { return make() } finally { coat = COATS.city }
}
const DOOR = { low: .38, high: 2.36 }
interface Side { from: number; to: number; wheels: number[]; doors: [number, number][]; windows: [number, number][] }
const FRONT = { from: -NOSE + ROUND, to: JOINT - GAP, wheels: [0, WHEELBASE] }
const REAR = { from: -DRAWBAR + GAP, to: TAIL - ROUND, wheels: [0] }
const whole = (size: Rigid) => ({ from: -NOSE + ROUND, to: TAILS[size] - ROUND, wheels: [0, BASES[size]] })
const SOLO = whole('solo'), MINI = whole('mini')
const SIDES: Record<'front' | 'rear' | Rigid, { right: Side; left: Side }> = {
  front: {
    right: { ...FRONT, doors: [[-2.3, -1.1], [2.05, 3.35]], windows: [[-.92, .5], [.62, 1.92], [3.48, 4.9], [5.02, 6.3]] },
    left: { ...FRONT, doors: [], windows: [[-2.5, -1.2], [-1.0, .4], [.52, 1.92], [2.04, 3.44], [3.56, 4.9], [5.02, 6.3]] },
  },
  rear: {
    right: { ...REAR, doors: [[-3.2, -1.9]], windows: [[-4.55, -3.33], [-1.77, -.4], [-.28, 1.1], [1.22, 2.6]] },
    left: { ...REAR, doors: [], windows: [[-4.55, -3.2], [-3.08, -1.75], [-1.63, -.3], [-.18, 1.15], [1.27, 2.6]] },
  },
  solo: {
    right: { ...SOLO, doors: [[-2.3, -1.1], [2.6, 3.9]], windows: [[-.92, .72], [.84, 2.46], [4.04, 5.6], [5.72, 7.28], [7.4, 8.95]] },
    left: { ...SOLO, doors: [], windows: [[-2.5, -1.2], [-1.0, .56], [.68, 2.24], [2.36, 3.92], [4.04, 5.6], [5.72, 7.28], [7.4, 8.95]] },
  },
  mini: {
    right: { ...MINI, doors: [[-2.3, -1.1], [1.25, 2.45]], windows: [[-.92, 1.05], [2.62, 3.8], [3.92, 5.0]] },
    left: { ...MINI, doors: [], windows: [[-2.5, -1.2], [-1.0, .3], [.42, 1.72], [1.84, 3.14], [3.26, 5.0]] },
  },
}
const interiorFront = lit(-1.1, .3, 2.3), interiorRear = lit(-9, .3, 2.3)

/** One long side: skirt with wheel arches, window band, cant rail; dir is +1 on the right. */
function side(dir: 1 | -1, o: Side, skin: Kit, room: Kit, panes: Kit) {
  // shapes are drawn as (z, y) and stood up
  const stand = (s: THREE.Shape, x: number, d: number) => new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 14 })
    .rotateY(-Math.PI / 2).translate(dir * x + d / 2, 0, 0)
  const both = (s: () => THREE.Shape, color: string) => {
    skin.add(stand(s(), W - .015, .03), color)
    room.add(stand(s(), W - .045, .02), C.inside)
  }
  const cuts = [o.from, ...o.doors.flat(), o.to]
  for (let i = 0; i < cuts.length; i += 2) both(() => {      // between the doors
    const [a, b] = [cuts[i], cuts[i + 1]], s = new THREE.Shape()
    s.moveTo(a, SILL); s.lineTo(a, SKIRT)
    for (const w of o.wheels) if (w - ARCH > a && w + ARCH < b) {
      s.lineTo(w - ARCH, SKIRT); s.lineTo(w - ARCH, TYRE)
      s.absarc(w, TYRE, ARCH, Math.PI, 0, true)
      s.lineTo(w + ARCH, SKIRT)
    }
    s.lineTo(b, SKIRT); s.lineTo(b, SILL)
    return s
  }, coat.low)
  for (let i = 0; i < cuts.length; i += 2) both(() => {
    const [a, b] = [cuts[i], cuts[i + 1]], s = new THREE.Shape()
    s.moveTo(a, SILL); s.lineTo(b, SILL); s.lineTo(b, HEAD); s.lineTo(a, HEAD)
    for (const [p, q] of o.windows) if (p > a && q < b) {
      const h = new THREE.Path(), y0 = SILL + .04, y1 = HEAD - .05
      h.moveTo(p, y0); h.lineTo(p, y1); h.lineTo(q, y1); h.lineTo(q, y0)
      s.holes.push(h)
      panes.box('#ffffff', .01, y1 - y0, q - p, dir * (W - .02), (y0 + y1) / 2, (p + q) / 2)
    }
    return s
  }, C.band)
  both(() => new THREE.Shape([[o.from, HEAD], [o.to, HEAD], [o.to, TOP - .12], [o.from, TOP - .12]].map(p => new THREE.Vector2(...p as [number, number]))), coat.high)
  for (const [a, b] of o.doors) {                             // two leaves of glass
    const m = (a + b) / 2, h = DOOR.high - DOOR.low
    for (const [p, q] of [[a, m], [m, b]]) {
      panes.box('#ffffff', .01, h, q - p - .06, dir * (W - .03), DOOR.low + h / 2, (p + q) / 2)
      for (const z of [p + .025, q - .025]) skin.box(C.rubber, .04, h, .05, dir * (W - .025), DOOR.low + h / 2, z)
      for (const y of [DOOR.low + .03, DOOR.high - .03]) skin.box(C.rubber, .04, .06, q - p, dir * (W - .025), y, (p + q) / 2)
      room.rod(C.pole, .016, [dir * (W - .09), .9, p + .12], [dir * (W - .09), 1.6, p + .12])
    }
    skin.box(C.band, .04, HEAD - DOOR.high + .02, b - a, dir * (W - .025), (HEAD + DOOR.high) / 2, m)
    skin.box(C.dark, .05, .09, b - a, dir * (W - .03), SKIRT + .035, m)
    for (const z of [a - .07, b + .07]) room.rod(C.pole, .018, [dir * (W - .3), FLOOR, z], [dir * (W - .3), 2.32, z], 8)
  }
}

/** Housings around the wheels at z: dark inside, and a box in the saloon that carries the seats. */
function housing(z: number, skin: Kit, room: Kit) {
  const r = ARCH - .015, out = W - .02, n = 16
  const rim: [number, number][] = [[-r, SKIRT - .02], ...Array.from({ length: n + 1 }, (_, i): [number, number] => [-r * Math.cos(i / n * Math.PI), TYRE + r * Math.sin(i / n * Math.PI)]), [r, SKIRT - .02]]
  for (const s of [-1, 1]) {
    const pos: number[] = []
    const face = (a: number[], b: number[], c: number[]) => pos.push(...a, ...(s < 0 ? [...b, ...c] : [...c, ...b]))
    for (let i = 0; i + 1 < rim.length; i++) {
      const [[z0, y0], [z1, y1]] = [rim[i], rim[i + 1]], a = [s * out, y0, z + z0], b = [s * out, y1, z + z1], c = [s * WELL, y1, z + z1], d = [s * WELL, y0, z + z0]
      face(a, c, b); face(a, d, c)
      face([s * WELL, SKIRT - .02, z], c, d)                  // the wall behind the wheel
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    skin.add(g, C.well)
    // in the saloon only its top, inner side and ends; a face towards the street would show in the arch
    const top = TYRE + ARCH + .02, w = W - .05 - WELL + .01, h = top - FLOOR, l = 2 * ARCH + .04, x = s * (W - .05 + WELL - .01) / 2
    room.add(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2).translate(x, top, z), C.shell)
    room.add(new THREE.PlaneGeometry(l, h).rotateY(-s * Math.PI / 2).translate(s * (WELL - .01), FLOOR + h / 2, z), C.shell)
    for (const e of [-1, 1]) room.add(new THREE.PlaneGeometry(w, h).rotateY(e > 0 ? 0 : Math.PI).translate(x, FLOOR + h / 2, z + e * l / 2), C.shell)
  }
}

/** Roof, lining, floor and ground clearance of a section between two z. */
function hull(from: number, to: number, wheels: number[], skin: Kit, room: Kit) {
  const l = to - from, m = (from + to) / 2, r = .12
  skin.box(C.roof, 2 * W - 2 * r, .05, l, 0, TOP - .025, m)
  for (const s of [-1, 1]) skin.add(new THREE.CylinderGeometry(r, r, l, 10, 1, true, s > 0 ? Math.PI / 2 : Math.PI, Math.PI / 2)
    .rotateX(Math.PI / 2).translate(s * (W - r), TOP - r, m).toNonIndexed(), C.roof)
  room.box(C.ceiling, 2 * W - .5, .03, l - .06, 0, 2.38, m)
  for (const s of [-1, 1]) room.box(C.inside, .34, .03, l - .06, s * (W - .19), 2.33, m)
  // the floor is narrow between the wheels; what is below it must not end at the same height
  const cuts = [from + .02, ...wheels.flatMap(w => [w - ARCH, w + ARCH]), to - .02]
  for (let i = 0; i + 1 < cuts.length; i++) room.box(C.floor, i % 2 ? 2 * WELL - .03 : 2 * W - .1, .04, cuts[i + 1] - cuts[i], 0, FLOOR - .02, (cuts[i] + cuts[i + 1]) / 2)
  skin.box(C.dark, 2 * WELL - .02, .2, l - .2, 0, FLOOR - .14, m)
  for (const w of wheels) housing(w, skin, room)
}
const lights = (from: number, to: number, lamps: Kit) => { for (const s of [-1, 1]) lamps.box('#fff9ec', .1, .02, to - from, s * .62, 2.36, (from + to) / 2) }

/** Outline of the bellows, seen from behind, against the clock. */
const FOLDS: [number, number][] = [[-W, .3], [W, .3], [W, 2.84], [W - .08, 2.92], [-W + .08, 2.92], [-W, 2.84]]
/** One half of the joint: the turntable, the poles beside it, and the frame that carries the bellows. */
function coupling(joint: number, dir: 1 | -1, skin: Kit, room: Kit) {
  const z = joint - dir * (GAP + .02)
  skin.box(C.dark, 2 * W - .12, .5, .03, 0, 2.66, z)
  for (const s of [-1, 1]) skin.box(C.dark, .1, 2.1, .03, s * (W - .1), FLOOR + 1.05, z)
  room.add(new THREE.CylinderGeometry(1.05, 1.05, .02, 30).translate(0, FLOOR + .006 + (dir > 0 ? .008 : 0), joint), C.steel)
  for (const s of [-1, 1]) room.rod(C.pole, .018, [s * .85, FLOOR, joint - dir * .55], [s * .85, 2.35, joint - dir * .55], 8)
}

/** Two seats side by side; h: how high the floor is there. The housings of the wheels take the place of platform and legs. */
function seats(room: Kit, dir: 1 | -1, z: number, h: number, wheels: number[]) {
  const reach = ARCH + .02, near = wheels.find(w => Math.abs(z - w) < reach + .39)
  const from = near !== undefined && near < z ? Math.max(z - .39, near + reach) : z - .39, to = near !== undefined && near >= z ? Math.min(z + .39, near - reach) : z + .39
  if (h && to > from) room.box(C.shell, .98, h, to - from, dir * (W - .55), FLOOR + h / 2, (from + to) / 2)
  for (const x of [W - .3, W - .76]) {
    room.box(C.seat, .43, .07, .42, dir * x, FLOOR + h + .43, z, .06)
    room.box(C.seat, .43, .56, .06, dir * x, FLOOR + h + .76, z + .24, .14)
    room.box(C.shell, .45, .6, .025, dir * x, FLOOR + h + .75, z + .285, .14)
    if (near === undefined || Math.abs(z - near) > reach + .16) room.box(C.dark, .06, .4, .3, dir * x, FLOOR + h + .2, z)
  }
  room.rod(C.pole, .015, [dir * (W - .97), FLOOR + h + 1.0, z + .29], [dir * (W - .56), FLOOR + h + 1.05, z + .3])
}

function corner(x: number, z: number, skin: Kit) {
  const s = Math.sign(x)
  for (const [y0, y1, color] of [[SKIRT, SILL, coat.low], [SILL, HEAD, C.band], [HEAD, TOP - .06, coat.high]] as const)
    skin.add(new THREE.CylinderGeometry(ROUND, ROUND, y1 - y0, 20).translate(x - s * ROUND, (y0 + y1) / 2, z), color)
}

/** Face and driver's place, the same for both buses. */
function cockpit(skin: Kit, room: Kit, panes: Kit, lamps: Kit) {
  const z = -NOSE
  // face: apron, windscreen, brow with the destination
  for (const s of [-1, 1]) skin.add(new THREE.CylinderGeometry(ROUND, ROUND, SILL - SKIRT, 20).translate(s * (W - ROUND), (SILL + SKIRT) / 2, z + ROUND), coat.low)
  for (const s of [-1, 1]) skin.box(C.band, .05, HEAD - SILL, .06, s * (W - .04), (SILL + HEAD) / 2, z + ROUND - .02)
  skin.box(coat.low, 2 * (W - ROUND), SILL - SKIRT, .05, 0, (SILL + SKIRT) / 2, z + .025)
  panes.box('#ffffff', 2 * (W - .1), HEAD - SILL, .01, 0, (SILL + HEAD) / 2, z + .03)
  skin.box(C.rubber, 2 * (W - .1), .05, .05, 0, SILL, z + .02)
  skin.box(C.band, 2 * (W - .06), TOP - HEAD - .06, .3, 0, (TOP + HEAD) / 2 - .03, z + .17)
  skin.box(C.dark, 2 * (W - .2), .12, .08, 0, SKIRT + .04, z + .02)
  skin.box('#e9e9e4', .52, .11, .02, 0, .5, z - .01)            // plate without a number
  if (coat !== COATS.city) skin.box(C.band, .006, .2, 1.36, W, 2.62, -.2)      // behind the letters of setLine(), unreadable on light paint
  for (const s of [-1, 1]) {
    skin.box(C.dark, .5, .2, .03, s * .85, .72, z - .002)
    lamps.disc(C.lamp, .075, .02, s * .98, .72, z - .02)
    lamps.disc(C.lamp, .06, .02, s * .78, .72, z - .02)
    lamps.box(LENS, .07, .15, .02, s * 1.08, .72, z - .012)
    // wipers and mirrors
    skin.rod(C.rubber, .011, [s * .62, SILL + .04, z - .01], [s * .05, SILL + .16, z - .01])
    skin.rod(C.dark, .022, [s * (W - .12), 2.5, z + .05], [s * (W + .12), 2.42, z - .28])
    skin.box(C.dark, .2, .38, .1, s * (W + .1), 2.2, z - .3)
  }

  // driver's place on the left, on a platform
  const x = -.62
  room.box(C.shell, 1.15, .34, 1.62, x, FLOOR + .17, -1.75)
  room.box(C.dash, 2 * W - .16, .36, .42, 0, 1.08, z + .27)
  room.box(C.dash, 1.15, .1, .5, x, 1.27, z + .33, .3)
  room.box(C.dash, .3, .5, .5, x + .55, 1.05, -2.15)
  room.box('#10181c', .42, .02, .2, x, 1.345, z + .39, .5)
  lamps.box('#8fd0ff', .3, .004, .1, x, 1.358, z + .395, .5)
  room.box('#10181c', .24, .16, .02, x + .52, 1.42, z + .42, -.3)
  room.box(C.shell, 1.15, 1.0, .04, x, FLOOR + .84, -.95)
  panes.box('#ffffff', 1.12, .95, .01, x, 1.85, -.95)
  room.box(C.shell, .04, .75, 1.0, x + .56, FLOOR + .72, -1.45)
  const wheel = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2 + .45).translate(x, 1.5, -2.08)
  room.add(wheel(new THREE.TorusGeometry(.22, .016, 8, 32)), C.rubber)
  room.add(wheel(new THREE.CylinderGeometry(.06, .06, .03, 16).rotateX(Math.PI / 2)), C.rubber)
  for (const a of [0, 2.2, 4.1]) room.add(wheel(new THREE.BoxGeometry(.2, .03, .012).translate(.11, 0, 0).rotateZ(a)), C.rubber)
  room.rod(C.dark, .035, [x, 1.48, -2.09], [x, 1.1, -2.35], 8)
  room.box(C.seat, .5, .1, .48, x, 1.2, -1.6)
  room.box(C.seat, .5, .66, .09, x, 1.55, -1.33, .1)
  room.box(C.dark, .2, .4, .2, x, .95, -1.6)
  room.box(C.shell, .3, .2, .16, .35, 1.35, -1.0)                // ticket reader beside the door
  room.rod(C.pole, .018, [.35, FLOOR, -1.0], [.35, 2.36, -1.0], 8)
}
/** The end wall at z. */
function back(z: number, skin: Kit, lamps: Kit) {
  for (const s of [-1, 1]) corner(s * W, z - ROUND, skin)
  skin.box(coat.low, 2 * (W - ROUND), 1.3, .05, 0, SKIRT + .65, z - .025)
  skin.box(C.band, 2 * (W - ROUND), HEAD - SKIRT - 1.3, .05, 0, (HEAD + SKIRT + 1.3) / 2, z - .025)
  skin.box(coat.high, 2 * (W - ROUND), TOP - HEAD - .05, .05, 0, (TOP + HEAD) / 2 - .02, z - .025)
  for (let i = 0; i < 6; i++) skin.box(C.dark, 1.5, .03, .02, 0, .62 + i * .08, z + .005)
  for (const s of [-1, 1]) {
    lamps.box('#8e1a14', .12, .34, .02, s * 1.0, 1.1, z + .004)
    lamps.box(LENS, .12, .13, .02, s * 1.0, 1.36, z + .004)
  }
}

const REPEATER = -.82, REPEATER_REAR = -1.2      // z of the lamps on the sides
/** Lamps of the indicators, off; and lit ones, which are shown when needed. */
function indicators(skin: Kit, repeater: number, ahead: boolean, tail?: number): THREE.Group[] {
  return ([1, -1] as const).map(side => {
    const lamps = new Kit(), s = -side, at: Parameters<typeof blinker>[2] = []
    const lens = (w: number, h: number, d: number, x: number, y: number, z: number, nx: number, nz: number) => {
      lamps.box(LIT, w, h, d, x, y, z)
      at.push([[x, y, z], nx, nz])
    }
    skin.box(LENS, .02, .07, .13, s * (W + .005), .92, repeater)
    lens(.026, .076, .136, s * (W + .006), .92, repeater, s, 0)
    if (ahead) {
      lens(.076, .156, .026, s * 1.08, .72, -NOSE - .013, 0, -1)
      const x = -.62 + s * .2                                    // an arrow on the driver's desk
      lamps.add(new THREE.CylinderGeometry(.022, .022, .006, 3).rotateY(s * Math.PI / 2).rotateX(.5).translate(x + (s > 0 ? .06 : -.06), 1.352, -NOSE + .392), ARROW)
    }
    if (tail !== undefined) lens(.126, .136, .026, s * 1.0, 1.36, tail + .005, 0, 1)
    return blinker(side, lamps, at)
  })
}

function rigidBody(size: Rigid): THREE.Group {
  const tail = TAILS[size]
  const skin = new Kit(), room = new Kit(), panes = new Kit(), lamps = new Kit()
  side(1, SIDES[size].right, skin, room, panes)
  side(-1, SIDES[size].left, skin, room, panes)
  hull(-NOSE + ROUND, tail - ROUND, SIDES[size].right.wheels, skin, room)
  lights(-1.0, tail - .5, lamps)
  cockpit(skin, room, panes, lamps)
  back(tail, skin, lamps)
  const seat = (dir: 1 | -1, z: number, h = 0) => seats(room, dir, z, h, SIDES[size].right.wheels)
  room.box(C.shell, 2 * W - .12, .95, .6, 0, FLOOR + .47, tail - .42)           // engine below the last row
  seat(1, .05, .32); seat(-1, -.25, .32); seat(-1, .55, .32)
  if (size === 'solo') {
    seat(1, 1.4); seat(1, 2.1); seat(-1, 1.45); seat(-1, 4.4)
    for (const dir of [1, -1] as const) for (const at of [5.35, 6.2, 7.05, 7.9]) seat(dir, at, .32)
  } else { seat(1, 3.75, .32); seat(-1, 3.0, .32); seat(-1, 3.75, .32) }        // twelve in all
  for (const p of size === 'solo' ? [.95, 2.4, 4.1, 6.6] : [.95, 2.6]) room.rod(C.pole, .018, [-.35, FLOOR, p], [-.35, 2.36, p], 8)
  for (const s of [-1, 1]) room.rod(C.pole, .015, [s * .42, 2.08, -.7], [s * .42, 2.08, tail - .9])
  skin.box(C.roof, 1.7, .24, 2.3, 0, TOP + .11, size === 'solo' ? 2.6 : 1.6)              // air conditioning
  const g = new THREE.Group()
  g.add(...indicators(skin, REPEATER, true, tail))
  g.add(skin.mesh(paint), room.mesh(interiorFront), lamps.mesh(glow, false), panes.mesh(glass, false))
  return g
}

function front(): THREE.Group {
  const skin = new Kit(), room = new Kit(), panes = new Kit(), lamps = new Kit()
  side(1, SIDES.front.right, skin, room, panes)
  side(-1, SIDES.front.left, skin, room, panes)
  hull(-NOSE + ROUND, JOINT - GAP, FRONT.wheels, skin, room)
  lights(-1.0, JOINT - .7, lamps)
  coupling(JOINT, 1, skin, room)
  cockpit(skin, room, panes, lamps)

  const seat = (dir: 1 | -1, z: number, h = 0) => seats(room, dir, z, h, FRONT.wheels)
  seat(1, .05, .32); seat(-1, -.25, .32); seat(-1, .55, .32)
  seat(1, 1.4); seat(-1, 1.45)
  for (const dir of [1, -1] as const) { seat(dir, 4.75, .32); seat(dir, 5.6, .32) }
  for (const p of [.95, 2.6, 4.3]) room.rod(C.pole, .018, [-.35, FLOOR, p], [-.35, 2.36, p], 8)
  for (const s of [-1, 1]) room.rod(C.pole, .015, [s * .42, 2.08, -.7], [s * .42, 2.08, JOINT - .6])
  skin.box(C.roof, 1.7, .24, 2.3, 0, TOP + .11, 1.6)              // air conditioning

  const g = new THREE.Group()
  g.add(...indicators(skin, REPEATER, true))
  g.add(skin.mesh(paint), room.mesh(interiorFront), lamps.mesh(glow, false), panes.mesh(glass, false))
  return g
}

function rear(): THREE.Group {
  const skin = new Kit(), room = new Kit(), panes = new Kit(), lamps = new Kit()
  side(1, SIDES.rear.right, skin, room, panes)
  side(-1, SIDES.rear.left, skin, room, panes)
  hull(-DRAWBAR + GAP, TAIL - ROUND, REAR.wheels, skin, room)
  lights(-DRAWBAR + .7, TAIL - .5, lamps)
  coupling(-DRAWBAR, -1, skin, room)
  back(TAIL, skin, lamps)
  const seat = (dir: 1 | -1, z: number, h = 0) => seats(room, dir, z, h, REAR.wheels)
  room.box(C.shell, 2 * W - .12, .95, .75, 0, FLOOR + .47, TAIL - .5)          // engine below the last row
  for (const dir of [1, -1] as const) { seat(dir, -.3, .32); seat(dir, .5, .32); seat(dir, 1.35, .32); seat(dir, 2.15, .32) }
  seat(-1, -3.6); seat(-1, -2.6)
  for (const p of [-3.2, -1.2]) room.rod(C.pole, .018, [-.35, FLOOR, p], [-.35, 2.36, p], 8)
  for (const s of [-1, 1]) room.rod(C.pole, .015, [s * .42, 2.08, -DRAWBAR + .6], [s * .42, 2.08, 2.2])
  skin.box(C.roof, 1.7, .24, 2.3, 0, TOP + .11, -1)
  const g = new THREE.Group()
  g.add(...indicators(skin, REPEATER_REAR, false, TAIL))
  g.add(skin.mesh(paint), room.mesh(interiorRear), lamps.mesh(glow, false), panes.mesh(glass, false))
  return g
}

/** The wheel on one side, about its own upright axis. */
function wheel(s: 1 | -1) {
  const k = new Kit(), x = W - .19 - PIN
  k.add(new THREE.CylinderGeometry(TYRE, TYRE, .28, 28).rotateZ(Math.PI / 2).translate(s * x, TYRE, 0), C.rubber)
  k.add(new THREE.CylinderGeometry(.27, .27, .02, 20).rotateZ(Math.PI / 2).translate(s * (x + .14), TYRE, 0), C.steel)
  k.add(new THREE.CylinderGeometry(.1, .1, .04, 14).rotateZ(Math.PI / 2).translate(s * (x + .145), TYRE, 0), C.dark)
  return k.mesh(matt)
}

// a track belongs to one line, and a line has one kind of bus
const trails = new WeakMap<Track, Trail>()
const trailOf = (t: Track, size: Size) => { let v = trails.get(t); if (!v) trails.set(t, v = new Trail(t, size === 'solo' || size === 'mini' ? BASES[size] : WHEELBASE)); return v }
const parts: { bodies: Record<string, THREE.Group[]>; wheels?: THREE.Mesh[] } = { bodies: {} }

/** Where the sections of a bus with its middle at s belong; without a joint it has a single section. */
export function placeSections(sections: THREE.Object3D[], track: Track, s: number, size: Size) {
  const { front, middle, rear } = trailOf(track, size).axles(s, lengthOf(size)), k = -HITCH / WHEELBASE
  aim(sections[0], middle, front)
  if (!sections[1]) return { front, middle }
  aim(sections[1], rear, { x: middle.x + (front.x - middle.x) * k, y: middle.y + (front.y - middle.y) * k, z: middle.z + (front.z - middle.z) * k }, true)
  return { front, middle }
}

export class Bus implements Vehicle {
  readonly root = new THREE.Group()
  readonly sections: THREE.Group[]
  readonly driver = new THREE.Mesh(driverGeometry(0, true), interiorFront)
  readonly nose: [number, number] = [.8, -NOSE - .15]
  readonly views = {
    cab: { section: 0, eye: [-.62, 2.02, -1.62] as [number, number, number], look: [.04, -.2] as const },
    seat: { section: 0, eye: [W - .34, 1.92, 4.7] as [number, number, number], look: [-.6, -.07] as const },
  }
  readonly signal: Vehicle['signal']
  private steered: THREE.Mesh[]
  private bellows?: Bellows
  private signs: THREE.Mesh[] = []

  constructor(private size: Size = 'bus', regional = false) {
    const rigid = size === 'solo' || size === 'mini' ? size : null, 
      shapes = parts.bodies[`${size} ${regional}`] ??= painted(regional, () => rigid ? [rigidBody(rigid)] : [front(), rear()])
    this.sections = shapes.map(s => s.clone())                         // all buses share their shapes
    const axle = (z: number) => (parts.wheels ??= [wheel(-1), wheel(1)]).map((w, i) => { const o = w.clone(); o.position.set(i ? PIN : -PIN, 0, z); return o })
    this.steered = axle(0)
    if (rigid) this.views.seat.eye[2] = rigid === 'solo' ? 7 : 3.7     // a seat behind the second door
    this.driver.position.set(-.62, -.22, .9)
    this.driver.castShadow = true
    this.sections[0].add(...this.steered, ...axle(rigid ? BASES[rigid] : WHEELBASE), this.driver)
    if (!rigid) {
      this.sections[1].add(...axle(0))
      this.sections[0].add(...(this.bellows = new Bellows(JOINT - GAP, JOINT, -DRAWBAR + GAP, FOLDS, C.bellows, [matt, interiorFront])).meshes)
    }
    this.signal = switches(this.sections)
    this.root.add(...this.sections)
  }

  setDriver(n: number) { this.driver.geometry = driverGeometry(n, true) }

  /** Lit letters on the front, beside the first door and at the back. */
  setLine(line: string, destination: string) {
    for (const m of this.signs) { m.removeFromParent(); m.geometry.dispose() }
    const text = (t: string, size: number, width: number) => {
      const g = textGeometry(t, size, .006)
      g.computeBoundingBox()
      const w = g.boundingBox!.max.x - g.boundingBox!.min.x
      return w > width ? g.scale(width / w, 1, 1) : g
    }
    const ahead = new Kit(), behind = new Kit()
    ahead.add(text(line, .27, .5).rotateY(Math.PI).translate(.8, 2.655, -NOSE + .012), C.amber)
    ahead.add(text(destination, .2, 1.45).rotateY(Math.PI).translate(-.28, 2.655, -NOSE + .012), C.amber)
    ahead.add(text(`${line} ${destination}`, .13, 1.2).rotateY(Math.PI / 2).translate(W + .004, 2.62, -.2), C.amber)
    behind.add(text(line, .26, .6).translate(0, 2.1, (this.size === 'solo' || this.size === 'mini' ? TAILS[this.size] : TAIL) + .006), C.amber)
    this.signs = [ahead.mesh(glow, false), behind.mesh(glow, false)]
    this.signs.forEach((m, i) => (this.sections[i] ?? this.sections[0]).add(m))
  }

  /** Put the middle of the bus at s. */
  place(track: Track, s: number) {
    const { front, middle } = placeSections(this.sections, track, s, this.size)
    // the front wheels point along the lane
    const p = track.point(s + lengthOf(this.size) / 2 - NOSE + .8), body = Math.atan2(front.y - middle.y, front.x - middle.x)
    const a = Math.atan2(p.y - front.y, p.x - front.x) - body
    for (const w of this.steered) w.rotation.y = Math.max(-.7, Math.min(.7, Math.atan2(Math.sin(a), Math.cos(a))))
    this.bellows?.bend(this.sections[0], this.sections[1])
  }
}

/** The two sections for the distance, and the buses of 12 and 8 m: coloured bands, and the windows on their own because they shine at night. */
export function simpleBus(regional: boolean) {
  return painted(regional, () => [[-NOSE, JOINT], [-DRAWBAR, TAIL], [-NOSE, TAILS.solo], [-NOSE, TAILS.mini]].map(([from, to]) => {
    const body = new Kit(), l = to - from, z = (from + to) / 2
    body.box(C.dark, 2 * W - .3, .4, l - .6, 0, .35, z)
    body.box(coat.low, 2 * W, SILL - SKIRT - .1, l, 0, (SILL + SKIRT) / 2 + .05, z)
    body.box(C.band, 2 * W - .04, HEAD - SILL, l, 0, (HEAD + SILL) / 2, z)
    body.box(coat.high, 2 * W, TOP - HEAD, l, 0, (TOP + HEAD) / 2, z)
    body.box(C.roof, 2 * W - .2, .06, l - .2, 0, TOP + .02, z)
    return { body: body.mesh(matt).geometry, panes: new THREE.BoxGeometry(2 * W + .02, HEAD - SILL - .2, l - .9).translate(0, (HEAD + SILL) / 2, z) }
  }))
}

type Spot = { x: number; y: number; z: number }
const f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), m = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0)
/** Turn a section from its rear support towards the front one; its origin is the front one, or the rear one. */
function aim(g: THREE.Object3D, back: Spot, front: Spot, atRear = false) {
  f.set(front.x - back.x, front.z - back.z, back.y - front.y).normalize()
  r.crossVectors(f, UP).normalize()
  u.crossVectors(r, f)
  const o = atRear ? back : front
  g.position.set(o.x, o.z, -o.y)
  g.quaternion.setFromRotationMatrix(m.makeBasis(r, u, f.negate()))
}
