// Memorials, works of art and fountains of one chunk: plain bodies of a fitting size, and boards that say what they are.
import * as THREE from 'three'
import type { Landmark } from '../model/format.ts'
import type { Season } from '../model/seasons.ts'
import { BOX, flat, glass, Pile, POLE, solid, TUBE } from './furniture.ts'
import { drawText } from './letters.ts'

/** Kinds as in tools/tramdata/landmarks.py. */
const FIGURE = 0, BLOCK = 1, SLAB = 2, OBELISK = 3, CROSS = 4, BRASS = 5, BOARD = 6, BIKE = 7, ROUND = 8, POOL = 9, PUMP = 10
const RING = flat(new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, .5, 0)), DISC = flat(new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2))
const RIM = flat(new THREE.RingGeometry(.88, 1, 28).rotateX(-Math.PI / 2)), INSIDE = flat(new THREE.CylinderGeometry(.88, .88, 1, 28, 1, true).scale(-1, 1, 1).translate(0, .5, 0))
const STONE = '#a8a194', PLINTH = '#8f8a80', BRONZE = '#5f6f62', WOOD = '#6b4f38', WATER = '#5f93a3', DRY = '#8b867b'
const CELL = [512, 230], WIDE = 2.7                    // pixels and metres of a board

/** At most two lines of about so many letters. */
function wrapped(text: string, most: number): string[] {
  const out = ['']
  for (const w of text.split(' ')) if ((out[out.length - 1] + ' ' + w).length > most && out[out.length - 1]) out.push(w); else out[out.length - 1] = `${out[out.length - 1]} ${w}`.trim()
  return out.length > 3 ? [...out.slice(0, 2), out[2] + ' …'] : out
}

export class Landmarks {
  readonly root = new THREE.Group()
  private texture?: THREE.Texture
  private material?: THREE.MeshLambertMaterial

  constructor(all: Landmark[], season: Season, anisotropy: number) {
    const pile = new Pile(), spray = new Pile(), named: { mark: Landmark; ahead: number; low: number; wide: number }[] = []
    for (const mark of all) {
      const [x, y, z, kind, deg, a, b, mapped, title] = mark, h = kind === FIGURE ? Math.max(mapped, 1.2 * Math.min(a, b)) : mapped /* a wide foot carries a tall figure */, r = deg * Math.PI / 180
      for (const p of [pile, spray]) { p.x = x; p.y = z; p.z = -y; p.cos = Math.cos(r); p.sin = Math.sin(r) }
      // x: to the front, y: up, z: along the front
      let ahead = b / 2 + .06, low = h + .15, wide = WIDE
      if (kind === FIGURE) {
        const foot = Math.min(h * .38, 1.5)
        pile.put(BOX, [0, foot / 2 - .15, 0], [b, foot + .3, a], PLINTH)
        pile.put(BOX, [0, foot + (h - foot) / 2, 0], [b * .55, h - foot, a * .55], BRONZE)
        ahead = 0
      } else if (kind === BLOCK) { pile.put(BOX, [0, h / 2 - .15, 0], [b, h + .3, a], STONE); ahead = 0 }
      else if (kind === SLAB) {
        pile.put(BOX, [0, .02, 0], [b + .35, .36, a + .35], PLINTH)
        pile.put(BOX, [0, h / 2, 0], [b, h, a], STONE)
        ahead = 0
      } else if (kind === OBELISK) {
        pile.put(BOX, [0, .35, 0], [b, 1.3, a], PLINTH)
        pile.put(POLE, [0, 1, 0], [b * .36, h - 1, a * .36], STONE)
        pile.put(TUBE, [0, h - .02, 0], [b * .26, .06, a * .26], STONE)
      } else if (kind === CROSS) {
        pile.put(BOX, [0, h / 2 - .1, 0], [.14, h + .2, .14], WOOD)
        pile.put(BOX, [0, h * .74, 0], [.12, .13, a], WOOD)
        ahead = 0
      } else if (kind === BRASS) { pile.put(BOX, [0, .02, 0], [.3, .05, .3], '#b8923a'); ahead = .7; low = .75; wide = 1.4 }
      else if (kind === BIKE) {
        for (const s of [-1, 1]) for (let k = 0; k < 10; k++) {        // the wheels
          const t = k * Math.PI / 5
          pile.put(BOX, [0, .35 + .32 * Math.sin(t), s * .52 + .32 * Math.cos(t)], [.03, Math.abs(Math.cos(t)) * .2 + .03, Math.abs(Math.sin(t)) * .2 + .03], '#f2f2ee')
        }
        pile.put(BOX, [0, .78, .05], [.04, .04, .75], '#f2f2ee'); pile.put(BOX, [0, .55, -.12], [.04, .5, .04], '#f2f2ee'); pile.put(BOX, [0, .68, .42], [.04, .62, .04], '#f2f2ee')
        pile.put(BOX, [0, .36, -.3], [.03, .03, .45], '#f2f2ee'); pile.put(BOX, [0, 1, .42], [.5, .04, .04], '#f2f2ee'); pile.put(BOX, [0, .84, -.12], [.13, .05, .25], '#f2f2ee')
      } else if (kind === ROUND || kind === POOL) {
        // in winter the fountains of Munich are switched off and empty
        const on = season !== 'winter', level = on ? h - .12 : .06, size = Math.min(a, b), jet = Math.min(3, .5 + size * .35)
        if (kind === ROUND) {
          pile.put(RING, [0, -.4, 0], [b / 2, h + .4, a / 2], STONE); pile.put(RIM, [0, h, 0], [b / 2, 1, a / 2], STONE); pile.put(INSIDE, [0, 0, 0], [b / 2, h, a / 2], STONE)
          pile.put(DISC, [0, level, 0], [b / 2 * .89, 1, a / 2 * .89], on ? WATER : DRY)
        } else {
          for (const s of [-1, 1]) { pile.put(BOX, [s * (b / 2 - .12), h / 2 - .2, 0], [.24, h + .4, a], STONE); pile.put(BOX, [0, h / 2 - .2, s * (a / 2 - .12)], [b - .48, h + .4, .24], STONE) }
          pile.put(BOX, [0, level - .05, 0], [b - .48, .1, a - .48], on ? WATER : DRY)
        }
        pile.put(TUBE, [0, 0, 0], [.09 + size * .02, h + .15, .09 + size * .02], PLINTH)
        if (on) for (const [thick, high] of [[.05, jet], [.11, jet * .8], [.2, jet * .5]]) spray.put(POLE, [0, h + .1, 0], [thick, high, thick])
        ahead = b / 2 + .35; low = 1.35
      } else if (kind === PUMP) {
        pile.put(BOX, [0, h / 2 - .1, 0], [.26, h + .2, .26], PLINTH); pile.put(TUBE, [0, h, 0], [.24, .08, .24], STONE)
        ahead = 0; wide = 1.5
      }
      if (kind === BOARD || low > 4.6) { ahead = kind === BOARD ? 0 : b / 2 + .35; low = 1.35 }
      if (!title) continue
      named.push({ mark, ahead, low, wide })
      if (low !== h + .15 || kind === CROSS) for (const s of [-1, 1]) pile.put(BOX, [ahead, low / 2 - .1, s * wide * .4], [.045, low + .3, .045], '#6b7479')
      else for (const s of [-1, 1]) pile.put(BOX, [ahead, h + .1, s * Math.min(wide * .4, a * .22)], [.045, .3, .045], '#6b7479')
    }
    for (const o of [pile.mesh(solid, true), spray.mesh(glass, false)]) if (o) this.root.add(o)
    if (named.length) this.boards(named, anisotropy)
  }

