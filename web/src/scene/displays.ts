// Draws the departure displays: line, destination and minutes, bright on dark so that they can be read across the street.
import * as THREE from 'three'
import type { Index } from '../model/format.ts'
import { nextAt, type Place, type Platform } from '../model/departures.ts'
import { drawText } from './letters.ts'

const ON = 170, OFF = 220             // m from the tram; only near displays exist
const W = 1.9, H = 1.06, DEPTH = .14, BOTTOM = 2.35                // m
const PX = [768, 428], ROWS = 3
const frame = new THREE.MeshLambertMaterial({ color: '#1d4f9c' })
const metal = new THREE.MeshLambertMaterial({ color: '#59616a' })
const screen = new THREE.PlaneGeometry(W, H), box = new THREE.BoxGeometry(W + .1, H + .1, DEPTH)
const post = new THREE.CylinderGeometry(.045, .045, BOTTOM + H, 8).translate(0, (BOTTOM + H) / 2, 0)

class Display {
  readonly root = new THREE.Group()
  private canvas = new OffscreenCanvas(PX[0], PX[1])
  private texture: THREE.Texture = new THREE.CanvasTexture(this.canvas)
  private material = new THREE.MeshBasicMaterial({ map: this.texture })
  private shown = ''

  constructor(private platform: Platform, private index: Index, anisotropy: number) {
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = anisotropy
    const stand = ([x, y, z, heading]: Place, turn: number, faces: number[]) => {
      const g = new THREE.Group(), b = new THREE.Mesh(box, frame)
      g.position.set(x, z, -y)
      g.rotation.y = heading + turn
      b.position.y = BOTTOM + H / 2
      b.castShadow = true
      g.add(b)
      for (const f of faces) {                          // 1: front, -1: back
        const s = new THREE.Mesh(screen, this.material)
        s.position.set(0, BOTTOM + H / 2, f * (DEPTH / 2 + .006))
        if (f < 0) s.rotation.y = Math.PI
        g.add(s)
      }
      for (const x of [-W / 2 - .09, W / 2 + .09]) {
        const p = new THREE.Mesh(post, metal)
        p.position.x = x
        p.castShadow = true
        g.add(p)
      }
      this.root.add(g)
    }
    // heading 0 is east: a plane facing +z looks south, so it stands along the track with the track on its right side
    if (platform.ahead) stand(platform.ahead, -Math.PI / 2, [1, -1])
    for (const [place, side] of platform.beside) stand(place, side > 0 ? Math.PI : 0, [1])
  }

  update(clock: number) {
    const rows = nextAt(this.platform, clock, ROWS), key = rows.map(r => `${r.line} ${r.minutes} ${r.to}`).join()
    if (key === this.shown) return
    this.shown = key
    const c = this.canvas.getContext('2d')!, [w, h] = PX, head = 62, row = (h - head) / ROWS
    c.fillStyle = '#1d4f9c'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#ffffff'
    drawText(c, 'Linie', 28, head / 2, 30, 200, 'left')
    drawText(c, 'Ziel', 150, head / 2, 30, 200, 'left')
    drawText(c, 'Minuten', w - 28, head / 2, 30, 200, 'right')
    for (let i = 0; i < ROWS; i++) {
      const y = head + i * row, r = rows[i]
      c.fillStyle = '#0a0d10'
      c.fillRect(14, y, w - 28, row - 12)
      if (!r) continue
      const l = this.index.lines[r.line], middle = y + (row - 12) / 2
      c.fillStyle = '#ffd34a'
      drawText(c, l.line, 28, middle, 72, 105, 'left')
      drawText(c, shorten(r.to), 150, middle, 56, w - 150 - 135, 'left')
      drawText(c, String(r.minutes), w - 30, middle, 72, 100, 'right')
    }
    this.texture.needsUpdate = true
  }

  dispose() { this.texture.dispose(); this.material.dispose() }
}
/** "Karlsplatz (Stachus)" and "Grünwald, Derbolfinger Platz" are too long to read. */
export const shorten = (name: string) => name.replace(/ \(.*\)$/, '').replace(/^(Grünwald),.*/, '$1')

export class Displays {
  readonly root = new THREE.Group()
  private platforms: Platform[] = []
  private shown = new Map<Platform, Display>()

  constructor(private index: Index, private anisotropy: number) {}

  set(platforms: Platform[]) {
    for (const p of [...this.shown.keys()]) this.remove(p)
    this.platforms = platforms
  }

  update(clock: number, here: { x: number; y: number }) {
    let made = false
    for (const p of this.platforms) {
      const d = Math.hypot(p.x - here.x, p.y - here.y)
      let s = this.shown.get(p)
      if (!s && d < ON && !made) {                      // one per frame
        made = true
        this.shown.set(p, s = new Display(p, this.index, this.anisotropy))
        this.root.add(s.root)
      } else if (s && d > OFF) { this.remove(p); continue }
      s?.update(clock)
    }
  }

  private remove(p: Platform) {
    const s = this.shown.get(p)
    s?.root.removeFromParent()
    s?.dispose()
    this.shown.delete(p)
  }
}
