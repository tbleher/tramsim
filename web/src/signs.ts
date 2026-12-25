// Stop names as solid 3D letters on a mast beside the track.
import * as THREE from 'three'
import { Font } from 'three/addons/loaders/FontLoader.js'
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import fontData from './signfont.json'
import type { Ride } from './ride.ts'
import { TRAM_LENGTH } from './tram.ts'

const font = new Font(fontData as unknown as ConstructorParameters<typeof Font>[0])
const letters = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#b8b8b8' })
const board = new THREE.MeshLambertMaterial({ color: '#174a86' })
const metal = new THREE.MeshLambertMaterial({ color: '#59616a' })

/** Centred text on a board; readable from +z. */
function panel(name: string, size: number) {
  const rows = name.split(/ (?=\()/), g = new THREE.Group()
  const parts = rows.map((row, i) => {
    const t = new TextGeometry(row, { font, size, depth: size * .22, curveSegments: 4 })
    t.computeBoundingBox()
    const b = t.boundingBox!
    return t.translate(-(b.min.x + b.max.x) / 2, ((rows.length - 1) / 2 - i) * size * 1.55 - size * .36, size * .08)
  })
  const text = new THREE.Mesh(mergeGeometries(parts), letters)
  text.geometry.computeBoundingBox()
  const b = text.geometry.boundingBox!, w = b.max.x - b.min.x + size * 1.3, h = rows.length * size * 1.55 + size * .5
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, size * .16), board)
  back.castShadow = true
  parts.forEach(p => p.dispose())
  g.add(text, back)
  return { g, w, h }
}

export function makeSigns(ride: Ride): THREE.Group {
  const all = new THREE.Group()
  for (const stop of ride.data.stops) {
    // far enough ahead to stay in view through the windscreen while the tram stands
    const s = stop.s + TRAM_LENGTH / 2 + 17, p = ride.point(s), q = ride.point(s + 2), g = new THREE.Group()
    g.position.set(p.x, p.z, -p.y)
    g.rotation.y = Math.atan2(-(q.x - p.x), q.y - p.y)      // local -z looks along the track
    const big = panel(stop.name, .62), y = 6.4 + big.h / 2, mast = 3
    big.g.position.set(0, y, 0)
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(.09, .11, y + .2, 8).translate(mast, (y + .2) / 2, -.2), metal)
    const arm = new THREE.Mesh(new THREE.BoxGeometry(mast + big.w * .3, .12, .12).translate((mast - big.w * .3) / 2, y, -.2), metal)
    pole.castShadow = true
    g.add(big.g, pole, arm)
    all.add(g)

    // a second one next to the doors, facing the passengers
    const m = ride.point(stop.s - 6), n = ride.point(stop.s - 4), side = new THREE.Group(), small = panel(stop.name, .2)
    side.position.set(m.x, m.z, -m.y)
    side.rotation.y = Math.atan2(-(n.x - m.x), n.y - m.y)
    small.g.position.set(3.4, 2.5, 0)
    small.g.rotation.y = -Math.PI / 2
    const post = new THREE.Mesh(new THREE.CylinderGeometry(.04, .04, 2.5, 6).translate(3.46, 1.25, 0), metal)
    side.add(small.g, post)
    all.add(side)
  }
  return all
}

export function disposeSigns(g: THREE.Group) {
  g.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
}
