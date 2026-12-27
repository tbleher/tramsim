// The lamps of the indicators: hidden parts of each section, shown while they are lit.
import * as THREE from 'three'
import type { Side } from '../model/indicators.ts'
import type { Kit } from './ptype.ts'

export const LENS = '#7d5220'           // the glass of a lamp that is off
export const LIT = '#ffa31a'
export const ARROW = '#3fe06a'          // on the driver's desk
const lamp = new THREE.MeshBasicMaterial({ vertexColors: true })
const halo = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
const names = { [-1]: 'right', [1]: 'left' } as const

/** The lit lamps of one side of a section; at: where they shine, and which way (x, z). */
export function blinker(side: -1 | 1, lamps: Kit, at: [spot: [number, number, number], x: number, z: number][]): THREE.Group {
  const g = new THREE.Group(), pos: number[] = [], col: number[] = [], c = new THREE.Color(LIT), R = .3, N = 20
  for (const [[x, y, z], nx, nz] of at) {
    const l = Math.hypot(nx, nz), ux = nz / l, uz = -nx / l, px = x + nx / l * .03, pz = z + nz / l * .03       // a disc across the direction
    const rim = (i: number) => { const a = i / N * 2 * Math.PI; return [px + ux * R * Math.cos(a), y + R * Math.sin(a), pz + uz * R * Math.cos(a)] }
    for (let i = 0; i < N; i++) {
      pos.push(px, y, pz, ...rim(i), ...rim(i + 1))
      col.push(c.r * .6, c.g * .6, c.b * .6, 0, 0, 0, 0, 0, 0)
    }
  }
  const lit = lamps.mesh(lamp, false)
  g.add(lit)
  if (at.length) g.add(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3)), halo))
  g.name = names[side]
  g.visible = false
  return g
}

/** All lamps of a vehicle; returns what switches them. */
export function switches(sections: THREE.Object3D[]): (side: Side) => void {
  const found: THREE.Object3D[] = []
  for (const s of sections) s.traverse(o => { if (o.name === 'left' || o.name === 'right') found.push(o) })
  return side => { for (const o of found) o.visible = side !== 0 && o.name === names[side] }
}
