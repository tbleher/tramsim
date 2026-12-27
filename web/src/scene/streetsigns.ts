// Street name signs of one chunk: a post with a plate for each street, parallel to it.
import * as THREE from 'three'
import type { StreetSign } from '../model/format.ts'
import { drawText } from './letters.ts'

const CELL = [512, 64], PX = 200                      // canvas space per plate; pixels per metre
const HIGH = CELL[1] / PX, WIDEST = 380, THICK = .055
const LOWEST = 2.5                                    // free height below the plates
const metal = new THREE.MeshLambertMaterial({ color: '#7d858b' })

export class StreetSigns {
  readonly root = new THREE.Group()
  private texture: THREE.Texture
  private material: THREE.MeshLambertMaterial

  constructor(signs: StreetSign[], anisotropy: number) {
    const names = [...new Set(signs.flatMap(s => s[3].map(p => p[0])))], rows = Math.ceil(names.length / 2)
    const canvas = new OffscreenCanvas(2 * CELL[0], rows * CELL[1]), c = canvas.getContext('2d')!
    c.fillStyle = '#123f86'
    c.fillRect(0, 0, canvas.width, canvas.height)
    c.fillStyle = c.strokeStyle = '#ffffff'
    const cell = new Map<string, { x: number; y: number; w: number }>()
    names.forEach((name, i) => {
      const x = i % 2 * CELL[0], y = Math.floor(i / 2) * CELL[1], w = Math.min(WIDEST, 60 + name.length * 20)
      drawText(c, name, x + w / 2, y + CELL[1] / 2, 33, w - 30)
      c.lineWidth = 2.5
      c.strokeRect(x + 5, y + 5, w - 10, CELL[1] - 10)
      cell.set(name, { x, y, w })
    })
    this.texture = new THREE.CanvasTexture(canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = anisotropy
    this.material = new THREE.MeshLambertMaterial({ map: this.texture, emissiveMap: this.texture, emissive: '#666666' })

    const pos: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(.03, .03, 1, 6).translate(0, .5, 0), metal, signs.length)
    signs.forEach(([x, y, z, plates], k) => {
      posts.setMatrixAt(k, new THREE.Matrix4().makeScale(1, LOWEST + plates.length * (HIGH + .03), 1).setPosition(x, z, -y))
      plates.forEach(([name, angle], j) => {
        const { x: px, y: py, w } = cell.get(name)!, a = angle * Math.PI / 180, bottom = z + LOWEST + j * (HIGH + .03)
        for (const side of [1, -1]) {                 // readable from both sides
          const dx = Math.cos(a) * side, dz = -Math.sin(a) * side, n = pos.length / 3
          for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
            const along = (u - .5) * w / PX
            pos.push(x + dx * along - dz * THICK, bottom + v * HIGH, -y + dz * along + dx * THICK)
            normal.push(-dz, 0, dx)
            uv.push((px + u * w) / canvas.width, 1 - (py + (1 - v) * CELL[1]) / canvas.height)
          }
          index.push(n, n + 1, n + 2, n, n + 2, n + 3)
        }
      })
    })
    const g = new THREE.BufferGeometry().setIndex(index)
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    this.root.add(posts, new THREE.Mesh(g, this.material))
  }

  dispose() {
    for (const o of this.root.children) {
      if (o instanceof THREE.InstancedMesh) o.dispose()
      if (o instanceof THREE.Mesh) o.geometry.dispose()
    }
    this.texture.dispose()
    this.material.dispose()
  }
}