  private boards(named: { mark: Landmark; ahead: number; low: number; wide: number }[], anisotropy: number) {
    const rows = Math.ceil(named.length / 2), canvas = new OffscreenCanvas(2 * CELL[0], rows * CELL[1]), c = canvas.getContext('2d')!
    const pos: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = []
    named.forEach(({ mark: [x, y, z, , deg, , , , title, more, text], ahead, low, wide }, k) => {
      const left = k % 2 * CELL[0], top = Math.floor(k / 2) * CELL[1], lines = text ? wrapped(text, 38) : [], heads = wrapped(title, 26).slice(0, 2)
      // only as high as what stands on it
      const tall = 26 + heads.length * 44 + (more ? 32 : 0) + lines.length * 31
      c.fillStyle = '#4a3527'
      c.fillRect(left, top, CELL[0], CELL[1])
      c.fillStyle = '#ffffff'
      let at = top + 34
      for (const l of heads) { drawText(c, l, left + CELL[0] / 2, at, 40, CELL[0] - 40); at += 44 }
      c.fillStyle = '#ecd9b0'
      if (more) { drawText(c, more, left + CELL[0] / 2, at - 5, 28, CELL[0] - 40); at += 32 }
      c.fillStyle = '#ffffff'
      for (const l of lines) { drawText(c, l, left + CELL[0] / 2, at - 5, 25, CELL[0] - 26); at += 31 }
      const share = Math.min(1, tall / CELL[1]), high = wide * CELL[1] / CELL[0] * share, r = deg * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r)
      for (const side of [1, -1]) {                     // readable from both sides
        const nx = cos * side, nz = -sin * side, n = pos.length / 3
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const along = (u - .5) * wide, out = ahead * side + .03       // ahead of the middle for the front, behind it for the back
          pos.push(x + nz * along + nx * out, z + low + v * high, -y - nx * along + nz * out)
          normal.push(nx, 0, nz)
          uv.push((left + u * CELL[0]) / canvas.width, 1 - (top + (1 - v) * CELL[1] * share) / canvas.height)
        }
        index.push(n, n + 1, n + 2, n, n + 2, n + 3)
      }
    })
    this.texture = new THREE.CanvasTexture(canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = anisotropy
    this.material = new THREE.MeshLambertMaterial({ map: this.texture, emissiveMap: this.texture, emissive: '#777777' })
    const g = new THREE.BufferGeometry().setIndex(index)
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    this.root.add(new THREE.Mesh(g, this.material))
  }

  dispose() {
    this.root.removeFromParent()
    for (const o of this.root.children) if (o instanceof THREE.Mesh) o.geometry.dispose()
    this.texture?.dispose()
    this.material?.dispose()
  }
}
