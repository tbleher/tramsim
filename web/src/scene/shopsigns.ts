// Names of shops, restaurants and the like, as boards on the facades of one chunk.
import * as THREE from 'three'
import type { ShopSign } from '../model/format.ts'
import { drawText } from './letters.ts'

export const HIGH = .95                               // m, as SHOP_HIGH in tools/tramdata/shops.py
const ROW = 80, PX = ROW / HIGH, WIDE = 1024          // pixels per board; pixels per metre; width of the canvas
// shops, food, health, hotels and culture, public buildings: about the colours of the map
const COLORS = ['#7a2a80', '#a84a08', '#b3202a', '#1766a6', '#5b4632']

export class ShopSigns {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>
  private texture: THREE.Texture

  constructor(shops: ShopSign[], anisotropy: number) {
    // boards side by side in rows
    let x = 0, y = 0
    const cells = shops.map(([, , , , width]) => {
      const w = Math.min(WIDE, Math.ceil(width * PX))
      if (x + w > WIDE) { x = 0; y += ROW }
      const cell = { x, y, w }
      x += w
      return cell
    })
    const canvas = new OffscreenCanvas(WIDE, y + ROW), c = canvas.getContext('2d')!
    const pos: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    shops.forEach(([sx, sy, sz, facing, width, name, kind], k) => {
      const { x, y, w } = cells[k], a = facing * Math.PI / 180, nx = Math.cos(a), nz = -Math.sin(a), n = 4 * k
      c.fillStyle = COLORS[kind] ?? COLORS[0]
      c.fillRect(x, y, w, ROW)
      c.fillStyle = '#ffffff'
      drawText(c, name, x + w / 2, y + ROW / 2, 52, w - 20)
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const along = (u - .5) * width
        pos.push(sx + nz * along, sz + v * HIGH, -sy - nx * along)
        normal.push(nx, 0, nz)
        uv.push((x + u * w) / WIDE, 1 - (y + (1 - v) * ROW) / canvas.height)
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
    this.mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: this.texture, emissiveMap: this.texture, emissive: '#808080' }))
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
