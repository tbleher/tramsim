// Blue plates with the numbers of the houses of one chunk, in one picture and one mesh. Derived from ridesim.
import * as THREE from 'three'
import type { HouseNumber } from '../model/format.ts'
import { drawText } from './letters.ts'

const HIGH = .36, FAR = 75                            // m: height of a plate, as in tools/tramdata/housenumbers.py; from here on they are not drawn
const ROW = 48, WIDE = 1024                           // pixels: height of a plate, width of the canvas

export class HouseNumbers {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>
  private texture: THREE.Texture

  constructor(numbers: HouseNumber[], anisotropy: number) {
    // each number is painted once, however many houses have it
    let x = 0, y = 0
    const cells = new Map([...new Set(numbers.map(n => n[4]))].map(text => {
      const w = 34 + 19 * text.length
      if (x + w > WIDE) { x = 0; y += ROW }
      const cell = { x, y, w }
      x += w
      return [text, cell]
    }))
    const canvas = new OffscreenCanvas(WIDE, y + ROW), c = canvas.getContext('2d')!
    for (const [text, { x, y, w }] of cells) {
      c.fillStyle = '#1d3f7d'
      c.fillRect(x, y, w, ROW)
      c.strokeStyle = c.fillStyle = '#f4f4ee'
      c.lineWidth = 2
      c.strokeRect(x + 3, y + 3, w - 6, ROW - 6)
      drawText(c, text, x + w / 2, y + ROW / 2, 34, w - 14)
    }
    const pos: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    numbers.forEach(([hx, hy, hz, facing, text], k) => {
      const cell = cells.get(text)!, a = facing * Math.PI / 180, nx = Math.cos(a), nz = -Math.sin(a), n = 4 * k
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const along = (u - .5) * cell.w / ROW * HIGH
        pos.push(hx + nz * along, hz + (v - .5) * HIGH, -hy - nx * along)
        normal.push(nx, 0, nz)
        uv.push((cell.x + u * cell.w) / WIDE, 1 - (cell.y + (1 - v) * ROW) / canvas.height)
      }
      index.push(n, n + 1, n + 2, n, n + 2, n + 3)
    })
    this.texture = new THREE.CanvasTexture(canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = anisotropy
    const g = new THREE.BufferGeometry().setIndex(index)
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    const material = new THREE.MeshLambertMaterial({ map: this.texture, emissiveMap: this.texture, emissive: '#303030', transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
    // small things flicker far away, so they fade out before
    material.onBeforeCompile = s => {
      s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>',
        `#include <map_fragment>\ndiffuseColor.a *= 1. - smoothstep(${FAR - 20}., ${FAR}., length(vViewPosition));\nif (diffuseColor.a < .02) discard;`)
    }
    this.mesh = new THREE.Mesh(g, material)
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
