// Draws the hedges, fences and walls of a chunk; their shapes come from the chunk worker (model/barriers.ts).
import * as THREE from 'three'
import { type Barriers, REPEAT, ROWS } from '../model/barriers.ts'

const WIDE = 256, HIGH = 128                              // pixels of one row of the texture, REPEAT m wide
/** Bars, wire mesh, pickets and glass, painted here. The colour of the gaps is that of the bars: far away they blend. */
function pattern(): THREE.Texture {
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d')!, m = WIDE / REPEAT
  canvas.width = WIDE; canvas.height = HIGH * ROWS.length
  const image = (row: number, color: string, faint: number, draw: () => void) => {
    c.save()
    c.translate(0, HIGH * (ROWS.length - 1 - row))
    c.beginPath(); c.rect(0, 0, WIDE, HIGH); c.clip()
    c.fillStyle = c.strokeStyle = color
    c.globalAlpha = faint; c.fillRect(0, 0, WIDE, HIGH); c.globalAlpha = 1
    draw()
    c.restore()
  }
  const posts = (w: number) => { c.fillRect(0, 0, w / 2, HIGH); c.fillRect(WIDE - w / 2, 0, w / 2, HIGH) }
  image(0, '#3a4246', .02, () => { posts(8); for (let x = .125; x < REPEAT; x += .125) c.fillRect(x * m - 1.5, 6, 3, HIGH - 14); for (const y of [6, HIGH - 14]) c.fillRect(0, y, WIDE, 5) })
  image(1, '#55665a', .06, () => {
    posts(7); c.fillRect(0, 5, WIDE, 3); c.lineWidth = 1; c.globalAlpha = .75
    for (let x = -HIGH; x < WIDE + HIGH; x += 16) { c.beginPath(); c.moveTo(x, 6); c.lineTo(x + HIGH, 6 + HIGH); c.moveTo(x + HIGH, 6); c.lineTo(x, 6 + HIGH); c.stroke() }
  })
  image(2, '#8b6f52', .02, () => { for (const y of [28, 92]) c.fillRect(0, y, WIDE, 9); for (let x = 0; x < WIDE; x += 16) c.fillRect(x + 3, 6, 10, HIGH) })
  image(3, '#a9c4cc', .35, () => { posts(6); c.fillRect(0, 5, WIDE, 4) })
  const t = new THREE.CanvasTexture(canvas)
  t.wrapS = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
const solid = new THREE.MeshLambertMaterial({ vertexColors: true })
let fence: THREE.MeshLambertMaterial | undefined

export function barrierMeshes(b: Barriers): THREE.Mesh[] {
  const make = (m: NonNullable<Barriers['solid']>, material: THREE.Material, uv?: Float32Array) => {
    const g = new THREE.BufferGeometry()
    for (const [name, a] of [['position', m.pos], ['normal', m.normal], ['color', m.color]] as const) g.setAttribute(name, new THREE.BufferAttribute(a, 3))
    if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    const o = new THREE.Mesh(g, material)
    o.castShadow = !uv
    o.receiveShadow = true
    return o
  }
  fence ??= new THREE.MeshLambertMaterial({ map: pattern(), transparent: true, depthWrite: false, side: THREE.DoubleSide })
  return [...(b.solid ? [make(b.solid, solid)] : []), ...(b.fence ? [make(b.fence, fence, b.fence.uv)] : [])]
}
