// Solid letters for signs and vehicle numbers.
import { Font } from 'three/addons/loaders/FontLoader.js'
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js'
import fontData from './signfont.json'

const font = new Font(fontData as unknown as ConstructorParameters<typeof Font>[0])

type Glyphs = Record<string, { ha: number; o?: string }>
const { glyphs, resolution } = fontData as unknown as { glyphs: Glyphs; resolution: number }

/** The same letters on a canvas: y is the middle of the capitals; squeezed to fit maxWidth. */
export function drawText(c: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, size: number, maxWidth: number, align: 'left' | 'center' | 'right' = 'center') {
  const k = size / resolution, letters = [...text].map(ch => glyphs[ch] ?? glyphs['?'])
  const width = letters.reduce((w, g) => w + g.ha * k, 0), squeeze = Math.min(1, maxWidth / width)
  c.save()
  c.translate(x - width * squeeze * { left: 0, center: .5, right: 1 }[align], y + size * .36)
  c.scale(k * squeeze, -k)
  c.beginPath()
  let left = 0
  for (const g of letters) {
    const o = (g.o ?? '').split(' ')
    for (let i = 0; i < o.length;) {
      const n = { m: 2, l: 2, q: 4, b: 6 }[o[i]] ?? 0, v = o.slice(i + 1, i + 1 + n).map((s, j) => Number(s) + (j % 2 ? 0 : left))
      if (o[i] === 'm') c.moveTo(v[0], v[1])
      if (o[i] === 'l') c.lineTo(v[0], v[1])
      if (o[i] === 'q') c.quadraticCurveTo(v[2], v[3], v[0], v[1])
      if (o[i] === 'b') c.bezierCurveTo(v[2], v[3], v[4], v[5], v[0], v[1])
      i += n + 1
    }
    left += g.ha
  }
  c.fill()
  c.restore()
}

/** Text centred on the origin, readable from +z. */
export function textGeometry(text: string, size: number, depth: number) {
  const g = new TextGeometry(text, { font, size, depth, curveSegments: 4 })
  g.computeBoundingBox()
  const b = g.boundingBox!
  return g.translate(-(b.min.x + b.max.x) / 2, -size * .36, -depth / 2)
}
